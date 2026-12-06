import { isContentEntry } from '../../../features/servers/content-kind';
import { Badge, Button, SegmentedControl, Switch, Tab, TabList, TabPanel, Tabs, toast } from '@vesta/ui';
import { For, Show, createMemo, createSignal, type Component } from 'solid-js';
import { Dynamic, type JSX } from '@solidjs/web';
import { route } from '../../../app/router';
import { EmptyState } from '../../../components/empty-state';
import { Icon } from '../../../components/icon';
import { sourceById } from '../../../features/browse/browse-model';
import { errorMessage } from '../../../features/servers/errors';
import {
  clientModeOptions, clientSubTabs, linkSourceKind, linkSourceLabel, resolveSubTab,
  type ClientModeNote, type ClientPackMode, type ModpackSubTab,
} from '../../../features/servers/modpack-area-model';
import { modpackPick } from '../../../features/servers/modpack-handoff';
import { formatNumber, t } from '../../../localization';
import type { MessageId } from '../../../localization/messages';
import { ServerErrorNote } from '../parts';
import { useModpackArea } from './area';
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

const modeLabel: Record<ClientPackMode, MessageId> = {
  none: 'server-pack.mode-none',
  'server-modpack': 'server-pack.players-server-short',
  custom: 'server-pack.mode-custom',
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

/** The one row that says and changes what players get. */
function PlayersGet() {
  const area = useModpackArea();
  const [busy, setBusy] = createSignal(false, { name: 'players-get:busy' });
  const config = () => area.workspace()?.clientPack;
  const options = () => clientModeOptions(area.workspace(), area.gates());
  const linkName = () => {
    const source = area.link().source;
    if (!source) return '';
    const kind = linkSourceKind(source);
    return area.linkProject()?.name ?? (kind === 'upload' || kind === 'vesta' ? t(linkSourceLabel[kind]) : sourceById(kind).label);
  };
  const hasCustom = () => (area.workspace()?.publishedRevision ?? '0') !== '0';
  const said = (mode: ClientPackMode): MessageId => mode === 'none'
    ? (hasCustom() ? 'server-pack.mode-change-none-kept' : 'server-pack.mode-change-none')
    : mode === 'custom' ? (hasCustom() ? 'server-pack.mode-change-custom' : 'server-pack.mode-change-custom-new')
      : 'server-pack.mode-change-server';

  /** Applies at once; the toast takes it back. */
  const apply = async (next: { mode: ClientPackMode; requireUpdate: boolean; allowCustom: boolean }, title?: MessageId) => {
    const before = { mode: area.clientMode(), requireUpdate: config()?.requireUpdate ?? false, allowCustom: config()?.allowCustomContent ?? false };
    setBusy(true);
    try {
      await area.setClientMode(next.mode, next.requireUpdate, next.allowCustom);
      toast.show({
        title: t(title ?? said(next.mode), { name: linkName() }), tone: 'neutral',
        actions: [{ label: t('common.undo'), onClick: () => void area.setClientMode(before.mode, before.requireUpdate, before.allowCustom).catch(() => {}) }],
      });
    } catch (reason) {
      toast.show({ title: t('server-pack.players-change-failed'), description: t(errorMessage(reason)), tone: 'danger' });
    } finally { setBusy(false); }
  };
  const current = () => ({ mode: area.clientMode(), requireUpdate: config()?.requireUpdate ?? false, allowCustom: config()?.allowCustomContent ?? false });

  return (
    <div data-vesta="players-get">
      <span data-vesta="players-get-label">{t('server-pack.players-get')}</span>
      <SegmentedControl size="sm" aria-label={t('server-pack.client-title')} value={area.clientMode()} disabled={busy()}
        options={options().map((option) => ({
          value: option.id,
          label: option.id === 'server-modpack' && linkName() ? linkName() : t(modeLabel[option.id]),
          disabled: !option.enabled && area.clientMode() !== option.id,
          tip: option.note ? t(noteCopy[option.note]) : undefined,
        }))}
        onChange={(mode) => void apply({ ...current(), mode: mode as ClientPackMode })} />
      <span data-vesta="players-get-flags">
        <Show when={area.clientMode() === 'server-modpack'}>
          <Switch size="sm" checked={current().requireUpdate} disabled={busy() || !area.gates().forceUpdate}
            data-tip={t('server-pack.mode-require-update-help')} label={t('server-pack.players-require-short')}
            onChange={(on) => void apply({ ...current(), requireUpdate: on }, on ? 'server-pack.players-require-on' : 'server-pack.players-require-off')} />
        </Show>
        <Switch size="sm" checked={current().allowCustom} disabled={busy() || !area.gates().publish} label={t('server-pack.players-own-mods')}
          onChange={(on) => void apply({ ...current(), allowCustom: on }, on ? 'server-pack.players-own-mods-on' : 'server-pack.players-own-mods-off')} />
      </span>
    </div>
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
