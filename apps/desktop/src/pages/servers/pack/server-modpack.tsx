import { Badge, Button, Dialog, IconButton, Menu, MenuItem, MenuSeparator, Progress, toast } from '@vesta/ui';
import { For, Show, createEffect, createMemo, createSignal, onCleanup, onSettled, untrack } from 'solid-js';
import { transitionTo } from '../../../app/transition';
import { Icon } from '../../../components/icon';
import { projectPath, releaseLabel, sourceById } from '../../../features/browse/browse-model';
import { loadVersions, peekVersions } from '../../../features/browse/browse-projects';
import { IntentMemo, lifecycleControls } from '../../../features/servers/model';
import {
  linkProvider, linkSourceKind, linkSourceLabel, modpackPath, offerToPlayers, updateCheckOutcome, type UnlinkChoice, type UpdateCheck,
} from '../../../features/servers/modpack-area-model';
import type { ServerCommandError } from '../../../features/servers/native';
import { errorMessage } from '../../../features/servers/errors';
import type { PackInstallOutcome, PackInstallSource, ServerModpackVersion } from '../../../features/servers/native-pack';
import { isActivePhase } from '../../../features/servers/pack-install-job';
import { dismissInstallResult, packInstallJob, packJobPhase } from '../../../features/servers/pack-install-store';
import { invalidateServerResources } from '../../../features/servers/resources';
import { CONTENT_RESOURCES } from '../../../features/servers/server-resources';
import { serverCommand } from '../../../features/servers/store';
import { t } from '../../../localization';
import { useLifecycle } from '../lifecycle';
import { ServerErrorNote } from '../parts';
import { useModpackArea } from './area';
import { FirstRun } from './first-run';
import { InstallChanges } from './install-changes';
import { ModpackLinkCard } from './link-card';
import { PackReleaseList } from '../../library/instance/pack-release-list';
import type { LinkedPack, PackRelease } from '../../../features/instances/versions';
import { ServerPackUpdateDialog, isPackUpdate } from './server-pack-update';

/**
 * Settings → Software for a linked server, laid out like an instance's Versions tab: the pack's
 * card, then its releases. Unlinked it offers to link one. Picking a release or "Update to"
 * opens the update dialog over this view.
 */
export function ServerModpack() {
  const area = useModpackArea();
  const phase = () => packJobPhase(area.id());
  // While the update it started installs, the dialog steps aside: the page lock shows progress.
  const reviewing = () => {
    const request = area.install();
    return isPackUpdate(request) && (!isActivePhase(phase()) || phase() === 'preparing') ? request : undefined;
  };
  // A finished update is reported on the page, above the pack, until Done.
  const result = () => (isPackUpdate(area.install()) && phase() === 'succeeded' ? packInstallJob(area.id()).outcome ?? null : null);
  return (
    <div data-vesta="modpack-scroll">
      <Show when={area.link().phase !== 'unlinked'} fallback={<FirstRun section="server" />}>
        <div data-vesta="modpack-server">
          <Show when={result()}>{(outcome) => <UpdateResult outcome={outcome()} />}</Show>
          <LinkCard />
          <PendingPanel />
          <Show when={linkProvider(area.link().source)}><ServerPackReleases /></Show>
        </div>
        <Show when={reviewing()} keyed>
          {(request) => <ServerPackUpdateDialog request={request} />}
        </Show>
      </Show>
    </div>
  );
}

