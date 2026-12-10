//! Windows listen to a Host's events stream through here. Every window shares
//! the one stream its Host session owns; this only forwards to a channel.
use super::{
    account_matches, account_scope, internal, selected_account, store::Store, ServerManager,
    ServerTopic,
};
use serde::Serialize;
use serde_json::Value;
use std::{collections::HashMap, sync::Arc, time::Duration};
use tauri::{ipc::Channel, AppHandle};
use vesta_server_client::{
    host_events::Health,
    model::{from_wire, PlayerCounts},
    Error, ErrorCode, Result,
};

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum HostStreamMessage {
    Event { kind: String, data: Value },
    Health { health: Health },
}

pub(super) type Forwarders = std::sync::Mutex<
    std::collections::HashMap<String, (String, tauri::async_runtime::JoinHandle<()>)>,
>;
/// Open workspaces whose worker should read again now, as `NUDGE_*` bits.
pub(super) type Nudges = std::sync::Mutex<HashMap<String, (u64, u8)>>;

struct SubscriptionAccount {
    id: String,
    scope: u64,
}

impl SubscriptionAccount {
    fn is_current(&self) -> bool {
        account_matches(Some(&self.id), selected_account().as_deref())
            && self.scope == account_scope()
    }
}

fn take_nudge(nudges: &mut HashMap<String, (u64, u8)>, id: &str, scope: u64) -> u8 {
    nudges
        .remove(id)
        .filter(|(queued_scope, _)| *queued_scope == scope)
        .map_or(0, |(_, bits)| bits)
}

fn apply_card_delta(store: &mut Store, id: &str, account: &str, data: &Value) -> bool {
    if store.hidden_host_connections.contains(id) {
        return false;
    }
    let Ok(players) = from_wire::<PlayerCounts>(data["players"].clone()) else {
        return false;
    };
    let lifecycle = data["lifecycle"].as_str().map(str::to_owned);
    let Some(card) = store
        .connections
        .iter_mut()
        .find(|record| {
            record.snapshot.connection.id == id
                && record.snapshot.connection.sign_in_method == "host"
                && account_matches(record.account_uuid.as_deref(), Some(account))
        })
        .and_then(|record| record.snapshot.card.as_mut())
    else {
        return false;
    };
    if card.lifecycle == lifecycle
        && card.players.online == players.online
        && card.players.max == players.max
    {
        return false;
    }
    card.lifecycle = lifecycle;
    card.players = players;
    card.observed_at_ms = vesta_server_client::now_ms();
    true
}

pub(super) const NUDGE_STATUS: u8 = 1;
pub(super) const NUDGE_OPERATIONS: u8 = 2;
/// How often an open workspace reads status and operations on its own.
const POLL: Duration = Duration::from_secs(10);
/// The same while its Host's events stream is live: only a safety net.
const SAFETY_POLL: Duration = Duration::from_secs(60);

impl ServerManager {
    /// The workspace poll interval for a connection: slow while its Host's
    /// stream is live, today's interval otherwise.
    pub(super) async fn workspace_poll(&self, connection_id: &str) -> Duration {
        let Some((host, _)) = connection_id.split_once(':') else {
            return POLL;
        };
        let live = self
            .host_sessions
            .lock()
            .await
            .get(host)
            .is_some_and(|session| session.events().health() == Health::Live);
        if live {
            SAFETY_POLL
        } else {
            POLL
        }
    }

    pub(super) fn take_host_nudge(&self, connection_id: &str) -> u8 {
        self.host_event_nudges.lock().map_or(0, |mut nudges| {
            take_nudge(&mut nudges, connection_id, account_scope())
        })
    }

    /// Ask an open workspace to read now. Windows forwarding the same event
    /// collapse into one read.
    fn nudge_workspace(
        &self,
        account: &SubscriptionAccount,
        host_id: &str,
        data: &Value,
        what: u8,
    ) {
        let Some(server) = data["serverId"].as_str() else {
            return;
        };
        let id = format!("{host_id}:{server}");
        let wanted = (what & NUDGE_STATUS != 0 && self.demanded(&id, ServerTopic::Status))
            || (what & NUDGE_OPERATIONS != 0 && self.demanded(&id, ServerTopic::Operations));
        if wanted {
            if let Ok(mut nudges) = self.host_event_nudges.lock() {
                if account.is_current() {
                    let entry = nudges.entry(id).or_insert((account.scope, 0));
                    if entry.0 != account.scope {
                        *entry = (account.scope, 0);
                    }
                    entry.1 |= what;
                }
            }
        }
    }

    /// Apply a `server.state` delta to the stored card, as a `GET /v1/servers`
    /// read would. Only cards a v1 read already made are touched, and only
    /// when the lifecycle or player count moved, so every window forwarding
    /// the same event changes the store once.
    async fn apply_host_card(
        &self,
        app: &AppHandle,
        account: &SubscriptionAccount,
        host_id: &str,
        data: &Value,
    ) {
        let Some(server) = data["serverId"].as_str() else {
            return;
        };
        let id = format!("{host_id}:{server}");
        let mut store = self.store.lock().await;
        if account.is_current() && apply_card_delta(&mut store, &id, &account.id, data) {
            drop(store);
            self.changed(app);
        }
    }

