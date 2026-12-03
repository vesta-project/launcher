# Developer setup

Install the stable Rust toolchain, [Bun](https://bun.sh/) and the native prerequisites for your platform. Java is needed by some Minecraft installer processors.

On Windows, install the MSVC build tools and Windows SDK, and use the WebView2 runtime. On macOS, install the Xcode command-line tools. On Linux, install the Tauri and WebKitGTK development libraries. The [Linux CI job](../../.github/workflows/ci.yml) lists the current Ubuntu packages. On Fedora, install `webkit2gtk4.1-devel`, `gtk3-devel`, `libappindicator-gtk3-devel`, `librsvg2-devel`, `libxdo-devel`, `openssl-devel`, `gcc`, `make`, `pkgconf-pkg-config`, `curl`, `file`, `xdg-utils` and `bubblewrap`.

## Development

Run from the repository root:

```sh
bun install
bun run vesta:dev
```

The root install script installs the dependencies for `apps/desktop-solid`. The dev wrapper uses the separate Vesta Launcher Dev identity and defaults to `apps/desktop-solid/.dev-profile`. Verify that any `VESTA_DEV_PROFILE_DIR` override points to an isolated dev directory. Use the wrapper so the native build and profile settings are applied.

For Web UI work, run `bun run dev` from `apps/desktop-solid`. Vite listens on port 1430. The component workbench uses `bun run workbench` on port 1431. See the [frontend guide](FRONTEND.md) for the code layout.

Launcher logs live in `logs/` under the active profile. Minecraft logs live under each instance's game directory. See [desktop startup](../architecture/STARTUP_PROCESS.md) for the order services and UI initialize.

## Checks and builds

- `bun run check` runs the frontend TypeScript and lint checks.
- `bun run format` formats the active UI. `cargo fmt --all` formats the root Rust workspace.
- Follow the [targeted checks](TESTS.md) for the changed code.
- `bun run vesta:build` packages the active desktop app. Release builds require updater signing configuration. The [release workflow](../../.github/workflows/release.yml) builds the published packages.
- `bun run version:bump <version-or-increment>` updates the active desktop app's version files.

## Game launch helpers

Windows uses the bundled `vesta-sandbox-exec` helper. Build it with `cargo build -p vesta-sandbox --bin vesta-sandbox-exec --locked` for focused sandbox development. Rebuild the Java exit handler after changing its source using the platform script in [the exit-handler directory](../../crates/vesta-launcher/resources/exit-handler). Linux confinement uses Bubblewrap, unprivileged user namespaces and Landlock for the relevant presets. See the [sandbox ADR](../adr/0010-instance-os-sandbox-vesta-sandbox-crate.md) for the platform boundaries.
