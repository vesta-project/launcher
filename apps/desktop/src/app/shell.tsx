import { ServerEulaDialog } from '../features/servers/eula-dialog';
import { useNavigationPreloading } from "./navigation-preload";
import { NativeImportDialog } from '../features/instances/native-import-dialog';
import { GlobalImportDialog } from '../pages/create/import-dialog';
import { InstanceDeleteDialog } from '../features/instances/delete-dialog';
import { useNativeDropZone, watchFileDrag } from '../features/file-drop/zone';
import { FileDragHint } from '../features/file-drop/drag-hint';
import { DropTargetDialog, reviewUntargetedDrop } from '../features/file-drop/drop-target-dialog';
import { startNativeFileDrop } from '../features/file-drop/native-bridge';
import { createEffect, createMemo, createSignal, onSettled, untrack } from 'solid-js';
import { Match, Switch, Show, onCleanup } from 'solid-js';
import { isServer } from '@solidjs/web';
import { loadMetadata } from '../features/instances/metadata';
import { AccountLoginDialog } from '../features/accounts/account-login-dialog';
import { ExternalLinkDialog } from '../features/links/external-link-dialog';
import { LinkPreview } from '../features/links/link-preview';
import { TooltipHints } from '@vesta/ui';
import { useInstanceSync } from '../features/instances/native-service';
import { useAccountSync } from '../features/accounts/accounts';
import { prefetchSettingsWhenIdle, useSettingsResourceSync } from '../features/settings/resources';
import { BrowsePage } from '../pages/browse/browse-page';
import { CreatePage } from '../pages/create/create-page';
import { LibraryPage } from '../pages/library/library-page';
import { SettingsPage } from '../pages/settings/settings-page';
import { GlobalChangelogDialog } from '../pages/settings/sections/changelog-dialog';
import { ServersPage } from '../pages/servers/servers-page';
import { useServerStatusSync, useServerSync } from '../features/servers/store';
import { useHostSync } from '../features/servers/hosts-store';
import { useHostEvents } from '../features/servers/host-events';
import { locale, t } from '../localization';
import { Rail } from './rail';
import { currentPath, route } from './router';
import { Titlebar } from './titlebar';
import { detectPlatform } from './platform';
import { watchFrameSplit } from './frame-split';
import { endStaleMorph, goBack } from './transition';
import './shell.css';
import './frame.css';
import './page-morph.css';
import '../styles/reduced-motion.css';
import { useInstanceShortcutRuntime } from '../features/instances/shortcut-runtime';
import { useShortcutRuntime } from '../features/settings/shortcut-runtime';
import { onboarding } from '../features/onboarding';
import { whatsNew } from '../features/whats-new';
import { Tour } from './tour/tour';
import { WhatsNew } from './whats-new/whats-new';

const platform = detectPlatform();

/**
 * Window frame: the rail is a full-height spine on the left with the account at its top, in the
 * titlebar row, and the titlebar starts beside it. On macOS the titlebar keeps the whole top row
 * for the native traffic lights and the rail starts below it (see shell.css).
 */
export function Shell() {
  onSettled(() => startNativeFileDrop());
  onSettled(() => { if (!untrack(onboarding.exiting)) void whatsNew.check(); });
  onSettled(() => watchFileDrag());
  useNavigationPreloading();
  useAccountSync();
  useShortcutRuntime();
  useSettingsResourceSync();
  prefetchSettingsWhenIdle();
  useInstanceSync();
  useServerSync();
  useServerStatusSync(
    () => route().page === 'servers' && !route().section,
    () => {
      const { page, section } = route();
      return page === 'servers' && section !== 'host' && section !== 'setup' && section !== 'add' ? section : undefined;
    },
  );
  useHostSync(t, locale);
  useHostEvents();
  useInstanceShortcutRuntime();
  useMouseBack();
  createEffect(currentPath, endStaleMorph, { name: 'endStaleMorph' });
  let visitedCreate = false;
  const keepCreate = createMemo(() => { visitedCreate ||= route().page === 'create'; return visitedCreate; }, { name: 'createSessionMounted' });
  // A page of results is costly to build, so Browse is kept as it was left rather than rebuilt.
  // It is also built ahead, once the app is idle after starting, so the first visit opens at
  // once (on its loading state if the results are still on their way).
  let visitedBrowse = false;
  const [browseWarm, setBrowseWarm] = createSignal(false, { name: 'browseWarm' });
  onSettled(() => {
    // Also fetch the Minecraft and loader version lists ahead, so Create, Versions, Browse's
    // filters and the server pack pages open with them ready instead of waiting on the host.
    const warm = () => {
      setBrowseWarm(true);
      void loadMetadata();
    };
    const idle = window.requestIdleCallback?.(warm, { timeout: 4000 });
    const timer = idle === undefined ? window.setTimeout(warm, 1500) : undefined;
    return () => {
      if (idle !== undefined) window.cancelIdleCallback?.(idle);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  });
  const keepBrowse = createMemo(() => { visitedBrowse ||= route().page === 'browse' || browseWarm(); return visitedBrowse; }, { name: 'browseSessionMounted' });
  let shellElement!: HTMLDivElement;
  onSettled(() => watchFrameSplit(shellElement));
  let dropElement: HTMLElement | undefined;
  // Catch-all: drops that miss every target still ask which instance should get them,
  // but it stays quiet so the whole window never lights up.
  useNativeDropZone({ element: () => dropElement, disabled: () => route().page === 'create', drop: reviewUntargetedDrop, quiet: true });

  return (
    <div ref={shellElement} data-vesta="shell" data-platform={platform}>
      <Titlebar />
      <AccountLoginDialog />
      <GlobalChangelogDialog />
      <TooltipHints />
      <LinkPreview />
      <ExternalLinkDialog />
      <ServerEulaDialog />
      <DropTargetDialog />
      <FileDragHint enabled={route().page !== 'create'} onLibrary={route().page === 'library' && !route().section} />
      <NativeImportDialog />
      <GlobalImportDialog />
      <InstanceDeleteDialog />
      <Tour />
      <WhatsNew />
      <div data-vesta="shell-body">
        <Rail />
        <main ref={(element) => { dropElement = element; }} data-vesta="scene" id="scene" tabindex={-1}>
          <Show when={keepCreate()}><div style={{ display: route().page === 'create' ? 'contents' : 'none' }}><CreatePage /></div></Show>
          <Show when={keepBrowse()}><div style={{ display: route().page === 'browse' ? 'contents' : 'none' }}><BrowsePage /></div></Show>
          <Switch>
            <Match when={route().page === 'library'}>
              <LibraryPage />
            </Match>
            <Match when={route().page === 'servers'}>
              <ServersPage />
            </Match>
            <Match when={route().page === 'settings'}>
              <SettingsPage />
            </Match>
          </Switch>
        </main>
      </div>
    </div>
  );
}

/** The mouse's back button steps back through launcher history, like a desktop app. */
function useMouseBack() {
  if (isServer) return;
  const onMouseUp = (event: MouseEvent) => {
    if (event.button !== 3) return;
    event.preventDefault();
    goBack('/library');
  };
  const preventNativeBack = (event: MouseEvent) => { if (event.button === 3) event.preventDefault(); };
  window.addEventListener('mousedown', preventNativeBack);
  window.addEventListener('auxclick', preventNativeBack);
  window.addEventListener('mouseup', onMouseUp);
  onCleanup(() => {
    window.removeEventListener('mousedown', preventNativeBack);
    window.removeEventListener('auxclick', preventNativeBack);
    window.removeEventListener('mouseup', onMouseUp);
  });
}
