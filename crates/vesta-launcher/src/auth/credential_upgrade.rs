//! Upgrade legacy plaintext account credentials with an idempotent SQLite cutover.
use super::credentials::{CredentialError, CredentialKey, Tokens};
use crate::utils::db::get_vesta_conn;
use diesel::{connection::SimpleConnection, prelude::*, sql_types::*};
use std::path::Path;
use std::sync::Mutex;

static UPGRADE_LOCK: Mutex<()> = Mutex::new(());

const LEGACY_FILTER: &str = "access_token IS NOT NULL OR refresh_token IS NOT NULL";

#[derive(QueryableByName)]
struct LegacyAccount {
    #[diesel(sql_type = Integer)]
    id: i32,
    #[diesel(sql_type = Text)]
    uuid: String,
    #[diesel(sql_type = Text)]
    account_type: String,
    #[diesel(sql_type = Nullable<Text>)]
    access_token: Option<String>,
    #[diesel(sql_type = Nullable<Text>)]
    refresh_token: Option<String>,
    #[diesel(sql_type = Nullable<Binary>)]
    encrypted_credentials: Option<Vec<u8>>,
}

#[derive(QueryableByName)]
struct Present {
    #[diesel(sql_type = Bool)]
    present: bool,
}

pub(crate) fn has_legacy_tokens(conn: &mut SqliteConnection) -> QueryResult<bool> {
    let has_account = diesel::sql_query(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'account') AS present",
    )
    .get_result::<Present>(conn)?
    .present;
    if !has_account {
        return Ok(false);
    }
    Ok(diesel::sql_query(format!(
        "SELECT EXISTS(SELECT 1 FROM account WHERE {LEGACY_FILTER}) AS present"
    ))
    .get_result::<Present>(conn)?
    .present)
}

pub(crate) fn scrub_backup(conn: &mut SqliteConnection) -> QueryResult<()> {
    if has_legacy_tokens(conn)? {
        conn.batch_execute("PRAGMA secure_delete = ON;")?;
        conn.batch_execute("UPDATE account SET access_token = NULL, refresh_token = NULL;")?;
    }
    Ok(())
}

pub(super) fn clear_legacy_account(conn: &mut SqliteConnection, uuid: &str) -> QueryResult<()> {
    let cleared = diesel::sql_query(format!(
        "UPDATE account SET access_token = NULL, refresh_token = NULL WHERE uuid = ? AND ({LEGACY_FILTER})"
    ))
    .bind::<Text, _>(uuid)
    .execute(conn)?;
    if cleared != 0 {
        conn.batch_execute("INSERT OR IGNORE INTO account_credential_cleanup (id) VALUES (1);")?;
    }
    Ok(())
}

pub(super) fn migrate_legacy(profile: &Path) -> Result<(), CredentialError> {
    let _guard = UPGRADE_LOCK
        .lock()
        .map_err(|_| CredentialError::Unavailable)?;
    let mut conn = get_vesta_conn().map_err(|_| CredentialError::Unavailable)?;
    if !has_legacy_tokens(&mut conn).map_err(|_| CredentialError::Unavailable)? {
        return Ok(());
    }
    // Release the pooled connection before asking the OS credential store for a key.
    drop(conn);
    let key = CredentialKey::load(profile, true)?;
    let mut conn = get_vesta_conn().map_err(|_| CredentialError::Unavailable)?;
    migrate_with_key(&mut conn, &key).map_err(|_| CredentialError::Unavailable)
}

fn migrate_with_key(conn: &mut SqliteConnection, key: &CredentialKey) -> anyhow::Result<()> {
    conn.batch_execute("PRAGMA secure_delete = ON;")?;
    conn.immediate_transaction(|conn| {
        let legacy = diesel::sql_query(format!(
            "SELECT id, uuid, account_type, access_token, refresh_token, encrypted_credentials \
             FROM account WHERE {LEGACY_FILTER}"
        ))
        .load::<LegacyAccount>(conn)?;
        if legacy.is_empty() {
            return Ok(());
        }
        for row in legacy {
            let tokens = Tokens {
                access: row.access_token,
                refresh: row.refresh_token,
            };
            let blob = if row.account_type.eq_ignore_ascii_case("Microsoft")
                && row.encrypted_credentials.is_none()
            {
                Some(key.seal(&row.uuid, &tokens)
                    .map_err(|_| anyhow::anyhow!("Unable to encrypt legacy account credentials"))?)
            } else {
                row.encrypted_credentials
            };
            diesel::sql_query(
                "UPDATE account SET encrypted_credentials = ?, access_token = NULL, refresh_token = NULL WHERE id = ?",
            )
            .bind::<Nullable<Binary>, _>(blob)
            .bind::<Integer, _>(row.id)
            .execute(conn)?;
        }
        conn.batch_execute("INSERT OR IGNORE INTO account_credential_cleanup (id) VALUES (1);")?;
        Ok(())
    })
}

