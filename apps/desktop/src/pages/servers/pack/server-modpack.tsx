import { ResourceImage } from '../../../components/resource-image';
import { contentPathKind, isContentEntry } from '../../../features/servers/content-kind';
import { Badge, Button, Dialog, IconButton, Menu, MenuItem, MenuSeparator, Progress, toast } from '@vesta/ui';
import { For, Show, createEffect, createMemo, createSignal, onCleanup, onSettled, untrack } from 'solid-js';
import { transitionTo } from '../../../app/transition';
import { Icon } from '../../../components/icon';
import { projectPath, sourceById } from '../../../features/browse/browse-model';
import { loadProjects, loadVersions, peekProject, peekVersions, prefetchProject } from '../../../features/browse/browse-projects';
import { navigate } from '../../../app/router';
import { gate } from '../../../features/servers/capabilities';
import { baseName, contentName, isModpackOwned, providerLookups } from '../../../features/servers/content-model';
import { IntentMemo, lifecycleControls } from '../../../features/servers/model';
import {
  linkProvider, linkSourceKind, linkSourceLabel, updateCheckOutcome, type UnlinkChoice, type UpdateCheck,
} from '../../../features/servers/modpack-area-model';
import type { ServerCommandError } from '../../../features/servers/native';
import type { ServerContentEntry } from '../../../features/servers/native-content';
import type { PackInstallSource, ServerModpackVersion } from '../../../features/servers/native-pack';
import { invalidateServerResources, useServerResource } from '../../../features/servers/resources';
import { CONTENT_RESOURCES, contentResource } from '../../../features/servers/server-resources';
import { serverCommand } from '../../../features/servers/store';
import { formatNumber, t } from '../../../localization';
import { useLifecycle } from '../lifecycle';
import { ServerErrorNote } from '../parts';
import { useModpackArea } from './area';
import { FirstRun } from './first-run';
import { ModpackLinkCard } from './link-card';
import { PackReleaseList } from '../../library/instance/pack-release-list';
import type { LinkedPack, PackRelease } from '../../../features/instances/versions';
import { ServerPackUpdateDialog, isPackUpdate } from './server-pack-update';

/**
 * Server → Modpack → Server modpack: the server installation's own, optional link. Unlinked it
 * says so calmly and offers to link one; linked it reads like an instance linked to a modpack.
 */
export function ServerModpack() {
  const area = useModpackArea();
  // "Change version" shows the pack's releases under the card, like an instance's Versions.
  const [choosing, setChoosing] = createSignal(false, { name: 'modpack-server:choosing' });
  return (
    <div data-vesta="modpack-scroll">
      <Show when={area.link().phase !== 'unlinked'} fallback={<FirstRun section="server" />}>
        <div data-vesta="modpack-server">
          <LinkCard onChangeVersion={() => setChoosing(true)} />
          <PendingPanel />
          <Show when={!choosing()} fallback={<ServerPackReleases onClose={() => setChoosing(false)} />}>
            <div data-vesta="modpack-overview">
              <div data-vesta="modpack-overview-main">
                <OwnedPanel />
              </div>
              <aside data-vesta="modpack-overview-side">
                <OfferingPanel />
              </aside>
            </div>
          </Show>
        </div>
        {/* An update (from the card, a release or Browse) is reviewed over this view. */}
        <Show when={isPackUpdate(area.install()) ? area.install() : undefined} keyed>
          {(request) => <ServerPackUpdateDialog request={request} />}
        </Show>
      </Show>
    </div>
  );
}

/** A version label: the provider's version number when known, else what the agent recorded. */
function useVersionLabel() {
  const area = useModpackArea();
  createEffect(() => { const provider = linkProvider(area.link().source); return provider ? `${provider.provider}:${provider.projectId}` : null; }, (key) => {
    const provider = key ? linkProvider(untrack(area.link).source) : null;
    if (provider) void loadVersions(provider.provider, provider.projectId).catch(() => {});
  }, { name: 'modpack-server:versions' });
  return (version: ServerModpackVersion | PackInstallSource | null) => {
    if (!version) return '';
    const source = 'source' in version && typeof version.source === 'object' ? version.source : version as PackInstallSource;
    const recorded = 'displayVersion' in version ? version.displayVersion : '';
    const provider = linkProvider(source);
    if (!provider) return recorded;
    return peekVersions(provider.provider, provider.projectId)?.find((entry) => entry.id === provider.versionId)?.version_number ?? (recorded || provider.versionId);
  };
}

