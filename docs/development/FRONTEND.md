# Desktop frontend

The active application is [apps/desktop-solid](../../apps/desktop-solid). It uses Solid 2 and Vite. The [local agent guide](../../apps/desktop-solid/AGENTS.md) covers reactivity and diagnostics.

| Path inside the app | Responsibility |
| --- | --- |
| `src/app/` | Shell, title bar, sidebar, routes and navigation |
| `src/pages/` | Screen composition |
| `src/features/` | Feature models, state, and Tauri command bindings |
| `src/components/` | Shared components that can use launcher state |
| `ui/` | Reusable interface primitives, independent of launcher state and Tauri |
| `workbench/` | Component examples and fixtures |
| `checks/` | Bun tests for frontend models, view behavior and native boundaries |

Reuse the [UI primitives and tokens](../../apps/desktop-solid/ui/README.md). Keep Tauri calls in the feature's native adapter and keep state that affects multiple screens in the owning feature. Native commands manage durable changes and report long-running progress through tasks and events. See [theming](../features/THEMING.md) for styles and [localization](LOCALIZATION.md) for strings.

From `apps/desktop-solid`, use `bun run dev` for the web client, `bun run workbench` for component examples, and `bun run tauri:dev` for native behavior with an isolated dev profile.
