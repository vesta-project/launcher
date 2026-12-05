//! Copying resource files between instances and servers.
//!
//! The webview only names a source (an instance's ledger row or a server path); file paths
//! on this machine are always resolved here. A copy to a server stages the file in the
//! existing upload flow; a copy to an instance goes through the local resource import, so
//! datapacks land in watched world folders and identical files are recognised.

use crate::resources::ledger;
use crate::resources::resource_import::{self, ImportOrigin};
use crate::servers::ServerManager;
use serde::Deserialize;
use std::io::{Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, State, WebviewWindow};
use vesta_server_client::files::{
    validate_path, DownloadCancellation, FileTransfers, UploadCandidate,
};
use vesta_server_client::{Error, ErrorCode};

const MAX_SOURCES: usize = 50;

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum TransferSource {
    #[serde(rename_all = "camelCase")]
    Instance { instance_id: i32, resource_id: i32 },
    #[serde(rename_all = "camelCase")]
    Server { connection_id: String, path: String },
}

fn internal() -> Error {
    Error::new(ErrorCode::Internal)
}

fn ledger_path(instance_id: i32, resource_id: i32) -> Result<PathBuf, String> {
    let resource = ledger::get_resource(instance_id, resource_id)
        .map_err(|_| "That resource is no longer installed.".to_string())?;
    let path = PathBuf::from(resource.local_path);
    if !path.is_file() {
        return Err(format!(
            "{} is missing from the instance folder.",
            resource.display_name
        ));
    }
    Ok(path)
}

/// Downloads one server file into `dir`, keeping its file name.
async fn download_server_file(
    manager: &ServerManager,
    connection_id: &str,
    path: &str,
    dir: &Path,
) -> vesta_server_client::Result<PathBuf> {
    validate_path(path, false)?;
    let name = path
        .rsplit('/')
        .next()
        .filter(|name| !name.is_empty())
        .ok_or_else(|| Error::new(ErrorCode::InvalidInput))?;
    let destination = dir.join(name);
    let client = manager.files_client(connection_id).await?;
    let cancellation = DownloadCancellation::default();
    client
        .file_download_cancellable(path, false, &destination, &cancellation, |_, _| {})
        .await?
        .ok_or_else(internal)?;
    Ok(destination)
}

/// Stages one source for upload to a server. The returned candidate continues through the
/// usual `server_file_upload_begin` / chunk / finish calls.
#[tauri::command]
pub async fn resource_transfer_stage(
    window: WebviewWindow,
    manager: State<'_, Arc<ServerManager>>,
    transfers: State<'_, Arc<FileTransfers>>,
    source: TransferSource,
) -> vesta_server_client::Result<UploadCandidate> {
    let (file, name) = match source {
        TransferSource::Instance {
            instance_id,
            resource_id,
        } => {
            let path = ledger_path(instance_id, resource_id)
                .map_err(|_| Error::new(ErrorCode::NotFound))?;
            let name = path
                .file_name()
                .and_then(|name| name.to_str())
                .ok_or_else(internal)?
                .to_owned();
            (std::fs::File::open(&path).map_err(|_| internal())?, name)
        }
        TransferSource::Server {
            connection_id,
            path,
        } => {
            let dir = tempfile::tempdir().map_err(|_| internal())?;
            let local = download_server_file(&manager, &connection_id, &path, dir.path()).await?;
            let name = local
                .file_name()
                .and_then(|name| name.to_str())
                .ok_or_else(internal)?
                .to_owned();
            // An anonymous temp file is removed by the OS once the upload drops it, and the
            // download folder can go now (Windows cannot delete a folder with an open file).
            let mut file = tempfile::tempfile().map_err(|_| internal())?;
            let mut downloaded = std::fs::File::open(&local).map_err(|_| internal())?;
            std::io::copy(&mut downloaded, &mut file).map_err(|_| internal())?;
            drop(downloaded);
            file.seek(SeekFrom::Start(0)).map_err(|_| internal())?;
            (file, name)
        }
    };
    transfers
        .pick_batch(window.label(), vec![(file, name)])
        .await?
        .pop()
        .ok_or_else(internal)
}

/// Copies sources into an instance with the local import. Returns the import operation id;
/// `core://resource-import-finished` reports its result.
#[tauri::command]
pub async fn resource_transfer_import(
    app: AppHandle,
    manager: State<'_, Arc<ServerManager>>,
    instance_id: i32,
    sources: Vec<TransferSource>,
) -> Result<String, String> {
    if sources.is_empty() || sources.len() > MAX_SOURCES {
        return Err(format!(
            "Copy between 1 and {MAX_SOURCES} resources at a time."
        ));
    }
    let downloads = tempfile::tempdir().map_err(|e| e.to_string())?;
    let mut paths = Vec::with_capacity(sources.len());
    for (index, source) in sources.into_iter().enumerate() {
        let path = match source {
            TransferSource::Instance {
                instance_id: source_instance,
                resource_id,
            } => ledger_path(source_instance, resource_id)?,
            TransferSource::Server {
                connection_id,
                path,
            } => {
                // One folder per file so equal names from different folders never collide.
                let dir = downloads.path().join(index.to_string());
                std::fs::create_dir(&dir).map_err(|e| e.to_string())?;
                download_server_file(&manager, &connection_id, &path, &dir)
                    .await
                    .map_err(|_| format!("Could not download {path} from the server."))?
            }
        };
        paths.push(path.to_string_lossy().into_owned());
    }
    resource_import::start_with(app, instance_id, paths, ImportOrigin::Copy, downloads)
}
