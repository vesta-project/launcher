import { isContentEntry } from '../../../features/servers/content-kind';
import { Badge, Button, Dialog, IconButton, Switch, Tab, TabList, TabPanel, Tabs, toast } from '@vesta/ui';
import { For, Show, createEffect, createMemo, createSignal, untrack, type Component } from 'solid-js';
import { Dynamic, type JSX } from '@solidjs/web';
import { route } from '../../../app/router';
import { transitionTo } from '../../../app/transition';
import { EmptyState } from '../../../components/empty-state';
import { Icon } from '../../../components/icon';
import { sourceById } from '../../../features/browse/browse-model';
import { errorMessage } from '../../../features/servers/errors';
import {
  clientModeOptions, clientSubTabs, linkSourceKind, linkSourceLabel, modpackPath, resolveSubTab,
  type ClientModeNote, type ClientPackMode, type ModpackSubTab,
} from '../../../features/servers/modpack-area-model';
import { modpackPick } from '../../../features/servers/modpack-handoff';
import type { ServerSnapshot } from '../../../features/servers/native';
import { serverPath } from '../../../features/servers/shell-model';
import { formatNumber, t } from '../../../localization';
import type { MessageId } from '../../../localization/messages';
import { ServerErrorNote } from '../parts';
import { SettingsPanel } from '../settings-parts';
import { ModpackAreaContext, createModpackArea, useModpackArea } from './area';
import { ClientLinkButton } from './client-link';
import { ModpackContent } from './content';
import { ModpackFiles } from './files';
import { FirstRun } from './first-run';
import { ModpackDraftStatus } from './header';
import { InstallJobBanner } from './install-job';
import { ModpackOverview } from './overview';
import { ProviderPickDialog } from './provider-pick';
import { ModpackVersions } from './versions';
import './modpack.css';

const views: Record<ModpackSubTab, Component> = {
  overview: ModpackOverview,
  content: ModpackContent,
  files: ModpackFiles,
  versions: ModpackVersions,
};

const modeCopy: Record<ClientPackMode, { icon: string; title: MessageId; description: MessageId }> = {
  none: { icon: 'icons/actions/close', title: 'server-pack.mode-none', description: 'server-pack.mode-none-description' },
  'server-modpack': { icon: 'icons/rail/servers', title: 'server-pack.mode-server', description: 'server-pack.mode-server-description' },
  custom: { icon: 'icons/content/modpack', title: 'server-pack.mode-custom', description: 'server-pack.mode-custom-description' },
};
const noteCopy: Record<ClientModeNote, MessageId> = {
  'coming-soon': 'server-pack.mode-coming-soon',
  'needs-link': 'server-pack.mode-needs-link',
  'no-permission': 'server-pack.mode-no-permission',
};

/**
 * Resources → Players: what players get, beside the server's own resources. One row picks it
 * (nothing, the server's modpack, or a custom pack) and applies it straight away with undo; a
 * custom pack's editor opens under it. `switcher` is the Server | Players control.
 */
export function PlayersSide(props: { switcher?: JSX.Element }) {
  const area = useModpackArea();
  // Beside Resources, Players exists only for a custom pack: anything else (an old link, a change
  // to what players get, Undo) goes back to the Server side, where the choice is made.
  createEffect(() => ({ beside: !!props.switcher, here: route().detail === 'pack', loaded: !!area.workspace(), mode: area.clientMode() }),
    ({ beside, here, loaded, mode }) => {
      if (beside && here && loaded && mode !== 'custom') transitionTo(serverPath(untrack(area.id), { mode: 'main', tab: 'resources' }), { replace: true });
    }, { name: 'players-side:custom-only' });
  return (
    <div data-vesta="players-side">
      <InstallJobBanner />
      {/* The same strip as the Server side's toolbar, so switching sides keeps the switch in place. */}
      <div data-vesta="pane-toolbar" data-players-bar="">
        {props.switcher}
        <Show when={area.workspace()}><PlayersGet /></Show>
      </div>
      <Show when={area.workspace()} fallback={
        <div data-vesta="modpack-scroll">
          <ServerErrorNote error={area.error()} onRetry={() => void area.reload()} />
          <Show when={!area.error()}><EmptyState variant="inline" icon="icons/content/modpack" title={t('server-pack.loading')} /></Show>
        </div>
      }>
        <Show when={area.clientMode() === 'custom'} fallback={<PlayersOffer />}>
          <div data-vesta="modpack-section" data-section="client"><ClientPack /></div>
        </Show>
      </Show>
      <Show when={area.workspace() ? modpackPick(area.id()) : undefined} keyed>
        {(pick) => <ProviderPickDialog pick={pick} />}
      </Show>
    </div>
  );
}