/** The link as one card: identity, source, installed version, update state and actions. */
function LinkCard(props: { onChangeVersion: () => void }) {
  const area = useModpackArea();
  const label = useVersionLabel();
  const [check, setCheck] = createSignal<UpdateCheck>({ step: 'idle' }, { name: 'modpack-server:update' });
  const [unlinking, setUnlinking] = createSignal(false, { name: 'modpack-server:unlinking' });
  let checkRevision = 0;
  onCleanup(() => { checkRevision++; });
  const source = () => area.link().source!;
  const kind = () => linkSourceKind(source());
  const provider = () => linkProvider(source());
  const name = () => area.linkProject()?.name ?? (kind() === 'upload' || kind() === 'vesta' ? t(linkSourceLabel[kind() as 'upload' | 'vesta']) : provider()!.projectId);
  const sourceName = () => (kind() === 'modrinth' || kind() === 'curseforge' ? sourceById(kind() as 'modrinth' | 'curseforge').label : t(linkSourceLabel[kind() as 'upload' | 'vesta']));
  const path = () => { const value = provider(); return value ? projectPath(value.provider, value.projectId) : undefined; };
  const canManage = () => area.gates().installOnServer;

  const runCheck = async () => {
    const revision = ++checkRevision;
    if (!untrack(area.link).canChange) { setCheck({ step: 'pending' }); return; }
    const serverId = area.id();
    const current = () => revision === checkRevision && serverId === area.id();
    setCheck({ step: 'checking' });
    try {
      const update = await serverCommand((api) => api.serverModpackUpdate(serverId));
      if (current()) setCheck(updateCheckOutcome(update));
    } catch (reason) {
      if (current()) setCheck({ step: 'failed', error: reason as ServerCommandError });
    }
  };
  // Provider links are checked once on open, like a linked instance; files have nothing to find.
  onSettled(() => { if (provider() && canManage()) void runCheck(); });
  // A staged review or restart changes what "newer" means: check again when the phase changes.
  let seenPhase: string | undefined;
  createEffect(() => area.link().phase, (phase) => {
    const changed = seenPhase !== undefined && phase !== seenPhase;
    seenPhase = phase;
    if (changed && untrack(provider) && untrack(canManage)) void runCheck();
  }, { name: 'modpack-server:recheck' });

  const reviewUpdate = (next: PackInstallSource) => area.startInstall({ source: next, name: name(), mode: 'update' });
  const changeVersion = () => { if (provider()) props.onChangeVersion(); };

  return (
    <ModpackLinkCard phase={area.link().phase} path={path()} icon={area.linkIcon()} name={name()} source={kind()} sourceName={sourceName()}
      metadata={<>
            <Show when={area.link().installed} fallback={<span>{t('server-pack.link-not-confirmed')}</span>}>
              {(installed) => <span>{t('server-pack.link-installed', { version: label(installed()) })}</span>}
            </Show>
            <span>{t('server-pack.minecraft', { version: area.workspace()!.serverMinecraftVersion })}</span>
      </>}
      actions={<>
        <Show when={area.link().phase === 'installed'} fallback={
          <Badge size="sm" tone="warning" icon={<Icon name="icons/actions/reload" size={11} />}>{t('server-pack.link-pending-badge', { version: label(area.link().pending) })}</Badge>
        }>
          <Show when={check().step === 'available' ? (check() as Extract<UpdateCheck, { step: 'available' }>).source : undefined} keyed fallback={
            <Show when={check().step === 'checking'} fallback={
              <Show when={check().step === 'current'}>
                <span data-vesta="pack-current"><Icon name="icons/controls/check" size={12} />{t('server-pack.link-current')}</span>
              </Show>
            }>
              <span data-vesta="modpack-link-checking"><Progress size="sm" label={t('server-pack.link-checking')} /></span>
            </Show>
          }>
            {(next) => (
              <Button size="sm" tone="accent" icon={<Icon name="icons/actions/download" size={14} />} disabled={!canManage()} data-tip={!canManage() ? t(area.installBlocker() ?? 'server-pack.stop-to-install') : undefined} onClick={() => reviewUpdate(next)}>
                {t('server-pack.link-update-to', { version: label(next) })}
              </Button>
            )}
          </Show>
        </Show>
        <Show when={area.gates().edit}>
          <Menu placement="bottom-end" trigger={(menuProps) => (
            <IconButton {...menuProps} size="sm" variant="ghost" label={t('server-pack.link-actions')} icon={<Icon name="icons/controls/ellipsis-horizontal" size={16} />} />
          )}>
            <MenuItem icon={<Icon name="icons/actions/refresh" />} disabled={!provider() || !area.link().canChange || check().step === 'checking'} onSelect={() => void runCheck()}>
              {t('server-pack.link-check')}
            </MenuItem>
            <Show when={provider()}>
              <MenuItem icon={<Icon name="icons/actions/swap" />} disabled={!area.link().canChange} onSelect={changeVersion}>{t('server-pack.change-version')}</MenuItem>
            </Show>
            <MenuItem icon={<Icon name="icons/content/storage" />} onSelect={() => transitionTo(`/servers/${area.id()}/resources`)}>{t('server-pack.link-open-resources')}</MenuItem>
            <MenuSeparator />
            <MenuItem tone="danger" icon={<Icon name="icons/actions/close" />} disabled={!area.link().canChange} onSelect={() => setUnlinking(true)}>
              {t('server-pack.unlink')}
            </MenuItem>
          </Menu>
        </Show>
      </>}>
      <Show when={check().step === 'failed' ? (check() as Extract<UpdateCheck, { step: 'failed' }>).error : undefined}>
        {(failure) => <div data-vesta="modpack-link-error"><ServerErrorNote error={failure()} onRetry={() => void runCheck()} variant="inline" /></div>}
      </Show>
      <Show when={unlinking()}><UnlinkDialog name={name()} onClose={() => setUnlinking(false)} /></Show>
    </ModpackLinkCard>
  );
}

