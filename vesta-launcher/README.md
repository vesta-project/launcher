# Shared launcher backend and retained frontend

The active app is [apps/desktop-solid](../apps/desktop-solid). It uses the shared Rust backend in [src-tauri](src-tauri) and bundles the [Java exit handler](resources/exit-handler) from this directory.

The earlier frontend remains in `src/` and `ui/`. See the [architecture overview](../docs/architecture/ARCHITECTURE.md) for the current layout and [localization](../docs/development/LOCALIZATION.md) for the remaining CI and Crowdin references.
