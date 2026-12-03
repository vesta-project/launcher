# Targeted checks

Choose the checks that cover the changed path. See [developer setup](DEVELOPMENT.md) for prerequisites.

## Desktop UI

Run these from `apps/desktop`:

```sh
bun test --conditions development checks/<name>.test.js
bun run check
```

The first command runs a selected Bun test file. `bun run check` runs TypeScript and Oxlint. Run `bun run build` for changes that affect Vite or production frontend output. The [CI workflow](../../.github/workflows/ci.yml) defines the full frontend gate.

## Rust

Run targeted tests from the repository root:

```sh
cargo test --locked -p vesta-server-client --test error_inventory
cargo test --locked -p vesta-launcher --lib servers::
cargo test --locked -p piston-lib --lib
```

Use the command for the affected crate and add a test filter where appropriate. The active desktop bundle has its own Cargo workspace. For changes to that entry point or its native wiring, run `cargo check --locked --manifest-path apps/desktop/src-tauri/Cargo.toml`.

## Native behavior

Run the launcher with [the dev wrapper](DEVELOPMENT.md#development) and confirm the effective profile before testing. Checks that require a running Vesta Server use a separate test agent. See [test-agent setup](server-client-followup.md) and [performance checks](server-performance.md).

## Release upgrades

Run `cargo test --locked -p vesta-launcher --test upgrade_profile` from the repository root. It builds a disposable profile at the v0.1.0-alpha.33 schema and checks that startup migrations preserve a saved account, instance and settings.

For an installer smoke test, use a disposable VM or a dedicated test machine. Install the previous release and create a test profile with an instance and a changed setting. Install the candidate over it, confirm the profile and settings are present, then launch the saved instance. Repeat for each platform you plan to ship.
