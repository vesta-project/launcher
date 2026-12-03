# Localization

## Current desktop UI

The Solid app uses [Project Fluent](https://projectfluent.org/) with English strings in [the desktop catalogs](../../apps/desktop-solid/src/localization/locales/en). Add new message IDs to [messages.ts](../../apps/desktop-solid/src/localization/messages.ts) and render them through `t()`. Fluent uses hyphens in IDs where the TypeScript IDs use dots. Keep placeholders in the catalog so translators can change the sentence order.

[The Solid localization runtime](../../apps/desktop-solid/src/localization/index.ts) applies the language preference and handles fallback and formatting. The active UI currently registers English. To check the catalogs, run `bun test --conditions development checks/localization.test.mjs` from `apps/desktop-solid`.

## Native UI and retained catalogs

The [native localization module](../../vesta-launcher/src-tauri/src/localization) embeds [the shared native catalogs](../../vesta-launcher/locales) for surfaces such as the system tray. [Crowdin](../../crowdin.yml) and the [localization workflow](../../.github/workflows/localization.yml) still target those catalogs and validate the retained frontend. The Solid app's catalogs are in a separate tree.

Run `bun run i18n:check` from `vesta-launcher` for catalog and manifest validation. The locale manifest controls which native locales are enabled. Review the catalogs and test the tray before enabling another locale.
