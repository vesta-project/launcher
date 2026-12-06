// Database connection management using Diesel with r2d2 connection pooling

use diesel::prelude::*;
use diesel::r2d2::{self, ConnectionManager, Pool};
use diesel::result::{DatabaseErrorKind, Error as DieselError};
use diesel_migrations::{embed_migrations, EmbeddedMigrations, MigrationHarness};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

pub type DbPool = Pool<ConnectionManager<SqliteConnection>>;

/// Helper to retry database operations when locked.
/// For use in tasks, use `with_retry_cancellable`.
pub fn with_retry<T, F>(op: F) -> Result<T, anyhow::Error>
where
    F: FnMut() -> Result<T, diesel::result::Error>,
{
    with_retry_cancellable::<T, F, fn() -> bool>(None, op)
}

/// Helper to retry database operations when locked, with cancellation support.
pub fn with_retry_cancellable<T, F, C>(
    cancel_check: Option<C>,
    mut op: F,
) -> Result<T, anyhow::Error>
where
    F: FnMut() -> Result<T, diesel::result::Error>,
    C: Fn() -> bool,
{
    let mut attempts = 0;
    let max_attempts = 5;
    let mut backoff = 100; // ms

    loop {
        match op() {
            Ok(val) => return Ok(val),
            Err(e) => {
                attempts += 1;

                let is_busy = match &e {
                    DieselError::DatabaseError(DatabaseErrorKind::ReadOnlyTransaction, _) => true,
                    _ => {
                        let msg = e.to_string();
                        msg.contains("database is locked") || msg.contains("SQLITE_BUSY")
                    }
                };

                if is_busy && attempts < max_attempts {
                    // Check for cancellation if provided
                    if let Some(ref check) = cancel_check {
                        if check() {
                            return Err(anyhow::anyhow!(
                                "Database operation cancelled during retry"
                            ));
                        }
                    }

                    log::warn!(
                        "Database busy, retrying in {}ms (attempt {}/{})",
                        backoff,
                        attempts,
                        max_attempts
                    );
                    thread::sleep(Duration::from_millis(backoff));
                    backoff *= 2;
                    continue;
                }

                return Err(anyhow::anyhow!(
                    "Database operation failed after {} attempts: {}",
                    attempts,
                    e
                ));
            }
        }
    }
}

#[derive(Debug)]
struct SqliteCustomizer;

impl r2d2::CustomizeConnection<SqliteConnection, r2d2::Error> for SqliteCustomizer {
    fn on_acquire(&self, conn: &mut SqliteConnection) -> Result<(), r2d2::Error> {
        use diesel::connection::SimpleConnection;
        // Pool connections initialize concurrently; install the lock handler
        // before any pragma that may need to acquire a database lock.
        conn.batch_execute("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;")
            .map_err(r2d2::Error::QueryError)?;
        Ok(())
    }
}

// Embed migrations at compile time
// Separate migration sets for different databases
pub const VESTA_MIGRATIONS: EmbeddedMigrations = embed_migrations!("migrations/vesta");
pub const CONFIG_MIGRATIONS: EmbeddedMigrations = embed_migrations!("migrations/config");

/// Backups kept per database. Each is taken right before a launcher update changes the schema.
const MIGRATION_BACKUPS_KEPT: usize = 3;

/// Copy an existing database before pending migrations change it, so a bad update can be rolled
/// back by hand. A fresh database (no migrations applied yet) has nothing to keep. A failed copy
/// is logged and does not block startup: every migration still runs in its own transaction.
fn backup_before_migrations(
    conn: &mut SqliteConnection,
    db_path: &std::path::Path,
    first_pending: &str,
) {
    use diesel::connection::SimpleConnection;
    use diesel::sql_types::BigInt;

    #[derive(QueryableByName)]
    struct Count {
        #[diesel(sql_type = BigInt)]
        count: i64,
    }
    let applied = diesel::sql_query(
        "SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = '__diesel_schema_migrations'",
    )
    .get_result::<Count>(conn)
    .map(|row| row.count > 0)
    .unwrap_or(false);
    if !applied {
        return;
    }
    let Some(dir) = db_path
        .parent()
        .map(|parent| parent.join("database-backups"))
    else {
        return;
    };
    let file = db_path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("database.db");
    let version: String = first_pending
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    let target = dir.join(format!("{file}.before-{version}"));
    if target.exists() {
        return;
    }
    let result = std::fs::create_dir_all(&dir)
        .map_err(anyhow::Error::from)
        .and_then(|_| {
            if file == "vesta.db" && crate::auth::credential_upgrade::has_legacy_tokens(conn)? {
                // Keep the unsanitized snapshot in SQLite memory, including committed WAL frames.
                let uri = format!(
                    "file:vesta-backup-{}?mode=memory&cache=shared",
                    uuid::Uuid::new_v4()
                );
                let mut staged = SqliteConnection::establish(&uri)?;
                conn.batch_execute("PRAGMA temp_store = MEMORY;")?;
                let copy = vacuum_into(conn, &uri);
                let reset = conn.batch_execute("PRAGMA temp_store = DEFAULT;");
                copy?;
                reset?;
                crate::auth::credential_upgrade::scrub_backup(&mut staged)?;
                vacuum_into(&mut staged, &target.to_string_lossy())?;
            } else {
                vacuum_into(conn, &target.to_string_lossy())?;
            }
            Ok(())
        });
    match result {
        Ok(()) => log::info!(
            "Saved {} before migrating {}",
            target.display(),
            db_path.display()
        ),
        Err(error) => {
            log::warn!(
                "Unable to back up {} before migrating: {error}",
                db_path.display()
            );
            return;
        }
    }
    prune_migration_backups(&dir, file);
}

