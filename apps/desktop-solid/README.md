# Vesta desktop app

This is the active Solid 2 frontend and Tauri 2 desktop entry point. Release builds use the Vesta Launcher application identity and share the Rust backend in [vesta-launcher/src-tauri](../../vesta-launcher/src-tauri).

From this directory:

```sh
bun install
bun run dev
```

Vite listens on port 1430. Use `bun run workbench` for component examples on port 1431. Use `bun run tauri:dev` when you need native behavior. The wrapper selects the dev application identity and uses `.dev-profile/` unless `VESTA_DEV_PROFILE_DIR` is set. Confirm that any override points to an isolated dev profile before launching. An existing window can reconnect to Vite before the current native build finishes. Verify the native executable when testing Rust changes.

`bun run build` emits the frontend to `dist/client`. `bun run tauri:build` packages the desktop app. See the [developer guide](../../docs/development/DEVELOPMENT.md) for prerequisites and packaging, and [targeted checks](../../docs/development/TESTS.md) for verification.
