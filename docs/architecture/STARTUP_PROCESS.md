# Desktop startup

1. The [active Tauri entry point](../../apps/desktop-solid/src-tauri/src/main.rs) passes its generated context to [the shared backend](../../vesta-launcher/src-tauri/src/lib.rs).
2. [Native setup](../../vesta-launcher/src-tauri/src/setup.rs) initializes the profile, databases, window and services. Startup stages live in [the backend startup modules](../../vesta-launcher/src-tauri/src/startup).
3. [App.tsx](../../apps/desktop-solid/src/App.tsx) starts localization, theme and preference synchronization, native window effects and onboarding. It shows the welcome flow or the main shell according to onboarding state.
4. [desktop.ts](../../apps/desktop-solid/src/platform/desktop.ts) manages the frontend’s desktop lifecycle and asks Tauri to present the window after theme and native material initialization. Its bounded waits let it proceed if an effect is slow.

Run through the [isolated dev wrapper](../development/DEVELOPMENT.md#development) when checking startup. See the [native startup](../../apps/desktop-solid/checks/native-startup.test.js) and [theme startup](../../apps/desktop-solid/checks/theme-startup.test.js) checks for the expected behavior.