fn vacuum_into(conn: &mut SqliteConnection, target: &str) -> QueryResult<()> {
    diesel::sql_query("VACUUM INTO ?")
        .bind::<diesel::sql_types::Text, _>(target)
        .execute(conn)?;
    Ok(())
}

pub(crate) fn scrub_legacy_backups(profile: &std::path::Path) -> anyhow::Result<()> {
    let entries = match std::fs::read_dir(profile.join("database-backups")) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error.into()),
    };
    let mut first_error = None;
    for entry in entries {
        let entry = entry?;
        let name = entry.file_name();
        let name = name.to_string_lossy();
        let Some(version) = name.strip_prefix("vesta.db.before-") else {
            continue;
        };
        if version.is_empty()
            || !version
                .bytes()
                .all(|byte| byte.is_ascii_digit() || matches!(byte, b'-' | b'_'))
            || !entry.file_type()?.is_file()
        {
            continue;
        }
        let result = (|| -> anyhow::Result<()> {
            let mut backup = SqliteConnection::establish(&entry.path().to_string_lossy())?;
            crate::auth::credential_upgrade::scrub_backup(&mut backup)?;
            crate::auth::credential_upgrade::compact(&mut backup)
        })();
        if let Err(error) = result {
            first_error.get_or_insert(error);
        }
    }
    first_error.map_or(Ok(()), Err)
}

fn prune_migration_backups(dir: &std::path::Path, file: &str) {
    let prefix = format!("{file}.before-");
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let mut backups: Vec<_> = entries
        .filter_map(Result::ok)
        .filter(|entry| entry.file_name().to_string_lossy().starts_with(&prefix))
        .filter_map(|entry| Some((entry.metadata().ok()?.modified().ok()?, entry.path())))
        .collect();
    backups.sort_by(|a, b| b.0.cmp(&a.0));
    for (_, path) in backups.into_iter().skip(MIGRATION_BACKUPS_KEPT) {
        if let Err(error) = std::fs::remove_file(&path) {
            log::warn!("Unable to remove old backup {}: {error}", path.display());
        }
    }
}

/// Refresh query planner statistics where they are stale. Cheap when nothing changed.
fn optimize(conn: &mut SqliteConnection) {
    use diesel::connection::SimpleConnection;
    if let Err(error) = conn.batch_execute("PRAGMA optimize = 0x10002;") {
        log::debug!("PRAGMA optimize skipped: {error}");
    }
}

#[tauri::command]
pub fn get_db_status() -> Result<serde_json::Value, String> {
    let mut status = serde_json::json!({});

    // Check Vesta (vesta.db)
    if let Ok(mut conn) = get_vesta_conn() {
        let tables = get_tables(&mut conn);
        status["vesta"] = serde_json::json!({
            "tables": tables,
        });
    }

    // Check Config (app_config.db)
    if let Ok(mut conn) = get_config_conn() {
        let tables = get_tables(&mut conn);
        status["config"] = serde_json::json!({
            "tables": tables,
        });
    }

    Ok(status)
}

fn get_tables(conn: &mut SqliteConnection) -> Vec<String> {
    use diesel::sql_query;
    use diesel::RunQueryDsl;

    #[derive(QueryableByName)]
    struct TableName {
        #[diesel(sql_type = diesel::sql_types::Text)]
        name: String,
    }

    sql_query("SELECT name FROM sqlite_master WHERE type='table'")
        .load::<TableName>(conn)
        .map(|v| v.into_iter().map(|t| t.name).collect())
        .unwrap_or_default()
}

// Global connection pools
lazy_static::lazy_static! {
    static ref VESTA_POOL: Arc<Mutex<Option<DbPool>>> = Arc::new(Mutex::new(None));
    static ref CONFIG_POOL: Arc<Mutex<Option<DbPool>>> = Arc::new(Mutex::new(None));
}

