# Theming

The current app resolves built-in and custom themes into `--vesta-*` CSS tokens. Theme changes apply across the launcher, including onboarding. The window's native material is applied separately.

| Area | Implementation |
| --- | --- |
| Appearance controls | [appearance.tsx](../../apps/desktop-solid/src/pages/settings/sections/appearance.tsx) |
| Theme choices, custom recipes and overrides | [theme-model.ts](../../apps/desktop-solid/src/features/settings/theme-model.ts), [theme-tweaks.ts](../../apps/desktop-solid/src/features/settings/theme-tweaks.ts) |
| Color roles and frame tokens | [theme-roles.ts](../../apps/desktop-solid/src/features/settings/theme-roles.ts) |
| Applying tokens and window effects | [theme-runtime.ts](../../apps/desktop-solid/src/features/settings/theme-runtime.ts), [window-effects.ts](../../apps/desktop-solid/src/features/settings/window-effects.ts) |
| Frame, sidebar and page surround | [frame.css](../../apps/desktop-solid/src/app/frame.css), [rail.css](../../apps/desktop-solid/src/app/rail.css), [board.css](../../apps/desktop-solid/src/components/board.css) |

**Library only** places the theme background behind the Library page and paints an opaque surround. The title bar and sidebar controls still apply. Blend joins the bars with a rounded corner and inner edge. Clean uses a straight seam. The surround sits beneath the frame lines so the lines remain visible. The What's New scenes reuse these tokens.

See the [UI token and cascade reference](../../apps/desktop-solid/ui/README.md). For frame changes, run the [theme role](../../apps/desktop-solid/checks/theme-roles.test.js), [theme runtime](../../apps/desktop-solid/checks/theme-runtime.test.js) and [appearance control](../../apps/desktop-solid/checks/appearance-frame-controls.test.js) checks.
