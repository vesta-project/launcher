import { ResourceImage } from '../../../components/resource-image';
import { Button, Checkbox, IconButton, Menu, MenuItem, MenuSeparator, SegmentedControl, Switch, TextField, toast } from '@vesta/ui';
import { SelectionBar } from '../../../components/selection-bar';
import { selectVisible } from '../../../features/instances/interaction-utils';
import { Show, createEffect, createMemo, createSignal, onCleanup, untrack } from 'solid-js';
import { navigate } from '../../../app/router';
import { EmptyState } from '../../../components/empty-state';
import { Icon } from '../../../components/icon';
import { contentProject, warmContentMetadata } from '../../../features/servers/content-metadata';
import { displayIdentity, recoverBundledIdentities } from '../../../features/servers/content-recovery';
import { createSearchQuery } from '../../../components/search-query';
import { VirtualList } from '../../../components/virtual-list';
import { browseForServer } from '../../../features/browse/browse-store';
import { projectPath, type ResourceVersion } from '../../../features/browse/browse-model';
import { loadProject, loadVersionDetails, loadVersionLists, loadVersions, openProjectAs, peekProject, peekVersions, prefetchProject } from '../../../features/browse/browse-projects';
import { gate } from '../../../features/servers/capabilities';
import { stableConnectionId } from '../../../features/servers/connection-id';
import {
  contentErrorMessage, contentGates, contentKinds, contentModels, contentUpdate, groupContentRows, reuseContentModels, searchContentRows, datapackId, groupLabel, isModpackOwned, kindLabel, mutationRequest,
  pendingSummary, primaryKind, rowActions, softwareNote, updateRequest,
  type ContentFilter, type ContentListRow, type ContentRowModel,
} from '../../../features/servers/content-model';
import { lifecycleControls, newIntentId } from '../../../features/servers/model';
import { canOpenSoftware } from '../../../features/servers/shell-model';
import { linkProvider, serverModpackPath, updateCheckOutcome } from '../../../features/servers/modpack-area-model';
import type { PackInstallSource } from '../../../features/servers/native-pack';
import { isActivePhase } from '../../../features/servers/pack-install-job';
import { openInstallReview, packInstallJob, packJobPhase, type InstallRequestSource } from '../../../features/servers/pack-install-store';
import { formatSize } from '../../../features/instances/details';
import { ModpackAreaContext, createModpackArea } from '../pack/area';
import { ModpackTab } from '../pack/modpack-tab';
import { transitionTo } from '../../../app/transition';
import { clientPackMode, modpackPath } from '../../../features/servers/modpack-area-model';
import { PlayersGetFromServer } from '../pack/players-side';
import { anyVisible } from '../../../features/servers/capabilities';
import { serverPath } from '../../../features/servers/shell-model';
import { ServerPackUpdateDialog, isPackUpdate } from '../pack/server-pack-update';
import type { ContentChange, ServerContentEntry, ServerContentInventory } from '../../../features/servers/native-content';
import type { ServerCommandError, ServerSnapshot } from '../../../features/servers/native';
import { invalidateServerResources, readServerResource, useServerResource } from '../../../features/servers/resources';
import { CONTENT_RESOURCES, contentResource, packWorkspaceResource, serverModpackLinkResource, worldResource } from '../../../features/servers/server-resources';
import { putOperations, serverCommand } from '../../../features/servers/store';
import { t } from '../../../localization';
import { useLifecycle } from '../lifecycle';
import { ServerErrorNote } from '../parts';
import { serverItem, type TransferItem, type TransferMode } from '../../../features/instances/resource-transfer';
import { removeServerItems } from '../../../features/instances/transfer-native';
import { TransferDialog } from '../../library/instance/transfer-dialog';
import '../../library/instance/resources-tab.css';
import './resources-tab.css';

const kindIcon: Record<ServerContentEntry['kind'], string> = {
  mod: 'icons/content/cube',
  plugin: 'icons/content/plugin',
  datapack: 'icons/content/datapack',
  resource_pack: 'icons/content/resource-pack',
  shader: 'icons/content/shader',
};

/**
 * Server | Players at the start of the Resources toolbar: the server's own resources, or what
 * players get (Player modpack). Only for pack editors, and only while players get a custom pack;
 * otherwise the choice is the sliders button on the Server side.
 */
function ResourceSides(props: { snapshot: ServerSnapshot; side: 'server' | 'players' }) {
  const id = () => props.snapshot.connection.id;
  return (
    <SegmentedControl size="sm" aria-label={t('server-content.sides')} value={props.side}
      options={[{ value: 'server', label: t('server-content.side-server') }, { value: 'players', label: t('server-content.side-players') }]}
      onChange={(side) => transitionTo(side === 'players' ? modpackPath(id(), 'overview') : serverPath(id(), { mode: 'main', tab: 'resources' }))} />
  );
}
const hasSides = (snapshot: ServerSnapshot) => gate(snapshot.capabilities, 'pack.edit') === 'allowed' && anyVisible(snapshot.capabilities, ['files.list']);

/** Resources → Players, or the Modpack tab for players and editors without Resources. */
export function PlayerPackTab(props: { snapshot: ServerSnapshot }) {
  return <ModpackTab snapshot={props.snapshot} switcher={hasSides(props.snapshot) ? <ResourceSides snapshot={props.snapshot} side="players" /> : undefined} />;
}