const packLoaders = ['fabric', 'forge', 'neoforge', 'quilt'];
const releaseChannel = (value: string): PackRelease['channel'] => (value === 'beta' || value === 'alpha' ? value : 'release');

/**
 * The linked provider pack's releases in a panel under the card, drawn like an instance's
 * Versions list. Picking one opens the update dialog for that version; the list stays behind it.
 */
function ServerPackReleases(props: { onClose: () => void }) {
  const area = useModpackArea();
  const provider = () => linkProvider(area.link().source);
  const [loadState, setLoadState] = createSignal<'loading' | 'failed' | 'ready'>('loading', { name: 'modpack-server:release-load' });
  let loadRun = 0;
  const load = () => {
    const value = untrack(provider);
    if (!value) return;
    const run = ++loadRun;
    setLoadState('loading');
    loadVersions(value.provider, value.projectId).then(
      () => { if (run === loadRun) setLoadState('ready'); },
      () => { if (run === loadRun) setLoadState('failed'); },
    );
  };
  createEffect(() => { const value = provider(); return value ? `${value.provider}:${value.projectId}` : null; }, (key) => {
    if (key) load();
  }, { name: 'modpack-server:release-versions' });
  const minecraft = () => area.workspace()?.serverMinecraftVersion ?? '';
  const name = () => area.linkProject()?.name ?? provider()?.projectId ?? '';
  const pack = createMemo((): LinkedPack | undefined => {
    const value = provider();
    if (!value) return undefined;
    const installed = linkProvider(area.link().installed?.source ?? null)?.versionId ?? value.versionId;
    const versions = [...(peekVersions(value.provider, value.projectId) ?? [])]
      .sort((a, b) => String(b.published_at ?? '').localeCompare(String(a.published_at ?? '')));
    const releases: PackRelease[] = versions.map((version) => ({
      id: version.id, label: version.version_number, channel: releaseChannel(version.release_type), changes: '',
      minecraft: version.game_versions.includes(minecraft()) ? minecraft() : version.game_versions[0] ?? '',
      minecraftVersions: version.game_versions,
      loader: version.loaders.find((loader) => packLoaders.includes(loader)) ?? '', loaderVersion: '',
      publishedAt: typeof version.published_at === 'string' ? version.published_at.slice(0, 10) : undefined,
    }));
    return {
      name: name(), icon: area.linkIcon() ?? '', source: value.provider === 'curseforge' ? 'CurseForge' : 'Modrinth', projectId: value.projectId,
      installed, installedLabel: releases.find((release) => release.id === installed)?.label, releases,
    };
  }, { name: 'modpack-server:releases' });
  const blocked = () => (!area.gates().installOnServer ? area.installBlocker() ?? 'server-pack.stop-to-install' : !area.link().canChange ? 'server-pack.link-wait-restart' as const : null);
  const pick = (release: PackRelease) => {
    const value = untrack(provider);
    if (!value || untrack(blocked)) return;
    area.startInstall({ source: { source: 'provider', provider: value.provider, projectId: value.projectId, versionId: release.id }, name: untrack(name), mode: 'update' });
  };
  const close = () => (
    <IconButton size="sm" variant="ghost" label={t('nav.close')} icon={<Icon name="icons/actions/close" size={14} />} onClick={() => props.onClose()} />
  );
  const shown = () => (loadState() === 'ready' || (loadState() === 'loading' && pack()?.releases.length) ? pack() : undefined);
  return (
    <section data-vesta="modpack-panel" data-releases="">
      {/* Why picking is off comes first: the list can be long. */}
      <Show when={blocked()}>
        {(reason) => <div data-vesta="modpack-releases-notes"><p data-vesta="server-callout" data-tone="neutral">{t(reason())}</p></div>}
      </Show>
      <Show when={shown()} fallback={
        <>
          <header data-vesta="modpack-panel-head"><h3>{t('linking.versions-title')}</h3>{close()}</header>
          <div data-vesta="modpack-releases-notes">
            <Show when={loadState() === 'failed'} fallback={<p data-vesta="server-muted">{t('server-pack.releases-loading')}</p>}>
              <div data-vesta="server-callout" data-tone="danger">
                <span>{t('server-pack.releases-failed')}</span>
                <Button size="sm" variant="ghost" onClick={load}>{t('common.retry')}</Button>
              </div>
            </Show>
          </div>
        </>
      }>
        {(value) => <PackReleaseList pack={value()} minecraft={minecraft()} busy={!!blocked()} onPick={pick} actions={close()} />}
      </Show>
    </section>
  );
}

