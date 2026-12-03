use crate::game::installer::core::downloader::{download_to_destination, ExpectedHash};
use crate::game::installer::try_restore_artifact;
use crate::game::installer::types::ProgressReporter;
use anyhow::Result;
use futures::stream::{self, StreamExt, TryStreamExt};
use reqwest::Client;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

pub const MODPACK_DOWNLOAD_CONCURRENCY: usize = 8;

/// Shared bounded scheduler for provider and signed server-pack resources.
/// Dropping this future cancels pending work; an error stops the batch immediately.
pub async fn run_batch<I, F, Fut, T, E>(
    jobs: I,
    concurrency: usize,
    run: F,
) -> std::result::Result<Vec<T>, E>
where
    I: IntoIterator,
    F: FnMut(I::Item) -> Fut,
    Fut: std::future::Future<Output = std::result::Result<T, E>>,
{
    stream::iter(jobs)
        .map(run)
        .buffer_unordered(concurrency.max(1))
        .try_collect()
        .await
}

#[cfg(test)]
mod tests {
    use super::run_batch;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[tokio::test]
    async fn resources_overlap_without_exceeding_the_worker_limit() {
        let active = AtomicUsize::new(0);
        let peak = AtomicUsize::new(0);
        let results = run_batch(0..12, 3, |item| {
            let active = &active;
            let peak = &peak;
            async move {
                let count = active.fetch_add(1, Ordering::SeqCst) + 1;
                peak.fetch_max(count, Ordering::SeqCst);
                tokio::task::yield_now().await;
                active.fetch_sub(1, Ordering::SeqCst);
                Ok::<_, ()>(item)
            }
        })
        .await
        .unwrap();
        assert_eq!(results.len(), 12);
        assert_eq!(peak.load(Ordering::SeqCst), 3);
        assert_eq!(active.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn failed_resource_does_not_wait_for_stalled_downloads() {
        let result = tokio::time::timeout(
            std::time::Duration::from_secs(1),
            run_batch(0..2, 2, |item| async move {
                if item == 0 {
                    std::future::pending::<()>().await;
                }
                Err::<(), _>("resource failed")
            }),
        )
        .await
        .expect("the failed resource should end the batch immediately");
        assert_eq!(result, Err("resource failed"));
    }
}

pub struct BatchArtifact {
    pub name: String,
    pub urls: Vec<String>,
    pub path: PathBuf,
    pub sha1: Option<String>,
    pub sha512: Option<String>,
    pub label: String,
}

pub struct BatchDownloader {
    client: Client,
    concurrency: usize,
    instance_root: Option<PathBuf>,
}

struct BatchFileProgressReporter {
    parent: Arc<dyn ProgressReporter>,
}

impl ProgressReporter for BatchFileProgressReporter {
    fn start_step(&self, _name: &str, _total_steps: Option<u32>) {}

    fn update_bytes(&self, _transferred: u64, _total: Option<u64>) {}

    fn set_percent(&self, _percent: i32) {}

    fn set_message(&self, _message: &str) {}

    fn set_step_count(&self, _current: u32, _total: Option<u32>) {}

    fn set_substep(&self, _name: Option<&str>, _current: Option<u32>, _total: Option<u32>) {}

    fn set_actions(
        &self,
        _actions: Option<Vec<crate::game::installer::types::NotificationActionSpec>>,
    ) {
    }

    fn done(&self, _success: bool, _message: Option<&str>) {}

    fn is_cancelled(&self) -> bool {
        self.parent.is_cancelled()
    }

    fn is_paused(&self) -> bool {
        self.parent.is_paused()
    }

    fn is_dry_run(&self) -> bool {
        self.parent.is_dry_run()
    }
}

impl BatchDownloader {
    pub fn new(client: Client, concurrency: usize) -> Self {
        Self {
            client,
            concurrency,
            instance_root: None,
        }
    }

    pub(crate) fn for_modpack(client: Client, concurrency: usize, instance_root: &Path) -> Self {
        Self {
            instance_root: Some(instance_root.to_path_buf()),
            ..Self::new(client, concurrency)
        }
    }

    pub async fn download_all(
        &self,
        artifacts: Vec<BatchArtifact>,
        reporter: Arc<dyn ProgressReporter>,
        base_progress: i32,
        progress_weight: f32,
    ) -> Result<()> {
        // Deduplicate artifacts by path to avoid concurrent writes to the same file
        let mut unique_artifacts = Vec::new();
        let mut seen_paths = std::collections::HashSet::new();
        let mut seen_pack_paths = std::collections::HashSet::new();
        for artifact in artifacts {
            if self.instance_root.is_some() {
                anyhow::ensure!(
                    seen_pack_paths.insert(artifact.path.to_string_lossy().to_lowercase()),
                    "Duplicate modpack destination: {}",
                    artifact.path.display()
                );
            }
            if seen_paths.insert(artifact.path.clone()) {
                unique_artifacts.push(artifact);
            }
        }

        let total = unique_artifacts.len();
        if total == 0 {
            return Ok(());
        }

        let downloaded = Arc::new(AtomicUsize::new(0));
        reporter.set_percent(base_progress);
        reporter.set_step_count(0, Some(total as u32));

        run_batch(unique_artifacts, self.concurrency, |artifact| {
            let client = self.client.clone();
            let reporter = reporter.clone();
            let downloaded = downloaded.clone();

            async move {
                // Check for cancellation/pause before starting
                if reporter.is_cancelled() {
                    return Err(anyhow::anyhow!("Installation cancelled by user"));
                }

                while reporter.is_paused() {
                    if reporter.is_cancelled() {
                        return Err(anyhow::anyhow!("Installation cancelled by user"));
                    }
                    tokio::time::sleep(std::time::Duration::from_millis(200)).await;
                }

                // Try to restore from cache if label is provided
                let mut restored = false;
                if self.instance_root.is_none()
                    && artifact.sha512.is_none()
                    && !artifact.label.is_empty()
                {
                    match try_restore_artifact(&artifact.label, &artifact.path).await {
                        Ok(true) => {
                            log::debug!("Restored artifact from cache: {}", artifact.label);
                            restored = true;
                        }
                        Ok(false) => {}
                        Err(e) => {
                            log::warn!("Cache restore failed for {}: {:?}", artifact.label, e);
                        }
                    }
                }

                if !restored {
                    let mut success = false;
                    let mut last_err = None;

                    for url in &artifact.urls {
                        let current = downloaded.load(Ordering::SeqCst) + 1;
                        log::info!(
                            "Downloading: {} from {} ({}/{})",
                            artifact.name,
                            url,
                            current,
                            total
                        );
                        let file_reporter = BatchFileProgressReporter {
                            parent: reporter.clone(),
                        };

                        match download_to_destination(
                            &client,
                            url,
                            &artifact.path,
                            ExpectedHash::from_checksums(
                                artifact.sha1.as_deref(),
                                artifact.sha512.as_deref(),
                            ),
                            &file_reporter,
                            self.instance_root.as_deref(),
                        )
                        .await
                        {
                            Ok(_) => {
                                success = true;
                                break;
                            }
                            Err(e) => {
                                log::warn!(
                                    "Failed to download {} from {}: {}",
                                    artifact.name,
                                    url,
                                    e
                                );
                                last_err = Some(e);
                            }
                        }
                    }

                    if !success {
                        return Err(last_err.unwrap_or_else(|| {
                            anyhow::anyhow!("No download URLs provided for {}", artifact.name)
                        }));
                    }
                }

                let count = downloaded.fetch_add(1, Ordering::SeqCst) + 1;

                // Update progress
                let progress =
                    base_progress + ((count as f32 / total as f32) * progress_weight) as i32;
                reporter.set_percent(progress);
                reporter.set_step_count(count as u32, Some(total as u32));

                if count.is_multiple_of(10) || count == total {
                    log::info!(
                        "Batch download progress: {}/{} ({}%)",
                        count,
                        total,
                        progress
                    );
                }

                Ok(())
            }
        })
        .await?;

        Ok(())
    }
}