/**
 * Server → Resources: what is actually on the server (mods, plugins, datapacks), with the
 * changes it has staged for the next restart. Independent of the client modpack draft.
 */
/**
 * Jars already tried this session, per server. Kept outside the tab so switching away and back
 * (Server | Players, other tabs) does not ask the server to identify them again.
 */
const attemptedIdentification = new Map<string, Set<string>>();

export function ServerResourcesTab(props: { snapshot: ServerSnapshot }) {
  const id = stableConnectionId(() => props.snapshot);
  const summaryContent = useServerResource(id, contentResource, { args: () => true });
  const content = useServerResource(id, contentResource, { enabled: () => !!summaryContent.value() || !!summaryContent.error() });
  const editsPack = () => gate(props.snapshot.capabilities, 'pack.edit') === 'allowed';
  const hasPackSummary = () => !!props.snapshot.card || props.snapshot.pack?.mode != null;
  const link = useServerResource(id, serverModpackLinkResource, { enabled: () => editsPack() && hasPackSummary() });
  // Older Hosts only report the pack mode in the workspace.
  const legacyPack = useServerResource(id, packWorkspaceResource, { enabled: () => editsPack() && !hasPackSummary() });
  const serverModpack = () => hasPackSummary() ? link.value() : legacyPack.value()?.serverModpack;
  const playersCustom = () => (props.snapshot.pack?.mode ?? clientPackMode(legacyPack.value())) === 'custom';
  const canChangeSoftware = () => canOpenSoftware(props.snapshot);
  const owned = createMemo(() => new Set(Object.keys(serverModpack()?.files ?? {})), { name: 'server-content:owned' });
  const modpackSource = () => serverModpack()?.source ?? null;
  createEffect(() => { const value = linkProvider(modpackSource()); return value ? `${value.provider}:${value.projectId}` : null; }, (key) => {
    const value = key ? linkProvider(untrack(modpackSource)) : null;
    if (value) {
      void loadProject(value.provider, value.projectId).catch(() => {});
      void loadVersions(value.provider, value.projectId).catch(() => {});
    }
  }, { name: 'server-content:modpack-project' });
  // Like an instance's Resources, a linked pack with a newer version offers it on its row.
  const [packUpdate, setPackUpdate] = createSignal<PackInstallSource | null>(null, { name: 'server-content:pack-update' });
  createEffect(() => (canOpenSoftware(props.snapshot) && linkProvider(modpackSource()) ? `${id()}|${JSON.stringify(modpackSource())}` : null), (key) => {
    setPackUpdate(null);
    if (!key) return;
    let stale = false;
    const serverId = untrack(id);
    void serverCommand((api) => api.serverModpackUpdate(serverId)).then((update) => {
      const outcome = updateCheckOutcome(update);
      if (!stale) setPackUpdate(outcome.step === 'available' ? outcome.source : null);
    }, () => {});
    return () => { stale = true; };
  }, { name: 'server-content:pack-update-check' });
  const packVersionLabel = (source: PackInstallSource) => {
    const value = linkProvider(source);
    return value ? peekVersions(value.provider, value.projectId)?.find((version) => version.id === value.versionId)?.version_number ?? value.versionId : '';
  };
  // The update is reviewed in place, in the same dialog as on Software; while it installs, the
  // page lock takes over and the result is kept on Software.
  const reviewingPack = () => {
    const request = packInstallJob(id()).request, phase = packJobPhase(id());
    return isPackUpdate(request) && phase !== 'succeeded' && (!isActivePhase(phase) || phase === 'preparing') ? request! : undefined;
  };
  const modpackName = () => {
    const value = linkProvider(modpackSource());
    return (value ? peekProject(value.provider, value.projectId)?.name : undefined)
      || t('browse.kind-modpack');
  };
  const lifecycle = useLifecycle(() => props.snapshot);
  const [filter, setFilter] = createSignal<ContentFilter>('all', { name: 'server-content:filter' });
  const search = createSearchQuery('server-content:query');
  const query = search.applied;
  const setQuery = search.set;
  const [menuKey, setMenuKey] = createSignal<string | null>(null, { name: 'server-content:menu' });
  const [copying, setCopying] = createSignal<{ items: TransferItem[]; mode: TransferMode } | undefined>(undefined, { name: 'server-content:copying' });
  const [selected, setSelected] = createSignal<string[]>([], { name: 'server-content:selection' });
  const [expanded, setExpanded] = createSignal(true, { name: 'server-content:expanded' });
  const [busy, setBusy] = createSignal<ReadonlySet<string>>(new Set(), { name: 'server-content:busy' });
  const [viewport, setViewport] = createSignal<HTMLDivElement | undefined>(undefined, { name: 'server-content:viewport' });
  const [checking, setChecking] = createSignal(false, { name: 'server-content:checking' });
  const [checkFailed, setCheckFailed] = createSignal(false, { name: 'server-content:check-failed' });
  let disposed = false;
  let checkSequence = 0;
  onCleanup(() => { disposed = true; });
  createEffect(id, () => { checkSequence++; setChecking(false); setCheckFailed(false); }, { name: 'server-content:check-scope' });

  const inventory = () => content.value() ?? summaryContent.value();
  const gates = createMemo(() => {
    const value = inventory();
    return value ? contentGates(value, props.snapshot) : undefined;
  }, { name: 'server-content:gates' });
  const kinds = createMemo(() => (inventory() ? contentKinds(inventory()!) : []), { name: 'server-content:kinds' });
  const activeFilter = (): ContentFilter => (filter() === 'all' || kinds().includes(filter() as never) ? filter() : 'all');

  // Provider names and icons: local records first, then the providers (shared with Browse and the
  // nav hover prefetch). Listing itself does no provider IO.
  createEffect(inventory, (value) => {
    let active = true;
    if (value) void warmContentMetadata(value.items, () => active);
    return () => { active = false; };
  }, { name: 'server-content:providers' });
  // A version list is loaded only by an explicit update scan. Fetch the installed
  // version itself for rows whose JAR did not declare one, with bounded concurrency.
  const [installedVersions, setInstalledVersions] = createSignal<ReadonlyMap<string, ResourceVersion>>(new Map(), { name: 'server-content:installed-versions' });
  const versionKey = (provider: NonNullable<ServerContentEntry['provider']>) => JSON.stringify([provider.provider, provider.projectId, provider.versionId]);
  createEffect(id, () => { setInstalledVersions(new Map()); }, { name: 'server-content:version-scope' });
  createEffect(inventory, (value) => {
    let active = true;
    const known = untrack(installedVersions);
    const pending = [...new Map((value?.items ?? []).flatMap(item => {
      const provider = displayIdentity(item);
      return provider && !item.declared?.version && !known.has(versionKey(provider))
        ? [[versionKey(provider), provider] as const] : [];
    })).entries()];
    let cursor = 0;
    const worker = async () => {
      while (active && cursor < pending.length) {
        const [key, provider] = pending[cursor++];
        try {
          const details = await loadVersionDetails(provider.provider, provider.projectId, provider.versionId);
          if (active) setInstalledVersions(current => new Map(current).set(key, details.version));
        } catch { /* A missing catalogue version does not block the inventory. */ }
      }
    };
    void Promise.all([worker(), worker()]);
    return () => { active = false; };
  }, { name: 'server-content:installed-version-metadata' });
  const checkUpdates = async () => {
    if (untrack(checking)) return;
    const serverId = id();
    const request = ++checkSequence;
    setChecking(true); setCheckFailed(false);
    const result = await loadVersionLists((inventory()?.items ?? []).flatMap(item => item.provider ? [item.provider] : []),
      () => !disposed && request === checkSequence && serverId === untrack(id));
    if (!disposed && request === checkSequence && serverId === untrack(id)) { setChecking(false); setCheckFailed(result.failed > 0); }
  };

  const projectOf = contentProject;
  const versionsOf = (entry: ServerContentEntry) => (entry.provider ? peekVersions(entry.provider.provider, entry.provider.projectId) : undefined);
  const updateOf = (entry: ServerContentEntry): ResourceVersion | undefined => {
    const value = inventory();
    return value ? contentUpdate(entry, versionsOf(entry), value) : undefined;
  };

  type ListRow = Exclude<ContentListRow, {kind: 'group'}> | {id:string;kind:'group';group:ServerContentEntry['kind']|'pack'|'own';count:number};
  // Built and sorted once per inventory/kind/provider change; typing only filters these models,
  // and unchanged rows keep their objects so the virtual list does not re-render them.
  const models = createMemo<ContentRowModel[]>((previous) => reuseContentModels(previous, contentModels(inventory()?.items ?? [], {
    filter: activeFilter(),
    project: projectOf,
    version: (entry) => {
      const provider = displayIdentity(entry);
      return versionsOf(entry)?.find((version) => version.id === entry.provider?.versionId)
        ?? (provider ? installedVersions().get(versionKey(provider)) : undefined);
    },
  })), { name: 'server-content:models' });
  const listed = createMemo<ContentListRow[]>(() => groupContentRows(searchContentRows(models(), query()), activeFilter()), { name: 'server-content:rows' });
  const rows = createMemo<ListRow[]>(() => {
    const entries = listed().filter((r): r is Extract<ContentListRow,{kind:'entry'}> => r.kind === 'entry');
    const bundled = entries.filter(r => isModpackOwned(r.row.entry, owned()));
    if (!bundled.length) return listed();
    const own = entries.filter(r => !isModpackOwned(r.row.entry, owned()));
    return [{id:'group:pack',kind:'group',group:'pack',count:bundled.length},
      ...(expanded() ? bundled : []),
      ...(own.length ? [{id:'group:own',kind:'group' as const,group:'own' as const,count:own.length},...own] : [])];
  }, {name:'server-content:grouped'});
  const visibleCount = () => listed().filter((row) => row.kind === 'entry').length;
  /* ---- Selection: rows with settled bytes can be copied together. ---- */
  const selectable = (entry: ServerContentEntry) => !!entry.sha256 && !entry.pending;
  const visibleEntries = createMemo(() => rows().flatMap((row) => (row.kind === 'entry' ? [row.row] : [])), { name: 'server-content:visible-entries' });
  const selectableKeys = createMemo(() => visibleEntries().filter((row) => selectable(row.entry)).map((row) => row.key), { name: 'server-content:selectable' });
  const selectedRows = createMemo(() => {
    const keys = new Set(selected());
    return models().filter((row) => keys.has(row.key) && selectable(row.entry));
  }, { name: 'server-content:selected-rows' });
  const selectedSet = createMemo(() => new Set(selectedRows().map((row) => row.key)), { name: 'server-content:selected-set' });
  const allSelected = () => selectableKeys().length > 0 && selectableKeys().every((key) => selectedSet().has(key));
  const someSelected = () => !allSelected() && selectableKeys().some((key) => selectedSet().has(key));
  const clearSelection = () => setSelected([]);
  const transferItem = (row: ContentRowModel): TransferItem => {
    const managed = isModpackOwned(row.entry, owned());
    // Modpack files can be copied, never moved.
    const gate = gates();
    return { ...serverItem(id(), row.entry, row.name), movable: !!gate && rowActions(row.entry, gate, false, managed).remove };
  };
  const summary = createMemo(() => ({...pendingSummary(inventory()?.items ?? [], props.snapshot), count: inventory()?.deferredWrites ?? 0, running: pendingSummary([], props.snapshot).running && !!inventory()?.needsRestart}), { name: 'server-content:pending' });
  const canRestart = () => lifecycleControls(props.snapshot).restart;

  const filterOptions = createMemo(() => [
    { value: 'all', label: t('server-content.filter-all') },
    ...kinds().map((kind) => ({ value: kind, label: t(groupLabel[kind]) })),
  ], { name: 'server-content:filters' });

  /* ---- Actions ---- */

  // One intent per action and item, so retrying an uncertain outcome reuses it.
  const intents = new Map<string, string>();
  const intentFor = (key: string) => {
    let value = intents.get(key);
    if (!value) { value = newIntentId(); intents.set(key, value); }
    return value;
  };
  const mark = (key: string, on: boolean) => setBusy((current) => {
    const next = new Set(current);
    if (on) next.add(key); else next.delete(key);
    return next;
  });
  const refresh = () => invalidateServerResources(id(), CONTENT_RESOURCES);

  // Recover catalogue identities for unidentified jars (pack-bundled, uploaded or imported).
  // Identification hashes the current bytes on the server; it never trusts a filename.
  createEffect(() => ({ server: id(), value: content.value(), allowed: gates()?.identify }), ({ server, value, allowed }) => {
    let active = true;
    if (!value || !allowed) return () => { active = false; };
    let attempted = attemptedIdentification.get(server);
    if (!attempted) { attempted = new Set(); attemptedIdentification.set(server, attempted); }
    void recoverBundledIdentities(value.items, attempted, () => active,
      item => serverCommand(client => client.contentIdentify(server, item.path, newIntentId())))
      .then(found => { if (active && found && server === untrack(id)) refresh(); });
    return () => { active = false; };
  }, { name: 'server-content:identify-bundled' });

  const run = async (row: ContentRowModel, action: string, send: (intentId: string) => Promise<ContentChange | void>, done?: (change: ContentChange | void) => void) => {
    const key = `${action}:${row.key}`;
    if (untrack(busy).has(row.key)) return;
    mark(row.key, true);
    try {
      const change = await send(intentFor(key));
      intents.delete(key);
      done?.(change);
    } catch (reason) {
      const error = reason as ServerCommandError;
      // A definite rejection starts a new intent next time; an uncertain one is retried as is.
      if (error.code !== 'outcome_unknown' && error.code !== 'timeout' && error.code !== 'unreachable') intents.delete(key);
      toast.show({ title: t(contentErrorMessage(error)), tone: 'danger' });
    } finally {
      mark(row.key, false);
      refresh();
    }
  };

  const changed = (change: ContentChange | void, applied: Parameters<typeof t>[0], name: string) => {
    if (change && change.state === 'pending') toast.show({ title: t('server-content.staged-toast', { name }), description: t('server-content.staged-description'), tone: 'neutral' });
    else toast.show({ title: t(applied, { name }), tone: 'success' });
  };

  const toggle = (row: ContentRowModel, enabled: boolean) => {
    const entry = row.entry;
    if (entry.kind === 'datapack') return void run(row, 'datapack', (intentId) => toggleDatapack(entry, enabled, intentId), () =>
      toast.show({ title: t(enabled ? 'server-content.datapack-enabling' : 'server-content.datapack-disabling', { name: row.name }), tone: 'neutral' }));
    const request = mutationRequest(entry, enabled ? 'enable' : 'disable');
    if (!request) return;
    void run(row, request.action, (intentId) => serverCommand((client) => client.contentMutate(id(), request, intentId)),
      (change) => changed(change, enabled ? 'server-content.enabled-toast' : 'server-content.disabled-toast', row.name));
  };

  /** Datapacks toggle through the world: saved state while stopped, a Minecraft command while running. */
  const toggleDatapack = async (entry: ServerContentEntry, enabled: boolean, intentId: string) => {
    const packId = datapackId(entry);
    const generation = props.snapshot.status?.generation ?? null;
    if (untrack(gates)?.running && generation) {
      const operation = await serverCommand((client) => client.worldDatapackToggle(id(), packId, enabled, generation, intentId));
      putOperations(id(), [{ ...operation, intent: operation.intent ?? 'console.command' }]);
      // Minecraft saves the change on its next save; read again a little later.
      setTimeout(refresh, 2_000);
      return;
    }
    const world = await readServerResource(id(), worldResource);
    await serverCommand((client) => client.worldDatapackOffline(id(), packId, enabled, world.revision, intentId));
  };

  const update = (row: ContentRowModel) => {
    const version = updateOf(row.entry);
    const request = version ? updateRequest(row.entry, version) : null;
    if (!request || !version) return;
    void run(row, `update:${version.id}`, (intentId) => serverCommand((client) => client.contentInstall(id(), request, intentId)),
      (change) => changed(change, 'server-content.updated-toast', row.name));
  };

  const remove = (row: ContentRowModel) => {
    const request = mutationRequest(row.entry, 'remove');
    if (!request) return;
    void run(row, 'remove', (intentId) => serverCommand((client) => client.contentMutate(id(), request, intentId)),
      (change) => removed(change, row.name));
  };

  /** Removing runs straight from the menu; the toast takes it back. A waiting removal is dropped, a done one comes back from the trash. */
  const removed = (change: ContentChange | void, name: string) => {
    const trashId = change?.trashId;
    const undo = !change ? null
      : change.state === 'pending' ? () => serverCommand((client) => client.contentCancel(id(), change.id, newIntentId()))
      : trashId ? () => serverCommand((client) => client.trashRestore(id(), trashId, newIntentId()))
      : null;
    const actions = undo ? [{ label: t('common.undo'), onClick: () => {
      void undo()
        .catch((reason) => toast.show({ title: t(contentErrorMessage(reason as ServerCommandError)), tone: 'danger' }))
        .finally(refresh);
    } }] : undefined;
    if (change && change.state === 'pending') toast.show({ title: t('server-content.staged-toast', { name }), description: t('server-content.staged-description'), tone: 'neutral', actions });
    else toast.show({ title: t('server-content.removed-toast', { name }), tone: 'success', actions });
  };

  const cancel = (row: ContentRowModel) => {
    const pendingId = row.entry.pendingId;
    if (!pendingId) return;
    void run(row, `cancel:${pendingId}`, (intentId) => serverCommand((client) => client.contentCancel(id(), pendingId, intentId)),
      () => toast.show({ title: t('server-content.cancelled-toast', { name: row.name }), tone: 'neutral' }));
  };

  const identify = (row: ContentRowModel) => {
    void run(row, 'identify', async (intentId) => {
      const found = await serverCommand((client) => client.contentIdentify(id(), row.entry.path, intentId));
      // A miss is quiet: the row simply stays unidentified.
      toast.show({ title: t(found ? 'server-content.identified-toast' : 'server-content.identify-none', { name: row.name }), tone: 'neutral' });
    });
  };

  const addContent = () => {
    const value = untrack(inventory);
    const current = untrack(activeFilter);
    browseForServer({
      id: id(),
      name: props.snapshot.connection.name,
      type: current === 'all' ? (value ? primaryKind(value) : 'datapack') : current === 'resource_pack' ? 'resourcepack' : current,
      minecraftVersion: value?.minecraftVersion ?? props.snapshot.info?.minecraftVersion ?? null,
      loader: value?.software ?? null,
    });
  };

  /* ---- Rows ---- */

  const entryRow = (row: () => ContentRowModel) => {
    const entry = () => row().entry;
    const project = () => projectOf(entry());
    const available = () => updateOf(entry());
    const managed = () => isModpackOwned(entry(), owned());
    const actions = () => rowActions(entry(), gates()!, !!available(), managed());
    const working = () => busy().has(row().key);
    const link = () => {
      const provider = entry().provider ?? entry().displayProvider;
      return provider ? projectPath(provider.provider, provider.projectId) : undefined;
    };
    /** Opens the project page as this entry's kind (a mod with a datapack build stays a mod). */
    const open = (path: string) => {
      const provider = entry().provider ?? entry().displayProvider;
      const kind = entry().kind;
      if (provider) openProjectAs(provider.provider, provider.projectId, kind === 'resource_pack' ? 'resourcepack' : kind);
      navigate(path);
    };
    return (
      <div data-vesta="table-row" role="presentation" class={{ 'resource-row': true, 'row-disabled': entry().enabled === false || entry().pending === 'remove' }}
        data-pending={entry().pending ?? undefined}
        onClick={event => {
          if ((event.target as Element).closest('a,button,input,[role="switch"],[role="menuitem"]')) return;
          const path = link(); if (path) open(path);
        }}>
        <div data-vesta="table-cell" role="cell" class="col-check">
          <Checkbox size="sm" aria-label={t('resources.select-resource', { name: row().name })}
            disabled={!selectable(entry())} checked={selectedSet().has(row().key)}
            onChange={(on) => setSelected((list) => selectVisible(list, [row().key], on))} />
        </div>
        <div data-vesta="table-cell" role="cell" class="col-name">
          <a data-vesta="resource-identity" href={link() ? `#${link()}` : undefined}
            onPointerEnter={() => { const provider = entry().provider ?? entry().displayProvider; if (provider) prefetchProject(provider.provider, provider.projectId); }}
            onFocusIn={() => { const provider = entry().provider ?? entry().displayProvider; if (provider) prefetchProject(provider.provider, provider.projectId); }}
            onClick={(event) => {
              const path = link();
              if (!path || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              open(path);
            }}>
            <Show when={project()?.icon_url} fallback={
              <span data-vesta="server-content-placeholder" data-kind={entry().kind} aria-hidden="true"><Icon name={kindIcon[entry().kind]} size={14} /></span>
            }>
              {(src) => <ResourceImage src={src()} alt="" loading="lazy" decoding="async" width={28} height={28} draggable="false" />}
            </Show>
            <span data-vesta="resource-copy">
              <span data-vesta="resource-title">{row().name}</span>
              <span data-vesta="resource-sub">
                <span data-vesta="resource-kind" data-kind={entry().kind}>{t(kindLabel[entry().kind])}</span>
                <span data-vesta="resource-file" data-tip={entry().path}>{entry().filename}</span>
                <Show when={entry().pendingError}><span data-tone="danger">{t('server-content.pending-failed')}</span></Show>
              </span>
            </span>
          </a>
        </div>
        <div data-vesta="table-cell" role="cell" class="col-version">
          <span data-vesta="resource-version">
            <span data-tip={row().version ?? undefined}>{row().version ?? t('server-content.version-unknown')}</span>
            <Show when={actions().update ? available() : undefined}>
              {(version) => (
                <IconButton size="sm" variant="ghost" class="resource-update" disabled={working()}
                  label={t('common.update-to', { version: version().version_number })}
                  icon={<Icon name="icons/actions/download" />} onClick={() => update(row())} />
              )}
            </Show>
          </span>
        </div>
        <div data-vesta="table-cell" role="cell" class="col-size" data-numeric="">
          {formatSize(Math.max(1, Math.round(Number(entry().size) / 1024)))}
        </div>
        <div data-vesta="table-cell" role="cell" class="col-enabled">
          <Show when={entry().enabled !== null}>
            <Switch size="sm" aria-label={t('server-content.enable', { name: row().name })}
              disabled={working() || !actions().toggle} checked={!!entry().enabled} onChange={(on) => toggle(row(), on)} />
          </Show>
        </div>
        <div data-vesta="table-cell" role="cell" class="col-menu">
          <Show when={menuKey() === row().key} fallback={
            <IconButton variant="ghost" size="sm" tooltip={false} label={t('server-content.actions', { name: row().name })}
              icon={<Icon name="icons/content/ellipsis-v" />} aria-haspopup="menu" onClick={() => setMenuKey(row().key)} />
          }>
            <Menu defaultOpen placement="bottom-end"
              onOpenChange={(open) => {
                if (open) return;
                // Let Kobalte restore focus before replacing its trigger.
                requestAnimationFrame(() => {
                  const cell = document.activeElement?.closest('[data-vesta="table-cell"]');
                  setMenuKey(null);
                  queueMicrotask(() => cell?.querySelector('button')?.focus({ preventScroll: true }));
                });
              }}
              trigger={(menuProps) => (
                <IconButton {...menuProps} variant="ghost" size="sm" tooltip={false} label={t('server-content.actions', { name: row().name })}
                  icon={<Icon name="icons/content/ellipsis-v" />} />
              )}>
              <Show when={actions().update ? available() : undefined}>
                {(version) => (
                  <MenuItem icon={<Icon name="icons/actions/download" />} disabled={working()} onSelect={() => update(row())}>
                    {t('common.update-to', { version: version().version_number })}
                  </MenuItem>
                )}
              </Show>
              <Show when={actions().identify}>
                <MenuItem icon={<Icon name="icons/content/search" />} disabled={working()} onSelect={() => identify(row())}>{t('server-content.identify')}</MenuItem>
              </Show>
              <Show when={actions().cancel}>
                <MenuItem icon={<Icon name="icons/actions/close" />} disabled={working()} onSelect={() => cancel(row())}>{t('server-content.cancel')}</MenuItem>
              </Show>
              <MenuItem icon={<Icon name="icons/content/folder" />}
                onSelect={() => navigate(`/servers/${id()}/files/${entry().path.split('/').slice(0, -1).map(encodeURIComponent).join('/')}`)}>
                {t('server-content.show-in-files')}
              </MenuItem>
              <Show when={entry().sha256 && !entry().pending}>
                <MenuItem icon={<Icon name="icons/actions/copy" />}
                  onSelect={() => setCopying({ items: [transferItem(row())], mode: 'copy' })}>
                  {t('resources.copy-to')}
                </MenuItem>
                {/* Modpack files and files this role can't remove: copy only. */}
                <Show when={transferItem(row()).movable}>
                  <MenuItem icon={<Icon name="icons/actions/move" />} disabled={working()}
                    onSelect={() => setCopying({ items: [transferItem(row())], mode: 'move' })}>
                    {t('resources.move-to')}
                  </MenuItem>
                </Show>
              </Show>
              <MenuSeparator />
              <Show when={actions().managed} fallback={
                <MenuItem tone="danger" icon={<Icon name="icons/actions/delete" />} disabled={working() || !actions().remove}
                  onSelect={() => { if (actions().remove) remove(row()); }}>
                  {t('server-content.remove')}
                </MenuItem>
              }>
                <MenuItem icon={<Icon name="icons/security/lock" />} disabled>{t('server-content.managed-by-modpack')}</MenuItem>
                <MenuItem icon={<Icon name="icons/content/modpack" />} onSelect={() => navigate(serverModpackPath(id()))}>{t('server-content.open-modpack')}</MenuItem>
              </Show>
            </Menu>
          </Show>
        </div>
      </div>
    );
  };

  const groupRow = (row: () => Extract<ListRow, { kind: 'group' }>) => (
    <div data-vesta="table-row" role="presentation" class={{'resource-group-row':true,'resource-pack-row':row().group === 'pack'}}>
      <div data-vesta="table-cell" role="cell" aria-colspan={6}>
        <Show when={row().group === 'pack'} fallback={
          <div data-vesta="resource-group">
            <Icon name={row().group === 'own' ? 'icons/content/layers' : kindIcon[row().group as ServerContentEntry['kind']]} size={14} />
            <strong>{row().group === 'own' ? t('resources.added-by-you') : t(groupLabel[row().group as ServerContentEntry['kind']])}</strong>
            <span data-vesta="resource-group-count">{row().count}</span>
          </div>
        }>
          <div data-vesta="resource-pack-head">
          <button type="button" data-vesta="resource-group" aria-expanded={expanded() ? 'true' : 'false'} onClick={() => setExpanded(!expanded())}>
            <Icon name="icons/controls/chevron-down" size={12} class="resource-group-chevron" />
            <Show when={(() => { const source = linkProvider(modpackSource()); return source ? peekProject(source.provider, source.projectId)?.icon_url : null; })()}>
              {(icon) => <ResourceImage src={icon()} alt="" loading="lazy" decoding="async" width={32} height={32} />}
            </Show>
            <strong>{modpackName()}</strong>
            <span data-vesta="resource-group-meta">{t('resources.modpack-group', {version:serverModpack()?.displayVersion ?? ''})}</span>
            <span data-vesta="resource-group-count">{row().count}</span>
          </button>
          <Show when={packUpdate()}>
            {(next) => (
              <Button size="sm" variant="ghost" tone="accent" class="resource-pack-update" icon={<Icon name="icons/actions/download" size={14} />}
                onClick={() => openInstallReview(id(), { source: next(), name: modpackName(), mode: 'update' })}>
                {t('versions.update-to', { version: packVersionLabel(next()) })}
              </Button>
            )}
          </Show>
          </div>
        </Show>
      </div>
    </div>
  );

  return (
    <div data-vesta="resources" data-server-content="">
      <div data-vesta="resources-toolbar">
        <Show when={selectedRows().length} fallback={
        <div data-vesta="resources-tools" class="resources-bar">
          <Show when={hasSides(props.snapshot) && playersCustom()}><ResourceSides snapshot={props.snapshot} side="server" /></Show>
          <Show when={kinds().length > 1}>
            <SegmentedControl size="sm" aria-label={t('server-content.filter-label')} options={filterOptions()}
              value={activeFilter()} onChange={(value) => setFilter(value as ContentFilter)} />
          </Show>
          <TextField size="sm" class="resources-search" aria-label={t('server-content.search')} placeholder={t('server-content.search')}
            icon={<Icon name="icons/content/search" size={14} />} value={search.text()} onChange={setQuery} />
          <Show when={gate(props.snapshot.capabilities, 'pack.edit') === 'allowed'}><PlayersGetFromServer snapshot={props.snapshot} /></Show>
          <Show when={inventory()?.capabilities.update && inventory()?.items.some(item => !!item.provider)}>
            <Button size="sm" variant="outline" disabled={checking()} onClick={() => void checkUpdates()}>
              {t(checking() ? 'server-pack.checking-content' : 'server-pack.check-content')}
            </Button>
          </Show>
          <Show when={gates()?.install}>
            {/* Outline, not accent: the server header's Start or Wake is the page's one primary action. */}
            <Button size="sm" variant="outline" icon={<Icon name="icons/actions/add" />} onClick={addContent}>{t('server-content.add')}</Button>
          </Show>
        </div>
        }>
          <SelectionBar label={t('resources.selected', { count: selectedRows().length })} clearLabel={t('resources.clear-selection')} onClear={clearSelection}>
            <Button size="sm" variant="outline" icon={<Icon name="icons/actions/copy" />} onClick={() => setCopying({ items: selectedRows().map(transferItem), mode: 'copy' })}>
              {t('resources.copy-to')}
            </Button>
            <Show when={selectedRows().some((row) => transferItem(row).movable)}>
              <Button size="sm" variant="outline" icon={<Icon name="icons/actions/move" />} onClick={() => setCopying({ items: selectedRows().map(transferItem), mode: 'move' })}>
                {t('resources.move-to')}
              </Button>
            </Show>
          </SelectionBar>
        </Show>
      </div>

      <Show when={summary().running && summary().count}>
        <div data-vesta="server-content-summary" data-tone={summary().failed ? 'danger' : 'accent'} role="status">
          <Icon name={summary().failed ? 'icons/controls/warning' : 'icons/actions/reload'} size={15} />
          <span data-vesta="server-content-summary-text">
            <strong>{t('server-content.restart-load', { count: summary().count })}</strong>
          </span>
          <Show when={summary().running && canRestart()}>
            <Button size="sm" variant="outline" icon={<Icon name="icons/actions/reload" />}
              disabled={!!lifecycle.busy() || lifecycle.pending('restart')} onClick={() => void lifecycle.submit('restart')}>
              {t('server-content.restart-to-apply')}
            </Button>
          </Show>
        </div>
      </Show>

      <ServerErrorNote error={content.error()} onRetry={() => void content.refresh()} />
      <Show when={checkFailed()}><p data-vesta="server-callout" data-tone="warning" role="alert">{t('server-pack.check-content-failed')}</p></Show>
      <span data-vesta="sr-only" role="status">{checking() ? t('server-pack.checking-content') : ''}</span>
      <Show when={inventory()?.truncated}>
        <p data-vesta="server-callout" data-tone="warning" class="server-content-note">{t('server-content.truncated')}</p>
      </Show>
      <Show when={softwareNote(inventory())}>
        {(note) => (
          <div data-vesta="server-callout" data-tone="neutral" class="server-content-note server-content-software-note">
            <p>{t(note() === 'vanilla' ? 'server-content.software-vanilla' : 'server-content.software-unknown')}</p>
            {/* Only people who can change the software are sent there. */}
            <Show when={canChangeSoftware()}>
              <Button size="sm" variant="outline" icon={<Icon name="icons/content/cube" />} onClick={() => navigate(serverModpackPath(id()))}>
                {t('server-content.change-software')}
              </Button>
            </Show>
          </div>
        )}
      </Show>

      <div data-vesta="resources-list" tabindex={0} ref={setViewport}>
        <Show when={inventory()} fallback={
          <Show when={!content.error()}><EmptyState variant="inline" icon="icons/content/layers" title={t('server-content.loading')} /></Show>
        }>
          {(value) => (
            <Show when={visibleCount()} fallback={<ContentEmpty inventory={value()} query={query()} onClear={() => setQuery('')} />}>
              <div data-vesta="table-scroll" class="resource-table server-content-table">
                <div data-vesta="table" role="table" aria-label={t('server-content.tab')} aria-colcount={5} aria-rowcount={rows().length + 1}>
                  <VirtualList stagger
                    items={rows()}
                    key={(row) => row.id}
                    rowHeight={44}
                    overscan={4}
                    getHeight={(index) => { const row = rows()[index]; return row?.kind === 'group' ? row.group === 'pack' ? 52 : 36 : 44; }}
                    scrollElement={viewport()}
                    pinnedKey={menuKey() ? `entry:${menuKey()}` : null}
                    rowRole="row"
                    headerHeight={32}
                    headerHook="table-header"
                    bodyHook="table-body"
                    header={
                      <div data-vesta="table-row" role="row" aria-rowindex={1}>
                        <div data-vesta="table-head" role="columnheader" class="col-check">
                          <Checkbox size="sm" aria-label={t('resources.select-all')} checked={allSelected()} indeterminate={someSelected()}
                            disabled={!selectableKeys().length} onChange={(on) => setSelected((list) => selectVisible(list, selectableKeys(), on))} />
                        </div>
                        <div data-vesta="table-head" role="columnheader" class="col-name">{t('resources.name-column')}</div>
                        <div data-vesta="table-head" role="columnheader" class="col-version">{t('resources.version-column')}</div>
                        <div data-vesta="table-head" role="columnheader" class="col-size" data-numeric="">{t('resources.size-column')}</div>
                        <div data-vesta="table-head" role="columnheader" class="col-enabled">{t('resources.enabled-column')}</div>
                        <div data-vesta="table-head" role="columnheader" class="col-menu"><span data-vesta="sr-only">{t('resources.actions-column')}</span></div>
                      </div>
                    }
                  >
                    {(item) => (
                      <Show when={item().kind === 'entry'} fallback={groupRow(() => item() as Extract<ListRow, { kind: 'group' }>)}>
                        {entryRow(() => (item() as Extract<ContentListRow, { kind: 'entry' }>).row)}
                      </Show>
                    )}
                  </VirtualList>
                </div>
              </div>
            </Show>
          )}
        </Show>
      </div>
      <Show when={reviewingPack()} keyed>
        {(request) => <PackUpdateHere snapshot={props.snapshot} request={request} />}
      </Show>

      <Show when={copying()}>
        {(transfer) => (
          <TransferDialog mode={transfer().mode} from={{ connectionId: id() }} items={transfer().items}
            onRemove={(moved) => removeServerItems(id(), moved.map((entry) => entry.origin))
              .then(() => invalidateServerResources(id(), CONTENT_RESOURCES))}
            onClose={(done) => { setCopying(undefined); if (done) clearSelection(); }} />
        )}
      </Show>
    </div>
  );
}

function ContentEmpty(props: { inventory: ServerContentInventory; query: string; onClear: () => void }) {
  return (
    <EmptyState
      variant="inline"
      icon="icons/content/layers"
      title={t(props.query ? 'resources.no-matches' : 'server-content.empty')}
      description={props.query ? t('resources.try-another-search') : t('server-content.empty-hint', { type: t(kindLabel[primaryKind(props.inventory)]).toLowerCase() })}
    >
      <Show when={props.query}>
        <Button size="sm" variant="outline" onClick={props.onClear}>{t('common.clear-search')}</Button>
      </Show>
    </EmptyState>
  );
}

/** The pack update dialog on Resources, with the modpack area it reads. */
function PackUpdateHere(props: { snapshot: ServerSnapshot; request: InstallRequestSource }) {
  const area = createModpackArea(() => props.snapshot);
  return <ModpackAreaContext value={area}><ServerPackUpdateDialog request={props.request} /></ModpackAreaContext>;
}