pub(super) fn clean_databases(profile: &Path) -> anyhow::Result<()> {
    let _guard = UPGRADE_LOCK
        .lock()
        .map_err(|_| anyhow::anyhow!("Credential upgrade unavailable"))?;
    let mut conn = get_vesta_conn()?;
    let pending =
        diesel::sql_query("SELECT EXISTS(SELECT 1 FROM account_credential_cleanup) AS present")
            .get_result::<Present>(&mut conn)?
            .present;
    if !pending {
        return Ok(());
    }

    let backups = crate::utils::db::scrub_legacy_backups(profile);
    if !has_legacy_tokens(&mut conn)? {
        compact(&mut conn)?;
        if backups.is_ok() {
            conn.batch_execute("DELETE FROM account_credential_cleanup;")?;
        }
    }
    backups
}

pub(crate) fn compact(conn: &mut SqliteConnection) -> anyhow::Result<()> {
    #[derive(QueryableByName)]
    struct Checkpoint {
        #[diesel(sql_type = Integer)]
        busy: i32,
    }
    conn.batch_execute("VACUUM;")?;
    let checkpoint =
        diesel::sql_query("PRAGMA wal_checkpoint(TRUNCATE)").get_result::<Checkpoint>(conn)?;
    anyhow::ensure!(
        checkpoint.busy == 0,
        "Credential cleanup checkpoint is busy"
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::utils::db::VESTA_MIGRATIONS;
    use diesel_migrations::MigrationHarness;

    #[test]
    fn upgrade_preserves_account_and_tokens_and_scrubs_legacy_database_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("vesta.db");
        let mut conn = SqliteConnection::establish(path.to_str().unwrap()).unwrap();
        let pending = conn.pending_migrations(VESTA_MIGRATIONS).unwrap();
        for migration in &pending[..pending.len() - 1] {
            conn.run_migration(&**migration).unwrap();
        }
        conn.batch_execute("PRAGMA journal_mode = WAL; INSERT INTO account (uuid, username, access_token, refresh_token, is_active) VALUES ('id', 'Player', 'legacy-mc-fixture', 'legacy-ms-fixture', 1);").unwrap();
        conn.run_pending_migrations(VESTA_MIGRATIONS).unwrap();
        let key = CredentialKey::new(&[7; 32]).ok().unwrap();
        conn.batch_execute("CREATE TRIGGER simulated_failure BEFORE UPDATE OF encrypted_credentials ON account BEGIN SELECT RAISE(ABORT, 'fixture interrupted'); END;").unwrap();
        assert!(migrate_with_key(&mut conn, &key).is_err());
        assert!(has_legacy_tokens(&mut conn).unwrap());
        conn.batch_execute("DROP TRIGGER simulated_failure;")
            .unwrap();
        migrate_with_key(&mut conn, &key).unwrap();
        migrate_with_key(&mut conn, &key).unwrap();
        assert!(!has_legacy_tokens(&mut conn).unwrap());

        use crate::schema::account::dsl::*;
        let persisted = account
            .first::<crate::models::account::Account>(&mut conn)
            .unwrap();
        assert_eq!(persisted.username, "Player");
        assert!(persisted.is_active);
        let tokens = key
            .open(&persisted.uuid, &persisted.encrypted_credentials.unwrap())
            .ok()
            .unwrap();
        assert_eq!(tokens.access.as_deref(), Some("legacy-mc-fixture"));
        assert_eq!(tokens.refresh.as_deref(), Some("legacy-ms-fixture"));

        compact(&mut conn).unwrap();
        for path in [path, dir.path().join("vesta.db-wal")] {
            let bytes = std::fs::read(path).unwrap();
            assert!(!bytes
                .windows(b"legacy-mc-fixture".len())
                .any(|w| w == b"legacy-mc-fixture"));
            assert!(!bytes
                .windows(b"legacy-ms-fixture".len())
                .any(|w| w == b"legacy-ms-fixture"));
        }
    }
}