/** The toolbar's end: one button that opens the choice. */
function PlayersGet() {
  const [open, setOpen] = createSignal(false, { name: 'players-get:open' });
  return (
    <span data-vesta="players-get">
      <PlayersGetIcon onClick={() => setOpen(true)} />
      <Show when={open()}><PlayersGetDialog onClose={() => setOpen(false)} /></Show>
    </span>
  );
}

const PlayersGetIcon = (props: { onClick: () => void }) => (
  <IconButton size="sm" variant="outline" label={t('server-pack.client-title')} icon={<Icon name="icons/content/sliders" />} onClick={props.onClick} />
);

/**
 * The same choice from the Server side of Resources, where it lives unless players get a custom
 * pack. Choosing Custom pack opens the Players side to build it.
 */
export function PlayersGetFromServer(props: { snapshot: ServerSnapshot }) {
  const [open, setOpen] = createSignal(false, { name: 'players-get-server:open' });
  return (
    <>
      <PlayersGetIcon onClick={() => setOpen(true)} />
      <Show when={open()}>
        {(() => {
          const area = createModpackArea(() => props.snapshot);
          return (
            <ModpackAreaContext value={area}>
              <PlayersGetDialog onClose={() => setOpen(false)}
                onSaved={(mode) => { if (mode === 'custom') transitionTo(modpackPath(untrack(area.id), 'overview')); }} />
            </ModpackAreaContext>
          );
        })()}
      </Show>
    </>
  );
}

/**
 * Software → What players get: the choice beside the server's own software, said plainly, with
 * Change (the same dialog) and, for a custom pack, the way to it.
 */
export function PlayersGetCard() {
  const area = useModpackArea();
  const [open, setOpen] = createSignal(false, { name: 'players-get-card:open' });
  const mode = () => area.clientMode();
  const linkName = () => area.linkProject()?.name ?? '';
  const openPack = () => transitionTo(modpackPath(untrack(area.id), 'overview'));
  return (
    <SettingsPanel title={t('server-pack.client-title')} name="players-get"
      action={<Button size="sm" variant="ghost" onClick={() => setOpen(true)}>{t('server-pack.players-change')}</Button>}>
      <div data-vesta="players-get-body">
      <div data-vesta="players-get-card">
        <span data-vesta="modpack-mode-icon" aria-hidden="true"><Icon name={modeCopy[mode()].icon} size={16} /></span>
        <span data-vesta="modpack-mode-copy">
          <span data-vesta="modpack-mode-title">{mode() === 'server-modpack' && linkName() ? linkName() : t(modeCopy[mode()].title)}</span>
          <span data-vesta="modpack-mode-description">{t(modeCopy[mode()].description)}</span>
        </span>
      </div>
      <Show when={mode() === 'custom'}>
        <Button size="sm" variant="outline" icon={<Icon name="icons/content/modpack" />} onClick={openPack}>{t('server-pack.open-player-pack')}</Button>
      </Show>
      </div>
      <Show when={open()}>
        <PlayersGetDialog onClose={() => setOpen(false)} onSaved={(next) => { if (next === 'custom') openPack(); }} />
      </Show>
    </SettingsPanel>
  );
}

