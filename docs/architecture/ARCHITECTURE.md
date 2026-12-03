# Launcher architecture

| Path | Responsibility |
| --- | --- |
| [apps/desktop-solid](../../apps/desktop-solid) | Active Solid 2 UI, workbench and Tauri app. The release workflow packages this app. Its native entry point calls the shared `vesta_launcher::run`. |
| [vesta-launcher/src-tauri](../../vesta-launcher/src-tauri) | Shared Rust backend. Tauri commands, startup, profile storage, SQLite migrations, native services, task management and game launch. |
| [vesta-launcher/resources](../../vesta-launcher/resources) | Bundled Java exit handler used when launching Minecraft. |
| [crates/piston-lib](../../crates/piston-lib) | Minecraft metadata, game installation, runtime preparation and launch primitives. |
| [crates/modpack-engine](../../crates/modpack-engine) | Shared modpack archive, planning and update logic. |
| [crates/vesta-sandbox](../../crates/vesta-sandbox) | Cross-platform launch confinement and the bundled sandbox helper. |
| [crates/vesta-host-client](../../crates/vesta-host-client) and [crates/vesta-server-client](../../crates/vesta-server-client) | Remote [Host and Minecraft-server clients](SERVERS.md). |

Solid invokes native commands and observes events or channels. Rust owns the durable state and long-running work. Tasks report progress through the notification manager. Use `client_key` for updates to an existing notification. Profile databases use SQLite and Diesel. The shared backend keeps the migration sets under `migrations/config` and `migrations/vesta`.

## Retained frontend

`vesta-launcher/src` and `vesta-launcher/ui` contain the earlier desktop frontend. The current UI and release entry point live in `apps/desktop-solid`. The old directory also contains the shared backend, native bundle resources and legacy localization inputs wired into CI and Crowdin. Retiring the old UI means migrating those remaining references and removing the obsolete frontend files while keeping the shared native crate and bundle inputs available to the release build.
