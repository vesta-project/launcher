//! Framework-independent, pinned-TLS Vesta v3 management client.
pub mod auth;
mod automation_v1;
mod backups_v1;
mod client;
mod content_v1;
pub mod endpoint;
mod file_transport;
pub mod files;
pub mod metrics;
pub mod model;
pub mod observation;
pub mod operations;
pub mod pack_sync;
mod players_v1;
pub mod retry;
mod role_defaults;
pub mod scheduler;
mod settings_v1;
pub mod streams;
pub mod transport;
pub mod trust;
pub use automation_v1::{NotificationPage, NotificationSettings, ServerNotification};
pub use client::{
    automation, backups_config, branding, content, hosting, management, pack, presence,
    resource_packs, setup, Client,
};
pub use model::{Error, ErrorCode, Result};
// Keep callers independent of the HTTP major version selected by this crate.
pub use reqwest::Method;

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

pub mod host;
pub mod host_create_v1;
pub mod host_events;
pub mod host_manage;