    pub async fn host_events_subscribe(
        self: &Arc<Self>,
        app: &AppHandle,
        host_id: &str,
        window: &str,
        channel: Channel<HostStreamMessage>,
    ) -> Result<String> {
        let scope = account_scope();
        let session = self.host_session(host_id).await?;
        let account = SubscriptionAccount {
            id: session.host.account_id.clone(),
            scope,
        };
        if !account.is_current() {
            return Err(Error::new(ErrorCode::CredentialsRejected));
        }
        let mut subscription = session.events().subscribe();
        drop(session);
        let handle = uuid::Uuid::new_v4().to_string();
        let (manager, app, host) = (self.clone(), app.clone(), host_id.to_owned());
        let task = tauri::async_runtime::spawn(async move {
            let send = |message| channel.send(message).is_ok();
            if !account.is_current()
                || !send(HostStreamMessage::Health {
                    health: *subscription.health.borrow_and_update(),
                })
            {
                return;
            }
            loop {
                let message = tokio::select! {
                    changed = subscription.health.changed() => {
                        if changed.is_err() {
                            return;
                        }
                        HostStreamMessage::Health { health: *subscription.health.borrow_and_update() }
                    }
                    event = subscription.events.recv() => match event {
                        Ok(event) => {
                            match event.kind.as_str() {
                                "server.state" => {
                                    manager.apply_host_card(&app, &account, &host, &event.data).await;
                                    manager.nudge_workspace(&account, &host, &event.data, NUDGE_STATUS);
                                }
                                "operation.progress" | "operation.finished" => {
                                    manager.nudge_workspace(&account, &host, &event.data, NUDGE_OPERATIONS);
                                }
                                _ => {}
                            }
                            HostStreamMessage::Event { kind: event.kind, data: event.data }
                        }
                        // This window fell behind: treat it like a Host reset.
                        Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => HostStreamMessage::Event {
                            kind: "reset".into(),
                            data: serde_json::json!({"reason": "gap"}),
                        },
                        Err(_) => return,
                    },
                };
                // Another account took over: stop, the window resubscribes for its own Hosts.
                if !account.is_current() {
                    return;
                }
                if let HostStreamMessage::Event { kind, data } = &message {
                    manager.pack_refresh.on_event(&host, kind, data);
                }
                if !send(message) {
                    return;
                }
            }
        });
        let mut forwarders = self.host_event_forwarders.lock().map_err(|_| internal())?;
        forwarders.retain(|_, (_, task)| !task.inner().is_finished());
        forwarders.insert(handle.clone(), (window.to_owned(), task));
        Ok(handle)
    }

    pub fn host_events_unsubscribe(&self, handle: &str, window: &str) -> Result<()> {
        let mut forwarders = self.host_event_forwarders.lock().map_err(|_| internal())?;
        if forwarders
            .get(handle)
            .is_some_and(|(owner, _)| owner == window)
        {
            if let Some((_, task)) = forwarders.remove(handle) {
                task.abort();
            }
        }
        Ok(())
    }

    pub(super) fn host_events_window_closed(&self, window: &str) {
        if let Ok(mut forwarders) = self.host_event_forwarders.lock() {
            forwarders.retain(|_, (owner, task)| {
                let keep = owner != window;
                if !keep {
                    task.abort();
                }
                keep
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::servers::store::Record;
    use serde_json::json;

    #[test]
    fn previous_subscription_cannot_touch_the_replacement_card_or_nudge_its_workspace() {
        const PREVIOUS: &str = "550e8400-e29b-41d4-a716-446655440000";
        const CURRENT: &str = "550e8400-e29b-41d4-a716-446655440001";
        const ID: &str = "host:server";
        let mut store = Store::default();
        let snapshot = from_wire(json!({
            "connection": {
                "id": ID, "name": "Server", "endpoint": "localhost:8443",
                "serverId": "server", "fingerprint": "ab".repeat(32), "signInMethod": "host",
                "memoryOnly": false, "pinned": false, "addedAtMs": 0
            },
            "state": {"phase": "online", "access": "paired"},
            "capabilities": {"source": "session", "granted": [], "refused": []},
            "restartRequired": false,
            "card": {"lifecycle": "offline", "players": {}, "observedAtMs": 0}
        }))
        .unwrap();
        store.connections.push(Record {
            snapshot,
            account_uuid: Some(CURRENT.into()),
            device_id: "fixture-device".into(),
            key_reference: "fixture-key".into(),
        });

        let late = json!({"serverId": "server", "lifecycle": "online", "players": {"online": 3, "max": 20}});
        assert!(!apply_card_delta(&mut store, ID, PREVIOUS, &late));
        let card = store.connections[0].snapshot.card.as_ref().unwrap();
        assert_eq!(card.players.online, None);
        assert_eq!(card.lifecycle.as_deref(), Some("offline"));

        let mut nudges = HashMap::from([(ID.into(), (1, NUDGE_STATUS))]);
        assert_eq!(take_nudge(&mut nudges, ID, 2), 0);
        assert!(nudges.is_empty());

        let current = json!({"serverId": "server", "lifecycle": "online", "players": {}});
        assert!(apply_card_delta(&mut store, ID, CURRENT, &current));
    }
}