/// Initialize the vesta.db connection pool
pub fn init_vesta_pool(path: PathBuf) -> Result<(), anyhow::Error> {
    let db_path = path.join("vesta.db");
    let url = db_path.to_string_lossy().to_string();

    log::info!("Connecting to vesta database at {}", url);

    let manager = ConnectionManager::<SqliteConnection>::new(url);
    let pool = Pool::builder()
        .max_size(16)
        .min_idle(Some(1))
        .connection_customizer(Box::new(SqliteCustomizer))
        .build(manager)?;

    // Run migrations
    let mut conn = pool.get()?;

    let pending = conn
        .pending_migrations(VESTA_MIGRATIONS)
        .map_err(|e| anyhow::anyhow!("Failed to check pending migrations: {}", e))?;

    log::info!("Vesta database: {} pending migrations found", pending.len());
    for m in &pending {
        log::info!("  - Pending: {}", m.name());
    }
    if let Some(first) = pending.first() {
        backup_before_migrations(&mut conn, &db_path, &first.name().version().to_string());
    }

    conn.run_pending_migrations(VESTA_MIGRATIONS)
        .map_err(|e| anyhow::anyhow!("Migration failed: {}", e))?;
    optimize(&mut conn);

    log::info!("✓ Vesta database initialized");

    *VESTA_POOL.lock().unwrap() = Some(pool);
    Ok(())
}

/// Initialize the app_config.db connection pool
pub fn init_config_pool(path: PathBuf) -> Result<(), anyhow::Error> {
    let db_path = path.join("app_config.db");
    let url = db_path.to_string_lossy().to_string();

    log::info!("Connecting to config database at {}", url);

    let manager = ConnectionManager::<SqliteConnection>::new(url);
    let pool = Pool::builder()
        .max_size(4)
        .min_idle(Some(1))
        .connection_customizer(Box::new(SqliteCustomizer))
        .build(manager)?;

    // Run migrations (same migrations, they'll check if tables exist)
    let mut conn = pool.get()?;

    let pending = conn
        .pending_migrations(CONFIG_MIGRATIONS)
        .map_err(|e| anyhow::anyhow!("Failed to check pending migrations: {}", e))?;

    log::info!(
        "Config database: {} pending migrations found",
        pending.len()
    );
    for m in &pending {
        log::info!("  - Pending: {}", m.name());
    }
    if let Some(first) = pending.first() {
        backup_before_migrations(&mut conn, &db_path, &first.name().version().to_string());
    }

    conn.run_pending_migrations(CONFIG_MIGRATIONS)
        .map_err(|e| anyhow::anyhow!("Config migration failed: {}", e))?;
    optimize(&mut conn);

    log::info!("✓ Config database initialized");

    *CONFIG_POOL.lock().unwrap() = Some(pool);
    Ok(())
}

/// Get a connection from the vesta.db pool
pub fn get_vesta_conn(
) -> Result<r2d2::PooledConnection<ConnectionManager<SqliteConnection>>, anyhow::Error> {
    VESTA_POOL
        .lock()
        .unwrap()
        .as_ref()
        .ok_or_else(|| anyhow::anyhow!("Vesta database pool not initialized"))?
        .get()
        .map_err(|e| anyhow::anyhow!("Failed to get vesta connection: {}", e))
}

/// Get a connection from the app_config.db pool
pub fn get_config_conn(
) -> Result<r2d2::PooledConnection<ConnectionManager<SqliteConnection>>, anyhow::Error> {
    CONFIG_POOL
        .lock()
        .unwrap()
        .as_ref()
        .ok_or_else(|| anyhow::anyhow!("Config database pool not initialized"))?
        .get()
        .map_err(|e| anyhow::anyhow!("Failed to get config connection: {}", e))
}

/// Get the vesta database pool (for advanced usage)
pub fn get_vesta_pool() -> Result<DbPool, anyhow::Error> {
    VESTA_POOL
        .lock()
        .unwrap()
        .clone()
        .ok_or_else(|| anyhow::anyhow!("Vesta database pool not initialized"))
}

