use diesel::connection::SimpleConnection;
use diesel::migration::MigrationVersion;
use diesel::prelude::*;
use diesel_migrations::{EmbeddedMigrations, MigrationHarness};
use std::path::Path;
use vesta_launcher::schema::vesta::{account, instance};
use vesta_launcher::utils::config::get_app_config;
use vesta_launcher::utils::db::{
    get_config_conn, get_vesta_conn, init_config_pool, init_vesta_pool, CONFIG_MIGRATIONS,
    VESTA_MIGRATIONS,
};

fn seed_released_db(
    path: &Path,
    migrations: EmbeddedMigrations,
    released_through: &str,
    seed: &str,
) {
    let mut conn = SqliteConnection::establish(path.to_str().unwrap()).unwrap();
    let pending = conn.pending_migrations(migrations).unwrap();
    let released_through = MigrationVersion::from(released_through);
    let last_released = pending
        .iter()
        .position(|migration| migration.name().version() == released_through)
        .expect("release migration is present");
    for migration in &pending[..=last_released] {
        conn.run_migration(migration.as_ref()).unwrap();
    }
    conn.batch_execute(seed).unwrap();
}

#[test]
fn released_profile_preserves_account_instance_and_settings_after_upgrade() {
    let profile = tempfile::tempdir().unwrap();
    let root = profile.path();

    // Last config and game-data migrations shipped in v0.1.0-alpha.33.
    seed_released_db(
        &root.join("app_config.db"),
        CONFIG_MIGRATIONS,
        "20261012000000",
        "UPDATE app_config SET last_window_width = 1234, telemetry_enabled = 0 WHERE id = 1;",
    );
    seed_released_db(
        &root.join("vesta.db"),
        VESTA_MIGRATIONS,
        "20261013000000",
        "INSERT INTO account (id, uuid, username, is_active)
            VALUES (7, '00000000000000000000000000000007', 'UpgradeFixture', 1);
         INSERT INTO instance (id, name, minecraft_version, modloader)
            VALUES (42, 'Upgrade instance', '1.21.1', 'fabric');",
    );

    init_config_pool(root.to_path_buf()).unwrap();
    init_vesta_pool(root.to_path_buf()).unwrap();

    let config = get_app_config().unwrap();
    assert_eq!(config.last_window_width, 1234);
    assert!(!config.telemetry_enabled);
    assert_eq!(config.theme_window_effect_strength, 50);
    assert_eq!(config.motion_style, "theme");
    assert!(!get_config_conn()
        .unwrap()
        .has_pending_migration(CONFIG_MIGRATIONS)
        .unwrap());

    let mut vesta = get_vesta_conn().unwrap();
    let saved_account = account::table
        .find(7)
        .select((account::uuid, account::username, account::is_active))
        .first::<(String, String, bool)>(&mut vesta)
        .unwrap();
    assert_eq!(
        saved_account,
        (
            "00000000000000000000000000000007".into(),
            "UpgradeFixture".into(),
            true,
        )
    );
    let saved_instance = instance::table
        .find(42)
        .select((
            instance::name,
            instance::minecraft_version,
            instance::modloader,
        ))
        .first::<(String, String, Option<String>)>(&mut vesta)
        .unwrap();
    assert_eq!(
        saved_instance,
        (
            "Upgrade instance".into(),
            "1.21.1".into(),
            Some("fabric".into())
        )
    );
    assert!(!vesta.has_pending_migration(VESTA_MIGRATIONS).unwrap());
}