/** A reviewed link or update waits for a restart; nothing new can be staged until then. */
function PendingPanel() {
  const area = useModpackArea();
  const lifecycle = useLifecycle(area.snapshot);
  const label = useVersionLabel();
  const running = () => area.snapshot().status?.state === 'running';
  return (
    <Show when={area.link().pending}>
      {(pending) => (
        <div data-vesta="server-callout" data-tone="warning" role="status" data-vesta-pending="server-modpack">
          <span data-vesta="modpack-pending-copy">
            <strong>{t(area.link().phase === 'installing' ? 'server-pack.link-pending-install' : 'server-pack.link-pending-update', { version: label(pending()) })}</strong>
            <span>{t('server-pack.link-pending-help', { count: area.link().pendingIds.length })}</span>
          </span>
          <span data-vesta="modpack-inline-actions">
            <Button size="sm" variant="ghost" onClick={() => transitionTo(`/servers/${area.id()}/resources`)}>{t('server-pack.link-open-resources')}</Button>
            <Show when={running() && lifecycleControls(area.snapshot()).restart}>
              <Button size="sm" variant="outline" icon={<Icon name="icons/actions/reload" />} disabled={!!lifecycle.busy() || lifecycle.pending('restart')}
                onClick={() => void lifecycle.submit('restart')}>{t('server-pack.install-restart')}</Button>
            </Show>
          </span>
        </div>
      )}
    </Show>
  );
}

/** Tiles shown before "+N more"; two columns of four rows. */
const OWNED_TILES = 8;

/**
 * The resources the link installed, as a two-column grid of icon and name; the rest is one
 * "+N more" tile. Resources lists them all under the modpack's group. Each tile opens what
 * its Resources row opens: the project page when the provider is known, else Resources.
 */
