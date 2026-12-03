# Launcher architecture

| Path | Responsibility |
| --- | --- |
| [apps/desktop-solid](../../apps/desktop-solid) | Active Solid 2 UI, workbench and Tauri app. The release workflow packages this app. Its native entry point calls the shared `vesta_launcher::run`. |
| [crates/vesta-launcher](../../crates/vesta-launcher) | Shared Rust backend. Tauri commands, startup, profile storage, SQLite migrations, native services, task management and game launch. |
| [crates/vesta-launcher/resources](../../crates/vesta-launcher/resources) | Bundled Java exit handler used when launching Minecraft. |
| [crates/piston-lib](../../crates/piston-lib) | Minecraft metadata, game installation, runtime preparation and launch primitives. |
| [crates/modpack-engine](../../crates/modpack-engine) | Shared modpack archive, planning and update logic. |
| [crates/vesta-sandbox](../../crates/vesta-sandbox) | Cross-platform launch confinement and the bundled sandbox helper. |
| [crates/vesta-host-client](../../crates/vesta-host-client) and [crates/vesta-server-client](../../crates/vesta-server-client) | Remote [Host and Minecraft-server clients](SERVERS.md). |

Solid invokes native commands and observes events or channels. Rust owns the durable state and long-running work. Tasks report progress through the notification manager. Use `client_key` for updates to an existing notification. Profile databases use SQLite and Diesel. The shared backend keeps the migration sets under `migrations/config` and `migrations/vesta`.

## Desktop packaging

The [desktop Tauri config](../../apps/desktop-solid/src-tauri/tauri.conf.json) owns the app identifier, release assets and installer options. The desktop build script stages the target-specific sandbox helper before Tauri reads bundle resources. The backend crate's Tauri config provides a windowless context for native tests.
