// DEMO (VES-241): the root of a pack viewer window. The launcher's theme, scheme, motion and
// language apply here too; nothing else from the shell runs (no tray, tasks or onboarding).
// The window starts hidden and is shown once the theme has painted, like the main window.
// `ViewerWindow` and `ViewerTitlebar` are shared with the mod inspector window (VES-242).
import type { JSX } from '@solidjs/web';
import { Show, createEffect, onSettled, untrack } from 'solid-js';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { IconButton, ToastRegion } from '@vesta/ui';
import { Icon } from '../../components/icon';
import { usePreferences } from '../../app/preferences';
import { detectPlatform } from '../../app/platform';
import { useConfigSync } from '../settings/config';
import { useReducedMotion } from '../settings/reduced-motion';
import { useThemeRuntime } from '../settings/theme-runtime';
import { initializeLocalization, t } from '../../localization';
import type { PackViewerTarget } from './entry';
import { PackViewer, type PackTitle } from './viewer';
import './window.css';

/** Two frames, bounded: a hidden window may never run animation frames. */
const afterPaint = () => new Promise<void>((resolve) => {
  const timer = setTimeout(resolve, 250);
  requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(timer); resolve(); }));
});

export function PackViewerWindow(props: { target: PackViewerTarget }) {
  return (
    <ViewerWindow>
      <PackViewer instanceId={props.target.instanceId} resourceId={props.target.resourceId}
        titlebar={(title) => <PackTitlebar title={title()} instanceName={props.target.instanceName} />} />
    </ViewerWindow>
  );
}

function PackTitlebar(props: { title: PackTitle; instanceName: string }) {
  return <ViewerTitlebar name={props.title.name} icon={props.title.icon} fallbackIcon="icons/content/resource-pack" instanceName={props.instanceName} kind="Resource pack" />;
}

/** A viewer window's page: the launcher's appearance and language, toasts, and the window frame. */
export function ViewerWindow(props: { children: JSX.Element }) {
  usePreferences();
  const themeReady = useThemeRuntime();
  useConfigSync(() => {});
  useReducedMotion();
  createEffect(() => undefined, () => untrack(() => { initializeLocalization(); }));
  onSettled(() => {
    let disposed = false;
    void themeReady.then(afterPaint).then(async () => {
      if (disposed) return;
      const win = getCurrentWindow();
      await win.show();
      await win.setFocus();
    }).catch((error: unknown) => console.error('Could not show the viewer window', error));
    return () => { disposed = true; };
  });
  return (
    <>
      <ToastRegion />
      <div class="pv-window" data-platform={detectPlatform()}>{props.children}</div>
    </>
  );
}

/** Launcher-style titlebar: instance › item, a dev note, and the window buttons. */
export function ViewerTitlebar(props: { name: string; icon?: string; fallbackIcon: string; instanceName: string; kind: string }) {
  createEffect(() => props.name, (name) => { document.title = `${name} - ${props.kind}`; });
  return (
    <header class="pv-titlebar" data-tauri-drag-region="deep">
      <span class="pv-titlebar-trail">
        <span class="pv-slot pv-slot-xs">
          <Show when={props.icon} fallback={<Icon name={props.fallbackIcon} size={12} />}>{(src) => <img src={src()} alt="" />}</Show>
        </span>
        <span class="pv-titlebar-instance">{props.instanceName}</span>
        <Icon name="icons/controls/chevron-right" size={12} />
        <span class="pv-titlebar-pack">{props.name}</span>
      </span>
      <span class="pv-titlebar-note">Preview, dev builds only</span>
      <Show when={detectPlatform() !== 'macos'}><WindowControls /></Show>
    </header>
  );
}

/** The launcher titlebar's window buttons (app/titlebar.tsx), without pulling in its stores. */
function WindowControls() {
  const win = () => getCurrentWindow();
  return (
    <div class="pv-window-controls">
      <IconButton variant="ghost" size="sm" label={t('nav.minimize')} tooltip={false} icon={<Icon name="icons/controls/minus" size={14} />} onClick={() => win().minimize()} />
      <IconButton variant="ghost" size="sm" label={t('nav.maximize')} tooltip={false}
        icon={<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3.25" y="3.25" width="9.5" height="9.5" rx="1.5" /></svg>}
        onClick={() => win().toggleMaximize()} />
      <IconButton variant="ghost" size="sm" tone="danger" label={t('nav.close')} tooltip={false} icon={<Icon name="icons/actions/close" size={14} />} onClick={() => win().close()} />
    </div>
  );
}
