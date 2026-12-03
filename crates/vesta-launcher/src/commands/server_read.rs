use std::{
    collections::{hash_map::Entry, HashMap},
    future::Future,
    sync::{LazyLock, Mutex},
};
use tauri::{ipc::JavaScriptChannelId, Webview};
use tokio::sync::watch;
use vesta_server_client::{Error, ErrorCode, Result};

type ReadKey = (String, u32);
static READS: LazyLock<Mutex<HashMap<ReadKey, watch::Sender<bool>>>> =
    LazyLock::new(Mutex::default);

struct RegisteredRead(ReadKey);
impl Drop for RegisteredRead {
    fn drop(&mut self) {
        if let Ok(mut reads) = READS.lock() {
            reads.remove(&self.0);
        }
    }
}

#[derive(Clone)]
pub(super) struct ReadCancellation(Option<watch::Receiver<bool>>);

impl ReadCancellation {
    // Wrap only the read itself. Account recovery can finish signing in before
    // the check, since dropping recovery mid-write could leave a new device behind.
    pub(super) async fn run<T>(&mut self, read: impl Future<Output = Result<T>>) -> Result<T> {
        let Some(cancelled) = &mut self.0 else {
            return read.await;
        };
        tokio::select! {
            biased;
            _ = cancelled.wait_for(|cancelled| *cancelled) => {
                let mut error = Error::new(ErrorCode::Internal).local_pressure();
                error.reason = Some("cancellation_requested".into());
                Err(error)
            },
            result = read => result,
        }
    }
}

pub(super) async fn cancellable_read<T, Fut: Future<Output = Result<T>>>(
    webview: Webview,
    on_start: Option<JavaScriptChannelId>,
    read: impl FnOnce(ReadCancellation) -> Fut,
) -> Result<T> {
    let Some(on_start) = on_start else {
        return read(ReadCancellation(None)).await;
    };
    let failed = || Error::new(ErrorCode::Internal);
    let label = webview.label().to_owned();
    let channel = on_start.channel_on(webview);
    let key = (label, channel.id());
    let (cancel, cancelled) = watch::channel(false);
    {
        let mut reads = READS.lock().map_err(|_| failed())?;
        match reads.entry(key.clone()) {
            Entry::Vacant(entry) => {
                entry.insert(cancel);
            }
            Entry::Occupied(_) => return Err(failed()),
        }
    }
    let _registered = RegisteredRead(key);

    // The view waits for acknowledgment before sending cancellation.
    channel.send(()).map_err(|_| failed())?;
    read(ReadCancellation(Some(cancelled))).await
}

#[tauri::command]
pub fn server_cancel_read(webview: Webview, request_id: u32) {
    if let Ok(reads) = READS.lock() {
        if let Some(cancel) = reads.get(&(webview.label().to_owned(), request_id)) {
            cancel.send_replace(true);
        }
    }
}