function OwnedPanel() {
  const area = useModpackArea();
  const content = useServerResource(() => area.id(), contentResource, { enabled: () => gate(area.snapshot().capabilities, 'files.list') === 'allowed' });
  const items = createMemo(() => ownedResources(area.link().owned, content.value()?.items), { name: 'modpack-server:owned' });
  createEffect(items, (value) => {
    for (const [provider, ids] of providerLookups(value.flatMap((item) => (item.entry ? [item.entry] : [])))) void loadProjects(provider, ids).catch(() => {});
  }, { name: 'modpack-server:owned-projects' });
  const overflow = () => items().length > OWNED_TILES;
  const shown = () => (overflow() ? items().slice(0, OWNED_TILES - 1) : items());
  const openResources = () => transitionTo(`/servers/${area.id()}/resources`);
  return (
    <Show when={items().length}>
      <section data-vesta="modpack-panel">
        <header data-vesta="modpack-panel-head">
          <h3>{t('server-pack.owned-title')}<span data-vesta="modpack-panel-count">{formatNumber(items().length)}</span></h3>
          <Button size="sm" variant="ghost" iconEnd={<Icon name="icons/navigation/arrow-forward" />} onClick={openResources}>
            {t('server-pack.link-open-resources')}
          </Button>
        </header>
        <ul data-vesta="modpack-owned">
          <For each={shown()} keyed={(item) => item.path}>
            {(item) => {
              const project = () => (item().entry?.provider ? peekProject(item().entry!.provider!.provider, item().entry!.provider!.projectId) : undefined);
              const name = () => (item().entry ? contentName(item().entry!, project()) : baseName(item().path.split('/').at(-1)!));
              const link = () => { const provider = item().entry?.provider; return provider ? projectPath(provider.provider, provider.projectId) : undefined; };
              const prefetch = () => { const provider = item().entry?.provider; if (provider) prefetchProject(provider.provider, provider.projectId); };
              const art = () => (
                <Show when={project()?.icon_url} fallback={
                  <span data-vesta="modpack-owned-placeholder" aria-hidden="true"><Icon name={ownedKindIcon[item().kind]} size={14} /></span>
                }>
                  {(src) => <ResourceImage src={src()} alt="" loading="lazy" decoding="async" width={24} height={24} draggable="false" />}
                </Show>
              );
              return (
                <li data-tip={item().path}>
                  <Show when={link()} fallback={
                    <button type="button" data-vesta="modpack-owned-item" onClick={openResources}>{art()}<span data-vesta="modpack-owned-name">{name()}</span></button>
                  }>
                    {(path) => (
                      <a data-vesta="modpack-owned-item" href={`#${path()}`} onPointerEnter={prefetch} onFocusIn={prefetch}
                        onClick={(event) => {
                          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                          event.preventDefault();
                          navigate(path());
                        }}>
                        {art()}
                        <span data-vesta="modpack-owned-name">{name()}</span>
                      </a>
                    )}
                  </Show>
                </li>
              );
            }}
          </For>
          <Show when={overflow()}>
            <li>
              <button type="button" data-vesta="modpack-owned-item" data-more="" onClick={openResources}>
                <span data-vesta="modpack-owned-placeholder" aria-hidden="true"><Icon name="icons/content/layers" size={14} /></span>
                <span data-vesta="modpack-owned-name">{t('server-pack.owned-more', { count: items().length - shown().length })}</span>
              </button>
            </li>
          </Show>
        </ul>
      </section>
    </Show>
  );
}

const ownedKindIcon: Record<ServerContentEntry['kind'], string> = {
  mod: 'icons/content/cube',
  plugin: 'icons/content/plugin',
  datapack: 'icons/content/datapack',
  resource_pack: 'icons/content/resource-pack',
  shader: 'icons/content/shader',
};

interface OwnedResource { path: string; kind: ServerContentEntry['kind']; entry?: ServerContentEntry }

/**
 * The link's files that are resources: the inventory's own rows when it is readable, else the
 * archives by path (config and other override files are not resources).
 */
function ownedResources(owned: readonly string[], inventory: readonly ServerContentEntry[] | undefined): OwnedResource[] {
  if (inventory) {
    const paths = new Set(owned);
    return inventory.filter((entry) => isContentEntry(entry) && isModpackOwned(entry, paths)).map((entry) => ({ path: entry.path, kind: entry.kind, entry }));
  }
  return owned.flatMap((path): OwnedResource[] => {
    const kind = contentPathKind(path);
    return kind ? [{ path, kind }] : [];
  });
}

