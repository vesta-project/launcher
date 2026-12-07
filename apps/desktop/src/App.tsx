import { Show, createEffect, untrack } from 'solid-js';
import './styles/base.css';
import './styles/tokens/palette.css';
import './styles/tokens/semantic.css';
import './styles/tokens/brand.css';
// Built-in style packs, each keyed on data-vesta-style-pack (theme-model.ts stylePack).
import './styles/packs/turf.css';
import { ToastRegion } from '@vesta/ui';
import { startDesktop } from './platform/desktop';
import { Shell } from './app/shell';
import { initializeLocalization } from './localization';
import { usePreferences } from './app/preferences';
import { useConfigSync } from './features/settings/config';
import { checkForUpdates, updateStatus } from './features/settings/updates';
import { useReducedMotion } from './features/settings/reduced-motion';
import { useThemeRuntime } from './features/settings/theme-runtime';
import { useWindowEffects } from './features/settings/window-effects';
import { onboarding, startOnboarding } from './features/onboarding';
import { WelcomePage } from './pages/welcome/welcome-page';
import { WelcomeWarp } from './pages/welcome/welcome-warp';
import { PackViewerDemoWindow, packViewerWindowTarget } from './features/pack-viewer-demo/entry'; // DEMO (VES-241)
import { ModViewerDemoWindow, modViewerWindowTarget } from './features/mod-parser-demo/entry'; // DEMO (VES-242)

if (import.meta.env.DEV) void import('./features/activity/activity-fixtures');

// DEMO (VES-241): a dev-only resource pack viewer window renders only the viewer.
const packViewer = import.meta.env.DEV ? packViewerWindowTarget() : undefined;
// DEMO (VES-242): likewise for the dev-only mod inspector window.
const modViewer = import.meta.env.DEV ? modViewerWindowTarget() : undefined;
export default function App() {
  return (
    <Show when={packViewer} fallback={<Show when={modViewer} fallback={<LauncherApp />}>{(target) => <ModViewerDemoWindow target={target()} />}</Show>}>
      {(target) => <PackViewerDemoWindow target={target()} />}
    </Show>
  );
}

function LauncherApp() {
  // Appearance and settings are app-wide: the welcome flow previews theme changes live too.
  usePreferences();
  const themeReady = useThemeRuntime();
  // The window is presented once theme and first native material are in place (the latter bounded).
  const effectReady = useWindowEffects();
  useConfigSync((initial) => {
    if (initial.startup_check_updates && untrack(updateStatus).state === 'idle') {
      void checkForUpdates();
    }
  });
  useReducedMotion();
  // One-time start-up: its reads are snapshots, never dependencies.
  createEffect(
    () => undefined,
    () =>
      untrack(() => {
        initializeLocalization();
        const stopDesktop = startDesktop(Promise.all([themeReady, effectReady]).then(() => undefined));
        const stopOnboarding = startOnboarding();
        return () => { stopOnboarding(); stopDesktop(); };
      }),
  );
  return (
    <>
      <ToastRegion />
      <Show when={onboarding.status() !== 'loading'} fallback={<div style={{ position: 'fixed', inset: '0', background: 'var(--vesta-color-canvas)' }} />}>
        <Show when={onboarding.status() === 'done'}><Shell /></Show>
        {/* Leaving setup keeps the welcome screen up for the warp, over the arriving shell. */}
        <Show when={onboarding.status() === 'active' || onboarding.exiting()}><WelcomePage /></Show>
        <Show when={onboarding.exiting()}><WelcomeWarp /></Show>
      </Show>
    </>
  );
}
