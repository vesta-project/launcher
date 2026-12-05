# Localization

## Current desktop UI

The Solid app uses [Project Fluent](https://projectfluent.org/) with English strings in [the desktop catalogs](../../apps/desktop/src/localization/locales/en). Add new message IDs to [messages.ts](../../apps/desktop/src/localization/messages.ts) and render them through `t()`. Fluent uses hyphens in IDs where the TypeScript IDs use dots. Keep placeholders in the catalog so translators can change the sentence order.

[The Solid localization runtime](../../apps/desktop/src/localization/index.ts) applies the language preference and handles fallback and formatting. The active UI currently registers English. To check the catalogs, run `bun test --conditions development checks/localization.test.mjs` from `apps/desktop`.

## Native UI

The [native localization module](../../crates/vesta-launcher/src/localization) embeds [native catalogs](../../crates/vesta-launcher/locales) for surfaces such as the system tray. The [localization workflow](../../.github/workflows/localization.yml) checks the Solid and native catalogs.

Run `bun run i18n:check` from `apps/desktop` to validate native manifest metadata, message IDs and interpolation variables. From the repository root, run `cargo test --locked -p vesta-launcher --lib localization::tests` to check native Fluent syntax and runtime behavior. The native locale manifest controls which locales are enabled.

## Crowdin sync

Configure the Crowdin GitHub integration in source-and-translation-files mode with `main` as the source branch and the root [crowdin.yml](../../crowdin.yml) as its config. It maps the desktop and native English Fluent catalogs and exports each locale alongside the English directory in the corresponding catalog tree. Crowdin uses a service branch for translation pull requests back to `main`.
