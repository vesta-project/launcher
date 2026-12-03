# Localization

## Current desktop UI

The Solid app uses [Project Fluent](https://projectfluent.org/) with English strings in [the desktop catalogs](../../apps/desktop-solid/src/localization/locales/en). Add new message IDs to [messages.ts](../../apps/desktop-solid/src/localization/messages.ts) and render them through `t()`. Fluent uses hyphens in IDs where the TypeScript IDs use dots. Keep placeholders in the catalog so translators can change the sentence order.

[The Solid localization runtime](../../apps/desktop-solid/src/localization/index.ts) applies the language preference and handles fallback and formatting. The active UI currently registers English. To check the catalogs, run `bun test --conditions development checks/localization.test.mjs` from `apps/desktop-solid`.

## Native UI

The [native localization module](../../crates/vesta-launcher/src/localization) embeds [native catalogs](../../crates/vesta-launcher/locales) for surfaces such as the system tray. [Crowdin](../../crowdin.yml) synchronizes those catalogs. The [localization workflow](../../.github/workflows/localization.yml) checks the Solid and native catalogs.

Run `bun run i18n:check` from `apps/desktop-solid` to validate native manifest metadata, message IDs and interpolation variables. From the repository root, run `cargo test --locked -p vesta-launcher --lib localization::tests` to check native Fluent syntax and runtime behavior. The native locale manifest controls which locales are enabled.