/** What a finished update did: the version it reached, restart if Minecraft runs, and the files. */
function UpdateResult(props: { outcome: PackInstallOutcome }) {
  const area = useModpackArea();
  const label = useVersionLabel();
  const lifecycle = useLifecycle(area.snapshot);
  const running = () => area.snapshot().status?.state === 'running';
  const version = () => { const request = area.install(); return request ? label(request.source) : ''; };
  return (
    <section data-vesta="pack-result" role="status">
      <header data-vesta="pack-result-head">
        <Icon name="icons/controls/check" size={16} />
        {/* A staged update lands on restart; the pending panel below says when. */}
        <h3>{t(props.outcome.state === 'installed' ? 'server-pack.update-complete' : 'server-pack.update-ready', { version: version() })}</h3>
        <Show when={running() && lifecycleControls(area.snapshot()).restart}>
          <Button size="sm" variant="outline" icon={<Icon name="icons/actions/reload" />} disabled={!!lifecycle.busy() || lifecycle.pending('restart')}
            onClick={() => void lifecycle.submit('restart')}>{t('server-pack.install-restart')}</Button>
        </Show>
        <Button size="sm" variant="outline" onClick={() => dismissInstallResult(area.id())}>{t('server-pack.done')}</Button>
      </header>
      <Show when={props.outcome.decisions?.length}><InstallChanges serverId={area.id()} decisions={props.outcome.decisions!} /></Show>
    </section>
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
function LinkCard() {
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
  const packMinecraft = () => area.workspace()!.serverMinecraftVersion;
  /** The Minecraft the server says it runs, when that isn't the one this pack is for. */
  const runningOther = () => {
    const running = area.snapshot().info?.minecraftVersion;
    return running && running !== packMinecraft() ? running : null;
  };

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
  // Players get nothing until an owner offers this pack; once they do, Player modpack is one click away.
  const offer = () => offerToPlayers(area.workspace(), area.gates());
  const [offering, setOffering] = createSignal(false, { name: 'modpack-server:offering' });
  const offerPack = async () => {
    setOffering(true);
    try {
      await area.setClientMode('server-modpack');
      toast.show({ title: t('server-pack.offered'), tone: 'success' });
    } catch (reason) {
      toast.show({ title: t('server-pack.offer-failed'), description: t(errorMessage(reason)), tone: 'danger' });
    } finally { setOffering(false); }
  };

  return (
    <ModpackLinkCard phase={area.link().phase} path={path()} icon={area.linkIcon()} name={name()} source={kind()} sourceName={sourceName()}
      metadata={<>
            <Show when={area.link().installed} fallback={<span>{t('server-pack.link-not-confirmed')}</span>}>
              {(installed) => <span>{t('server-pack.link-installed', { version: label(installed()) })}</span>}
            </Show>
            <span>{t('server-pack.minecraft', { version: packMinecraft() })}</span>
            <Show when={runningOther()}>
              {(running) => (
                <span data-vesta="pack-mismatch" data-tip={t('server-pack.minecraft-mismatch-help', { pack: packMinecraft(), running: running() })}>
                  <Icon name="icons/controls/warning" size={12} />{t('server-pack.minecraft-mismatch', { version: running() })}
                </span>
              )}
            </Show>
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
            <MenuItem icon={<Icon name="icons/content/storage" />} onSelect={() => transitionTo(`/servers/${area.id()}/resources`)}>{t('server-pack.link-open-resources')}</MenuItem>
            <Show when={area.clientMode() === 'none'} fallback={
              <MenuItem icon={<Icon name="icons/content/modpack" />} onSelect={() => transitionTo(modpackPath(area.id(), 'overview'))}>{t('server-pack.open-player-pack')}</MenuItem>
            }>
              <Show when={offer()?.enabled}>
                <MenuItem icon={<Icon name="icons/content/people" />} disabled={offering()} onSelect={() => void offerPack()}>{t('server-pack.offer-action')}</MenuItem>
              </Show>
            </Show>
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
function ServerPackReleases() {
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
      id: version.id, label: releaseLabel(version, versions), channel: releaseChannel(version.release_type), changes: '',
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
  const shown = () => (loadState() === 'ready' || (loadState() === 'loading' && pack()?.releases.length) ? pack() : undefined);
  return (
    <section data-vesta="modpack-panel" data-releases="">
      {/* Why picking is off comes first: the list can be long. */}
      <Show when={blocked()}>
        {(reason) => <div data-vesta="modpack-releases-notes"><p data-vesta="server-callout" data-tone="neutral">{t(reason())}</p></div>}
      </Show>
      <Show when={shown()} fallback={
        <>
          <header data-vesta="modpack-panel-head"><h3>{t('linking.versions-title')}</h3></header>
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
        {(value) => <PackReleaseList pack={value()} minecraft={minecraft()} busy={!!blocked()} onPick={pick} />}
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