/** Nothing, the server's modpack or a custom pack, and what players may do with it. Saved with undo. */
function PlayersGetDialog(props: { onClose: () => void; onSaved?: (mode: ClientPackMode) => void }) {
  const area = useModpackArea();
  const config = () => area.workspace()?.clientPack;
  const saved = () => ({ mode: area.clientMode(), requireUpdate: config()?.requireUpdate ?? false, allowCustom: config()?.allowCustomContent ?? false });
  const start = saved();
  const [mode, setMode] = createSignal<ClientPackMode>(start.mode, { name: 'players-get:mode' });
  const [requireUpdate, setRequireUpdate] = createSignal(start.requireUpdate, { name: 'players-get:require' });
  const [allowCustom, setAllowCustom] = createSignal(start.allowCustom, { name: 'players-get:own-mods' });
  const [busy, setBusy] = createSignal(false, { name: 'players-get:busy' });
  const options = () => clientModeOptions(area.workspace(), area.gates());
  const linkName = () => {
    const source = area.link().source;
    if (!source) return '';
    const kind = linkSourceKind(source);
    return area.linkProject()?.name ?? (kind === 'upload' || kind === 'vesta' ? t(linkSourceLabel[kind]) : sourceById(kind).label);
  };
  const hasCustom = () => (area.workspace()?.publishedRevision ?? '0') !== '0';
  const dirty = () => mode() !== saved().mode || allowCustom() !== saved().allowCustom
    || (mode() === 'server-modpack' && requireUpdate() !== saved().requireUpdate);
  const said = (next: ClientPackMode): MessageId => next !== saved().mode
    ? next === 'none' ? (hasCustom() ? 'server-pack.mode-change-none-kept' : 'server-pack.mode-change-none')
      : next === 'custom' ? (hasCustom() ? 'server-pack.mode-change-custom' : 'server-pack.mode-change-custom-new')
        : 'server-pack.mode-change-server'
    : 'server-pack.mode-saved';

  const save = async () => {
    const before = saved();
    const next = mode();
    setBusy(true);
    try {
      await area.setClientMode(next, requireUpdate(), allowCustom());
      props.onClose();
      props.onSaved?.(next);
      toast.show({
        title: t(said(next), { name: linkName() }), tone: 'neutral',
        actions: [{ label: t('common.undo'), onClick: () => void area.setClientMode(before.mode, before.requireUpdate, before.allowCustom).catch(() => {}) }],
      });
    } catch (reason) {
      toast.show({ title: t('server-pack.players-change-failed'), description: t(errorMessage(reason)), tone: 'danger' });
    } finally { setBusy(false); }
  };

  return (
    <Dialog closeLabel={t('nav.close')} open size="md" dismissible={!busy()} onOpenChange={(next) => { if (!next && !busy()) props.onClose(); }}
      title={t('server-pack.client-title')}
      footer={<>
        <Button variant="ghost" disabled={busy()} onClick={props.onClose}>{t('common.cancel')}</Button>
        <Button tone="accent" disabled={busy() || !dirty()} onClick={() => void save()}>{t('server-pack.mode-save')}</Button>
      </>}>
      <div data-vesta="players-get-dialog">
        <div data-vesta="modpack-modes" role="radiogroup" aria-label={t('server-pack.client-title')}>
          <For each={options()}>
            {(option) => {
              const copy = modeCopy[option.id];
              const locked = () => !option.enabled && saved().mode !== option.id;
              return (
                <label data-vesta="modpack-mode" data-mode={option.id} data-selected={mode() === option.id ? '' : undefined} data-disabled={locked() ? '' : undefined}>
                  <input type="radio" name={`players-get-${area.id()}`} value={option.id} checked={mode() === option.id}
                    disabled={busy() || locked()} onChange={() => setMode(option.id)} />
                  <span data-vesta="modpack-mode-icon" aria-hidden="true"><Icon name={copy.icon} size={16} /></span>
                  <span data-vesta="modpack-mode-copy">
                    <span data-vesta="modpack-mode-title">{option.id === 'server-modpack' && linkName() ? linkName() : t(copy.title)}</span>
                    <span data-vesta="modpack-mode-description">
                      {option.note ? t(noteCopy[option.note]) : t(copy.description)}
                    </span>
                  </span>
                </label>
              );
            }}
          </For>
        </div>
        <Show when={mode() === 'server-modpack'}>
          <Switch size="sm" checked={requireUpdate()} onChange={setRequireUpdate} disabled={busy() || !area.gates().forceUpdate}
            label={t('server-pack.mode-require-update')} description={t('server-pack.mode-require-update-help')} />
        </Show>
        <Switch size="sm" checked={allowCustom()} onChange={setAllowCustom} disabled={busy() || !area.gates().publish}
          label={t('server-pack.mode-allow-custom')} />
      </div>
    </Dialog>
  );
}