/** The client pack is separate: say what players get and where to change it. */
function OfferingPanel() {
  const area = useModpackArea();
  const copy = () => (area.clientMode() === 'server-modpack' ? 'server-pack.offering-server' : area.clientMode() === 'custom' ? 'server-pack.offering-custom' : 'server-pack.offering-none');
  return (
    <section data-vesta="modpack-panel">
      <header data-vesta="modpack-panel-head"><h3>{t('server-pack.client-title')}</h3></header>
      <div data-vesta="modpack-panel-body">
        <p data-vesta="server-muted">{t(copy())}</p>
        <Button size="sm" variant="outline" icon={<Icon name="icons/content/modpack" />} onClick={() => area.open('overview')}>{t('server-pack.offering-open')}</Button>
      </div>
    </section>
  );
}

/** Unlink: keep the pack's files as ordinary content, or stage deletion of the files it owns. */
function UnlinkDialog(props: { name: string; onClose: () => void }) {
  const area = useModpackArea();
  const [choice, setChoice] = createSignal<UnlinkChoice>('keep', { name: 'modpack-unlink:choice' });
  const [busy, setBusy] = createSignal(false, { name: 'modpack-unlink:busy' });
  const [error, setError] = createSignal<ServerCommandError | null>(null, { name: 'modpack-unlink:error' });
  const intents = new IntentMemo();
  const owned = () => area.link().owned.length;
  const unlink = async () => {
    setBusy(true); setError(null);
    const remove = choice() === 'remove';
    try {
      const outcome = await serverCommand((api) => api.serverModpackUnlink(area.id(), remove, intents.idFor(['unlink', remove])));
      intents.settle();
      invalidateServerResources(area.id(), CONTENT_RESOURCES);
      toast.show({
        title: t('server-pack.unlinked', { name: props.name }),
        description: remove ? t('server-pack.unlinked-removing', { count: outcome.pendingIds.length }) : undefined,
        tone: 'success',
      });
      props.onClose();
      await area.reload();
    } catch (reason) {
      intents.settle(reason as ServerCommandError);
      setError(reason as ServerCommandError);
    } finally { setBusy(false); }
  };
  const options = [
    { id: 'keep' as const, title: 'server-pack.unlink-keep' as const, description: 'server-pack.unlink-keep-help' as const },
    { id: 'remove' as const, title: 'server-pack.unlink-remove' as const, description: 'server-pack.unlink-remove-help' as const },
  ];
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy()) props.onClose(); }} closeLabel={t('nav.close')} size="sm"
      title={t('server-pack.unlink-title', { name: props.name })} description={t('server-pack.unlink-description')}
      footer={<>
        <Button variant="ghost" disabled={busy()} onClick={props.onClose}>{t('common.cancel')}</Button>
        <Button tone="danger" disabled={busy() || !area.gates().installOnServer} data-tip={!area.gates().installOnServer ? t(area.installBlocker() ?? 'server-pack.stop-to-install') : undefined} onClick={() => void unlink()}>{t('server-pack.unlink')}</Button>
      </>}>
      <div data-vesta="modpack-modes" role="radiogroup" aria-label={t('server-pack.unlink-title', { name: props.name })}>
        <For each={options}>
          {(option) => (
            <label data-vesta="modpack-mode" data-selected={choice() === option.id ? '' : undefined}>
              <input type="radio" name="modpack-unlink" value={option.id} checked={choice() === option.id} disabled={busy()} onChange={() => setChoice(option.id)} />
              <span data-vesta="modpack-mode-copy">
                <span data-vesta="modpack-mode-title">{t(option.title)}</span>
                <span data-vesta="modpack-mode-description">{t(option.description, { count: owned() })}</span>
              </span>
            </label>
          )}
        </For>
      </div>
      <Show when={area.clientMode() === 'server-modpack'}>
        <p data-vesta="server-callout" data-tone="warning">{t('server-pack.unlink-offering')}</p>
      </Show>
      <ServerErrorNote error={error()} />
    </Dialog>
  );
}