/// Get the config database pool (for advanced usage)
pub fn get_config_pool() -> Result<DbPool, anyhow::Error> {
    CONFIG_POOL
        .lock()
        .unwrap()
        .clone()
        .ok_or_else(|| anyhow::anyhow!("Config database pool not initialized"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use diesel::migration::MigrationSource;
    use std::collections::HashSet;

    #[test]
    fn an_update_backs_up_an_existing_database_once_and_a_fresh_one_never() {
        let dir = tempfile::tempdir().unwrap();
        let fresh = dir.path().join("fresh.db");
        let mut conn = SqliteConnection::establish(&fresh.to_string_lossy()).unwrap();
        backup_before_migrations(&mut conn, &fresh, "2026-01-01-000000");
        assert!(!dir.path().join("database-backups").exists());

        // An earlier release: every migration but the last two.
        let path = dir.path().join("vesta.db");
        let mut conn = SqliteConnection::establish(&path.to_string_lossy()).unwrap();
        let all = conn.pending_migrations(VESTA_MIGRATIONS).unwrap().len();
        for _ in 0..all - 2 {
            conn.run_next_migration(VESTA_MIGRATIONS).unwrap();
        }
        let pending = conn.pending_migrations(VESTA_MIGRATIONS).unwrap();
        let version = pending[0].name().version().to_string();
        backup_before_migrations(&mut conn, &path, &version);
        conn.run_pending_migrations(VESTA_MIGRATIONS).unwrap();

        let backup = dir
            .path()
            .join("database-backups")
            .join(format!("vesta.db.before-{version}"));
        let mut copy = SqliteConnection::establish(&backup.to_string_lossy()).unwrap();
        assert_eq!(copy.pending_migrations(VESTA_MIGRATIONS).unwrap().len(), 2);
        let modified = std::fs::metadata(&backup).unwrap().modified().unwrap();
        backup_before_migrations(&mut conn, &path, &version);
        assert_eq!(
            std::fs::metadata(&backup).unwrap().modified().unwrap(),
            modified
        );
    }

    #[test]
    fn rollback_backup_preserves_metadata_without_copying_plaintext_from_wal() {
        use diesel::connection::SimpleConnection;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("vesta.db");
        let mut conn = SqliteConnection::establish(&path.to_string_lossy()).unwrap();
        conn.run_next_migration(VESTA_MIGRATIONS).unwrap();
        conn.batch_execute("PRAGMA journal_mode = WAL; INSERT INTO account (uuid, username, is_active, access_token, refresh_token) VALUES ('id', 'Player', 1, 'fixture-access', 'fixture-refresh');").unwrap();
        backup_before_migrations(&mut conn, &path, "20261207000000");
        assert!(crate::auth::credential_upgrade::has_legacy_tokens(&mut conn).unwrap());

        let backup_dir = dir.path().join("database-backups");
        let path = backup_dir.join("vesta.db.before-20261207000000");
        let mut copy = SqliteConnection::establish(&path.to_string_lossy()).unwrap();
        assert!(!crate::auth::credential_upgrade::has_legacy_tokens(&mut copy).unwrap());
        verify_backup_bytes(&path);

        // An older Vesta backup can contain plaintext from before the cutover.
        let older = backup_dir.join("vesta.db.before-2026-11-02-000000");
        vacuum_into(&mut conn, &older.to_string_lossy()).unwrap();
        scrub_legacy_backups(dir.path()).unwrap();
        verify_backup_bytes(&older);
    }

    fn verify_backup_bytes(path: &std::path::Path) {
        let bytes = std::fs::read(path).unwrap();
        for value in [b"fixture-access".as_slice(), b"fixture-refresh"] {
            assert!(!bytes.windows(value.len()).any(|window| window == value));
        }
        assert!(bytes
            .windows(b"Player".len())
            .any(|window| window == b"Player"));
    }

    #[test]
    fn migration_backups_keep_the_newest_few() {
        let dir = tempfile::tempdir().unwrap();
        for index in 0..MIGRATION_BACKUPS_KEPT + 2 {
            let path = dir.path().join(format!("vesta.db.before-{index}"));
            std::fs::write(&path, b"x").unwrap();
            let time =
                std::time::SystemTime::UNIX_EPOCH + Duration::from_secs(1_000 + index as u64);
            std::fs::File::options()
                .write(true)
                .open(&path)
                .unwrap()
                .set_modified(time)
                .unwrap();
        }
        std::fs::write(dir.path().join("app_config.db.before-0"), b"x").unwrap();
        prune_migration_backups(dir.path(), "vesta.db");
        let mut left: Vec<_> = std::fs::read_dir(dir.path())
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        left.sort();
        assert_eq!(
            left,
            [
                "app_config.db.before-0",
                "vesta.db.before-2",
                "vesta.db.before-3",
                "vesta.db.before-4"
            ]
        );
    }

    #[test]
    fn embedded_migration_versions_are_unique() {
        for (database, source) in [("config", &CONFIG_MIGRATIONS), ("vesta", &VESTA_MIGRATIONS)] {
            let migrations =
                <EmbeddedMigrations as MigrationSource<diesel::sqlite::Sqlite>>::migrations(source)
                    .unwrap();
            let mut versions = HashSet::new();
            for migration in migrations {
                let version = migration.name().version().to_string();
                assert!(
                    versions.insert(version.clone()),
                    "Duplicate {database} migration version: {version}"
                );
            }
        }
    }
}
