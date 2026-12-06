use super::{
    credential_upgrade,
    credentials::{CredentialError, CredentialKey, Tokens},
    AuthFailure,
};
use crate::{
    models::account::Account,
    schema::account::dsl::*,
    utils::{db::get_vesta_conn, db_manager::get_app_config_dir},
};
use diesel::prelude::*;
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{Arc, Mutex, Weak},
};
use tokio::sync::{Mutex as AsyncMutex, OwnedMutexGuard};
use zeroize::Zeroizing;

static ACCOUNT_OPERATIONS: Mutex<Option<HashMap<String, Weak<AsyncMutex<()>>>>> = Mutex::new(None);

lazy_static::lazy_static! {
    static ref SESSION_ONLY: Mutex<HashMap<String, Tokens>> = Mutex::new(HashMap::new());
}

pub(super) async fn lock_account(account_uuid: &str) -> OwnedMutexGuard<()> {
    let operation = {
        let mut slots = ACCOUNT_OPERATIONS.lock().unwrap();
        let slots = slots.get_or_insert_with(HashMap::new);
        slots.retain(|_, slot| slot.strong_count() != 0);
        if let Some(operation) = slots.get(account_uuid).and_then(Weak::upgrade) {
            operation
        } else {
            let operation = Arc::new(AsyncMutex::new(()));
            slots.insert(account_uuid.to_owned(), Arc::downgrade(&operation));
            operation
        }
    };
    operation.lock_owned().await
}

impl From<CredentialError> for AuthFailure {
    fn from(error: CredentialError) -> Self {
        let (code, message, retryable) = match error {
            CredentialError::Unavailable => (
                "credential_store_unavailable",
                "Unlock your system credential store and try again. You can also sign in for this session.",
                true,
            ),
            CredentialError::Missing | CredentialError::Invalid => (
                "credentials_missing",
                "Saved Minecraft credentials are unavailable. Sign in again.",
                false,
            ),
        };
        Self {
            code: code.into(),
            message: message.into(),
            service: None,
            retryable,
            status_code: None,
        }
    }
}

pub(super) async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, AuthFailure> + Send + 'static,
) -> Result<T, AuthFailure> {
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|_| AuthFailure::internal("Account credential operation did not complete."))?
}

fn profile() -> Result<PathBuf, AuthFailure> {
    get_app_config_dir().map_err(|_| CredentialError::Unavailable.into())
}

pub(super) async fn sign_in_key(session_only: bool) -> Result<Option<CredentialKey>, AuthFailure> {
    if session_only {
        return Ok(None);
    }
    blocking(|| {
        CredentialKey::load(&profile()?, true)
            .map(Some)
            .map_err(Into::into)
    })
    .await
}

pub(super) struct Session {
    pub(super) account: Account,
    pub(super) tokens: Tokens,
    pub(super) key: Option<CredentialKey>,
}

pub(super) fn update_session_only(account_uuid: &str, tokens: Option<Tokens>) {
    let mut sessions = SESSION_ONLY.lock().unwrap();
    if let Some(tokens) = tokens {
        sessions.insert(account_uuid.to_owned(), tokens);
    } else {
        sessions.remove(account_uuid);
    }
}

pub(super) async fn load_session(account_uuid: &str) -> Result<Session, AuthFailure> {
    let account_uuid = account_uuid.to_owned();
    blocking(move || {
        let mut model = load_account(&account_uuid)?;
        if !super::is_previously_authenticated_account(&model) {
            return Err(AuthFailure {
                code: "login_required".into(),
                message: "Sign in with a Microsoft account to use online features.".into(),
                service: None,
                retryable: false,
                status_code: None,
            });
        }
        let session_only = SESSION_ONLY.lock().unwrap().get(&account_uuid).cloned();
        if let Some(tokens) = session_only {
            return Ok(Session {
                account: model,
                tokens,
                key: None,
            });
        }

        let profile = profile()?;
        if model.encrypted_credentials.is_none() {
            credential_upgrade::migrate_legacy(&profile)?;
            model = load_account(&account_uuid)?;
            // An unlocked vault can complete a previously deferred migration.
            // Cleanup is also retried at startup if SQLite is busy.
            if model.encrypted_credentials.is_some() {
                let cleanup_profile = profile.clone();
                tokio::task::spawn_blocking(move || clean_databases(&cleanup_profile));
            }
        }
        let blob = model
            .encrypted_credentials
            .as_deref()
            .ok_or(CredentialError::Missing)?;
        let key = CredentialKey::load(&profile, false)?;
        let tokens = key.open(&model.uuid, blob)?;
        Ok(Session {
            account: model,
            tokens,
            key: Some(key),
        })
    })
    .await
}

fn load_account(account_uuid: &str) -> Result<Account, AuthFailure> {
    let mut conn = get_vesta_conn()
        .map_err(|_| AuthFailure::internal("Unable to open the account database."))?;
    account
        .filter(uuid.eq(account_uuid))
        .first::<Account>(&mut conn)
        .optional()
        .map_err(|_| AuthFailure::internal("Unable to read the account database."))?
        .ok_or_else(|| AuthFailure {
            code: "account_missing".into(),
            ..AuthFailure::internal("Account not found.")
        })
}

pub(super) fn clean_databases(profile: &std::path::Path) {
    if let Err(error) = credential_upgrade::clean_databases(profile) {
        log::warn!("[auth] Credential cleanup will retry: {error}");
    }
}

pub(crate) fn upgrade_on_startup(profile: PathBuf) {
    tauri::async_runtime::spawn_blocking(move || {
        if credential_upgrade::migrate_legacy(&profile).is_err() {
            log::warn!(
                "[auth] Legacy credential upgrade is waiting for the system credential store"
            );
        }
        clean_databases(&profile);
    });
}

pub(super) fn require_access(tokens: &mut Tokens) -> Result<Zeroizing<String>, AuthFailure> {
    let access = tokens.access.take().filter(|value| !value.is_empty());
    access
        .map(Zeroizing::new)
        .ok_or_else(|| CredentialError::Missing.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn refresh_and_removal_serialize_for_one_account() {
        let active = lock_account("same-account").await;
        let next = lock_account("same-account");
        tokio::pin!(next);
        assert!(futures::poll!(&mut next).is_pending());
        let unrelated = lock_account("other-account");
        tokio::pin!(unrelated);
        assert!(futures::poll!(&mut unrelated).is_ready());
        drop(active);
        let _next = next.await;
    }

    #[test]
    fn credential_store_failure_is_distinct_from_missing_credentials_and_network_outages() {
        let locked = AuthFailure::from(CredentialError::Unavailable);
        assert!(locked.is_local_credential_failure());
        assert!(locked.retryable);
        assert!(!locked.allows_offline_fallback());
        let missing = AuthFailure::from(CredentialError::Missing);
        assert!(missing.is_local_credential_failure());
        assert!(!missing.retryable);
        assert!(!missing.allows_offline_fallback());
    }
}