/** Nothing, or the server's modpack: there is no pack to edit here, so say what players get. */
function PlayersOffer() {
  const area = useModpackArea();
  const offered = () => area.clientMode() === 'server-modpack';
  const notLive = () => offered() && clientModeOptions(area.workspace(), area.gates()).find((option) => option.id === 'server-modpack')?.note === 'coming-soon';
  return (
    <div data-vesta="modpack-scroll">
      <Show when={notLive()}>
        <p data-vesta="server-callout" data-tone="warning" role="status">{t('server-pack.mode-server-not-live')}</p>
      </Show>
      <EmptyState variant="inline" icon={offered() ? 'icons/rail/servers' : 'icons/content/people'}
        title={offered() ? t('server-pack.mode-server-linked', { name: area.linkProject()?.name ?? '' }) : t('server-pack.mode-none-description')}
        description={t(offered() ? 'server-pack.players-server-hint' : 'server-pack.players-none-hint')} />
    </div>
  );
}

/**
 * A custom pack, laid out like an instance: one row of sections (Overview, Content, Files,
 * Versions). The server header is the page header; the pack's identity lives in its Overview.
 */
export function ClientPack() {
  const area = useModpackArea();
  // Same tabs keep the same array, so a reloaded workspace does not remount the open pane.
  const tabs = createMemo(() => clientSubTabs(area.clientMode(), area.kind(), area.gates().edit), {
    name: 'modpack:client-tabs',
    equals: (a, b) => a.length === b.length && a.every((tab, index) => tab.id === b[index]!.id && tab.state === b[index]!.state),
  });
  const active = () => resolveSubTab(route().detail === 'pack' ? route().item : undefined, tabs());
  const count = (tab: ModpackSubTab) => {
    const manifest = area.workspace()?.draft.manifest;
    if (!manifest) return undefined;
    if (tab === 'content') return manifest.entries.filter(isContentEntry).length;
    if (tab === 'files') return (manifest.overrideFiles ?? []).filter((file) => !file.trashed && file.sha256 !== null).length;
    return undefined;
  };
  return (
    <Show when={tabs().length && area.kind() !== 'none'} fallback={
      <div data-vesta="modpack-scroll"><div data-vesta="modpack-client"><FirstRun section="client" /></div></div>
    }>
      <Tabs size="sm" value={active()} onChange={(tab) => area.open(tab as ModpackSubTab)} class="modpack-tabs">
        <div data-vesta="modpack-tabbar">
          <TabList aria-label={t('server-pack.client-sections')}>
            <For each={tabs()}>
              {(tab) => (
                <Tab value={tab.id} icon={<Icon name={tab.icon} />} badge={
                  tab.state === 'locked' ? <Icon name="icons/security/lock" size={12} label={t('server-pack.customize-first')} />
                    : tab.state === 'read-only' ? <Badge size="sm" variant="soft">{t('server-pack.read-only')}</Badge>
                      : count(tab.id) !== undefined ? <span data-vesta="instance-tab-count">{formatNumber(count(tab.id)!)}</span> : undefined
                }>
                  {t(tab.label)}
                </Tab>
              )}
            </For>
          </TabList>
          <ModpackDraftStatus />
          <ClientLinkButton />
        </div>
        <For each={tabs()}>
          {(tab) => (
            <Show when={active() === tab.id}>
              <TabPanel forceMount value={tab.id} class="modpack-pane">
                <Show when={tab.state !== 'locked'} fallback={<CustomizeFirst />}>
                  <Dynamic component={views[tab.id]} />
                </Show>
              </TabPanel>
            </Show>
          )}
        </For>
      </Tabs>
    </Show>
  );
}

function CustomizeFirst() {
  const area = useModpackArea();
  return (
    <div data-vesta="modpack-scroll">
      <EmptyState variant="inline" icon="icons/security/lock" title={t('server-pack.files-locked-title')} description={t('server-pack.files-locked-description')}>
        <Button size="sm" variant="outline" icon={<Icon name="icons/actions/edit" />} onClick={() => area.open('overview')}>{t('server-pack.customize')}</Button>
      </EmptyState>
    </div>
  );
}
