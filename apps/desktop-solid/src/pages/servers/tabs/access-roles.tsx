// Access > Roles: this server's roles. The list is in rank order and is reordered by dragging
// (or the arrow keys on a role's handle). Picking a role shows what it can do, beside the list
// on wide screens and in a dialog on slim ones. Each role has a menu with Duplicate, Save as
// preset, Reset to default and Delete. Abilities that cover the whole Host live on the Host page.
import { Button, Checkbox, Dialog, IconButton, Menu, MenuItem, SegmentedControl, Select, Skeleton, TextField, toast } from '@vesta/ui';
import { For, Show, createEffect, createMemo, createSignal, onCleanup, onSettled, untrack, type Accessor } from 'solid-js';
import { Icon } from '../../../components/icon';
import { transitionTo } from '../../../app/transition';
import { t } from '../../../localization';
import type { MessageId } from '../../../localization/messages';
import { gate, roleKey } from '../../../features/servers/capabilities';
import { stableConnectionId } from '../../../features/servers/connection-id';
import { errorMessage } from '../../../features/servers/errors';
import { hostIdOf } from '../../../features/servers/host-model';
import { hostCommand, hostInfo, loadHostInfo } from '../../../features/servers/hosts-store';
import { IntentMemo, newIntentId } from '../../../features/servers/model';
import { invalidateServerResources, readServerResource, seedServerResource, useServerResource, type ServerResourceState } from '../../../features/servers/resources';
import { ROLE_RESOURCES, usersResource } from '../../../features/servers/server-resources';
import {
  HOST_ACCESS_RESOURCES, hostKey, hostPresetsResource, rememberResource, roleCatalogResource, rolesViewResource, versionTag, warmRemembered,
} from '../../../features/servers/access-resources';
import { serverCommand } from '../../../features/servers/store';
import type { ServerCommandError, ServerSnapshot } from '../../../features/servers/native';
import type { RoleCapabilityInfo, RoleDraft, RoleOverride, RoleSummary, RolesView as RoleList, ServerUser } from '../../../features/servers/native-manage';
import {
  PINNED_ROLES, applyRoleRanks, draftGrants, duplicateDraft, effectiveGrant, exceptionGroups, grantBlock, grantSet, groupCatalog, groupState, groupToggleTarget, nudgeRole,
  orderRoles, overrideFor, pendingRoleOrder, placeRole, rankChoices, roleEditable, roleEditCount, roleFailure, rolePatch, roleProblems, roleUsage, serverCatalog, setOverride, sortRoles, toggleGroup,
  type GrantBlock, type PlaceRefusal, type Placement, type RoleProblem, type RoleRankChange,
} from '../../../features/servers/roles-model';
import { ServerErrorNote, WaitingForHost } from '../parts';
import { SaveBar, SettingsPanel } from '../settings-parts';
import './access-roles.css';

/** Rank of this device's role, used to offer only roles the server would accept. */
export const myRank = (snapshot: ServerSnapshot, roles: readonly RoleSummary[]) =>
  Math.max(0, ...roles.filter((role) => (snapshot.capabilities.roles ?? [roleKey(snapshot.connection.role)]).includes(role.id)).map((role) => role.rank));

const blockText: Record<Exclude<GrantBlock, null>, MessageId> = {
  'not-delegable': 'server-roles.not-delegable',
  'not-yours': 'server-roles.not-yours',
};
const problemText: Record<RoleProblem, MessageId> = {
  'name-empty': 'server-roles.name-empty',
  'name-long': 'server-roles.name-long',
  'name-taken': 'server-roles.name-taken',
  'no-place': 'server-roles.place-none',
};
const refusalText: Record<PlaceRefusal, MessageId> = {
  locked: 'server-roles.move-locked',
  pinned: 'server-roles.move-pinned',
  'too-high': 'server-roles.move-too-high',
  'no-room': 'server-roles.move-no-room',
};

/** What a failed role write means for the person, in their words. */
const failureText = (error: ServerCommandError) => {
  const kind = roleFailure(error);
  return kind === 'changed' ? t('server-roles.changed') : kind === 'too-high' ? t('server-roles.too-high') : t(errorMessage(error));
};

/** Wide enough to show a role's abilities beside the list. */
const WIDE_PX = 560;
/**
 * Everything the pane lays out under `element`: later siblings at each level, the ancestors'
 * bottom padding and borders, and the pane's own bottom padding (room it keeps for the save
 * bar). Out of flow siblings take no room.
 */
function spaceBelow(element: HTMLElement, pane: HTMLElement) {
  const px = (value: string) => Number.parseFloat(value) || 0;
  let total = 0;
  for (let node: HTMLElement = element; node !== pane && node.parentElement; node = node.parentElement) {
    const parent = node.parentElement;
    const style = getComputedStyle(parent);
    const gap = /flex|grid/.test(style.display) ? px(style.rowGap) : 0;
    total += px(getComputedStyle(node).marginBlockEnd) + px(style.paddingBlockEnd) + (parent === pane ? 0 : px(style.borderBlockEndWidth));
    for (let sibling = node.nextElementSibling; sibling; sibling = sibling.nextElementSibling) {
      const position = getComputedStyle(sibling).position;
      if (position === 'absolute' || position === 'fixed') continue;
      total += sibling.getBoundingClientRect().height + gap;
    }
  }
  return total;
}

/**
 * The role list and server-layer catalog for one server. The remembered copy shows at once;
 * the shared cache refreshes it in the background, and every new value is remembered again.
 */
export function useRoleData(snapshot: Accessor<ServerSnapshot>, options: { catalog?: Accessor<boolean>; enabled?: Accessor<boolean> } = {}) {
  const id = stableConnectionId(snapshot);
  const tag = () => versionTag(snapshot());
  // Seeding writes to the shared cache, so it runs just after this component is set up.
  const connection = untrack(id), version = untrack(tag);
  const enabled = untrack(() => options.enabled?.() ?? true);
  const withCatalog = untrack(() => options.catalog?.() ?? true);
  queueMicrotask(() => {
    if (enabled) warmRemembered(connection, rolesViewResource, version);
    if (withCatalog) warmRemembered(connection, roleCatalogResource, version);
  });
  const view = useServerResource(id, rolesViewResource, { enabled: options.enabled });
  const catalog = useServerResource(id, roleCatalogResource, { enabled: () => options.catalog?.() ?? true });
  createEffect(() => view.value(), (value) => { if (value) rememberResource(untrack(id), rolesViewResource, untrack(tag), value); });
  createEffect(() => catalog.value(), (value) => { if (value) rememberResource(untrack(id), roleCatalogResource, untrack(tag), value); });
  const abilities = createMemo(() => { const list = catalog.value(); return list ? serverCatalog(list) : undefined; }, { name: 'server-roles:abilities' });
  return { id, view, catalog, abilities, roles: () => view.value()?.roles ?? [] };
}

/**
 * Reports whether the element is at least `px` wide, following resizes, and sets
 * `--server-roles-fit` to the height left between its top and the bottom of the scrolling pane,
 * so the list and abilities each scroll on their own inside the window.
 */
function useWide(px: number) {
  const [wide, setWide] = createSignal(false, { name: 'server-roles:wide' });
  let observer: ResizeObserver | undefined;
  let measure: (() => void) | undefined;
  const ref = (element: HTMLElement) => {
    observer?.disconnect();
    if (typeof ResizeObserver === 'undefined') return;
    measure = () => {
      if (!element.isConnected) return;
      setWide(element.getBoundingClientRect().width >= px);
      const pane = element.closest<HTMLElement>('[data-vesta="instance-settings-scroll"]');
      if (!pane) return;
      const top = element.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop;
      element.style.setProperty('--server-roles-fit', `${Math.floor(pane.clientHeight - top - spaceBelow(element, pane))}px`);
    };
    observer = new ResizeObserver(() => measure?.());
    observer.observe(element);
    // Measured once it's in the page too, so the first paint already has the right layout.
    queueMicrotask(() => {
      measure?.();
      const pane = element.closest<HTMLElement>('[data-vesta="instance-settings-scroll"]');
      if (pane) observer?.observe(pane);
    });
  };
  const resized = () => measure?.();
  if (typeof window !== 'undefined') window.addEventListener('resize', resized);
  onCleanup(() => { observer?.disconnect(); if (typeof window !== 'undefined') window.removeEventListener('resize', resized); });
  return { wide, ref };
}

type Editing = { mode: 'new'; draft: RoleDraft } | { mode: 'edit'; role: RoleSummary };
function roleEditSession(target: Editing) {
  const [name, setName] = createSignal<string | null>(null, { name: 'server-role-editor:name' });
  const [grants, setGrants] = createSignal<ReadonlyMap<string, boolean>>(new Map(), { name: 'server-role-editor:edited-grants' });
  const [busy, setBusy] = createSignal(false, { name: 'server-role-editor:busy' });
  const [error, setError] = createSignal<ServerCommandError | null>(null, { name: 'server-role-editor:error' });
  return { target, name, setName, grants, setGrants, busy, setBusy, error, setError, intent: new IntentMemo() };
}
type RoleEditSession = ReturnType<typeof roleEditSession>;
interface Drag { id: string; index: number; placement: Placement; pointer: number }

/** Every role on this server in rank order, with who has each and what it can do. */
export function RolesView(props: { snapshot: ServerSnapshot; data: ReturnType<typeof useRoleData> }) {
  const can = (capability: string) => gate(props.snapshot.capabilities, capability) === 'allowed';
  const data = untrack(() => props.data);
  const id = data.id;
  const view = data.view;
  const users = useServerResource(id, usersResource, { enabled: () => can('principals.view') });
  const roles = data.roles;
  const [rankDraft, setRankDraft] = createSignal<{ version: string; changes: RoleRankChange[] } | null>(null, { name: 'server-roles:rank-draft' });
  const [rankError, setRankError] = createSignal<ServerCommandError | null>(null, { name: 'server-roles:rank-error' });
  const orderConflict = () => !!rankDraft() && rankDraft()!.version !== view.value()?.version;
  const draftRoles = createMemo(() => {
    const pending = rankDraft();
    return pending && !orderConflict() ? applyRoleRanks(roles(), pending.changes) : roles();
  }, { name: 'server-roles:rank-preview' });
  const ordered = createMemo(() => orderRoles(draftRoles()), { name: 'server-roles:ordered' });
  const ceiling = () => myRank(props.snapshot, roles());
  const canWrite = () => can('roles.create') || can('roles.manage');
  const canCreate = () => can('roles.create');
  const canEdit = (role: RoleSummary) => roleEditable(role) && canWrite() && role.rank < ceiling();
  const canMove = (role: RoleSummary) => canEdit(role);
  const grantable = (capability: string) => {
    const item = data.abilities()?.find((entry) => entry.id === capability);
    return !!item && grantBlock(item, can) === null;
  };
  const hostId = () => hostIdOf(props.snapshot);
  const presetsAllowed = () => { const host = hostId(); return !!host && !!hostInfo(host)?.hostCapabilities?.includes('host.presets.manage'); };
  onSettled(() => { const host = untrack(hostId); if (host && !hostInfo(host)) loadHostInfo(host).catch(() => undefined); });

  const layout = useWide(WIDE_PX);
  const [editing, setEditing] = createSignal<RoleEditSession | null>(null, { name: 'server-roles:editing' });
  const openEditor = (target: Editing) => setEditing(roleEditSession(target));
  const [moving, setMoving] = createSignal<RoleSummary | null>(null, { name: 'server-roles:moving' });
  const [drag, setDrag] = createSignal<Drag | null>(null, { name: 'server-roles:drag' });
  const [saving, setSaving] = createSignal(false, { name: 'server-roles:rank-saving' });
  const [announcement, setAnnouncement] = createSignal('', { name: 'server-roles:announce' });
  const usage = (role: RoleSummary) => roleUsage(users.value() ?? [], role.id);
  const duplicate = (role: RoleSummary) =>
    openEditor({ mode: 'new', draft: duplicateDraft(role, roles(), ceiling(), grantable, t('server-roles.copy-word')) });
  const create = () => openEditor({ mode: 'new', draft: { name: '', rank: rankChoices(roles(), null, ceiling())[0]?.rank ?? 1, capabilities: [] } });
  const select = (role: RoleSummary) => { if (selectedId() !== role.id) openEditor({ mode: 'edit', role }); };
  const selectedId = () => { const target = editing()?.target; return target?.mode === 'edit' ? target.role.id : null; };
  // The panel follows the server's latest copy of the role it shows.
  const shown = createMemo(() => {
    const session = editing();
    const target = session?.target;
    if (target?.mode !== 'edit') return session;
    return roles().some((role) => role.id === target.role.id) ? session : null;
  }, { name: 'server-roles:shown' });

  const orderIntent = new IntentMemo();
  const stageRanks = (moves: RoleRankChange[], name: string) => {
    const saved = view.value();
    if (!saved || !moves.length || saving() || orderConflict()) return;
    const changes = pendingRoleOrder(saved.roles, applyRoleRanks(draftRoles(), moves));
    setRankDraft(changes.length ? { version: saved.version, changes } : null);
    setRankError(null);
    setAnnouncement(t('server-roles.moved', { name }));
  };
  const discardRanks = () => { setRankDraft(null); setRankError(null); orderIntent.settle(); };
  const commitRanks = async () => {
    const connection = id();
    const saved = view.value();
    const pending = rankDraft();
    if (!saved || !pending || saving() || orderConflict() || !canWrite()) return;
    setSaving(true);
    setRankError(null);
    let current = saved;
    try {
      for (const change of pending.changes) {
        const intentId = orderIntent.idFor([connection, change, current.version]);
        const result = await serverCommand((client) => client.roleUpdate(connection, change.id, { rank: change.rank }, current.version, intentId));
        orderIntent.settle();
        current = { version: result.version, roles: current.roles.map((role) => (role.id === result.role.id ? result.role : role)) };
      }
      seedServerResource(connection, rolesViewResource, current);
      discardRanks();
      invalidateServerResources(connection, ROLE_RESOURCES.filter((entry) => entry !== rolesViewResource.name));
    } catch (reason) {
      const error = reason as ServerCommandError;
      orderIntent.settle(error);
      // Keep successful steps if a later write failed; any remaining changes use the last receipt.
      const changes = pendingRoleOrder(current.roles, applyRoleRanks(saved.roles, pending.changes));
      if (current !== saved) seedServerResource(connection, rolesViewResource, current);
      setRankDraft(changes.length ? { ...pending, version: current.version, changes } : null);
      setRankError(error);
      if (roleFailure(error) === 'changed') await view.refresh();
    } finally { setSaving(false); }
  };

  // ------------------------------------------------------------------ dragging
  const rows = new Map<string, HTMLElement>();
  const dropIndex = (dragged: string, y: number) => {
    const others = ordered().filter((role) => role.id !== dragged);
    let index = others.length;
    for (const [position, role] of others.entries()) {
      const box = rows.get(role.id)?.getBoundingClientRect();
      if (box && y < box.top + box.height / 2) { index = position; break; }
    }
    return index;
  };
  const startDrag = (role: RoleSummary, event: PointerEvent) => {
    if (event.button !== 0 || saving() || !canMove(role)) return;
    const handle = event.currentTarget as HTMLElement;
    try { handle.setPointerCapture(event.pointerId); } catch { /* The list still follows the pointer. */ }
    event.preventDefault();
    const index = dropIndex(role.id, event.clientY);
    setDrag({ id: role.id, index, placement: placeRole(draftRoles(), role.id, index, ceiling()), pointer: event.pointerId });
  };
  const moveDrag = (event: PointerEvent) => {
    const current = drag();
    if (!current || current.pointer !== event.pointerId) return;
    const index = dropIndex(current.id, event.clientY);
    if (index !== current.index) setDrag({ ...current, index, placement: placeRole(draftRoles(), current.id, index, ceiling()) });
  };
  const endDrag = (event: PointerEvent, cancel = false) => {
    const current = drag();
    if (!current || current.pointer !== event.pointerId) return;
    setDrag(null);
    const role = roles().find((entry) => entry.id === current.id);
    if (cancel || !role) return;
    if (!current.placement.ok) { toast.show({ title: t(refusalText[current.placement.reason]), tone: 'neutral' }); return; }
    stageRanks(current.placement.changes, role.name);
  };
  const keyMove = (role: RoleSummary, event: KeyboardEvent) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    const placement = nudgeRole(draftRoles(), role.id, event.key === 'ArrowUp' ? -1 : 1, ceiling());
    if (!placement.ok) { setAnnouncement(t(refusalText[placement.reason])); return; }
    stageRanks(placement.changes, role.name);
  };
  /** Where the drop line goes: before a row, or after the last one. */
  const dropMark = (role: RoleSummary): 'before' | 'after' | undefined => {
    const current = drag();
    if (!current || current.id === role.id) return undefined;
    const others = ordered().filter((entry) => entry.id !== current.id);
    if (others[current.index]?.id === role.id) return 'before';
    if (current.index === others.length && others.at(-1)?.id === role.id) return 'after';
    return undefined;
  };

  // ------------------------------------------------------------------ menu actions
  const remove = (role: RoleSummary) => {
    if (usage(role) > 0) { setMoving(role); return; }
    const connection = id();
    const before = view.value();
    if (!before) return;
    if (selectedId() === role.id) setEditing(null);
    // Acts at once and waits out the Undo window before the server forgets the role.
    toast.undo({
      title: t('server-roles.deleted', { name: role.name }), undoLabel: t('common.undo'),
      apply: () => seedServerResource(connection, rolesViewResource, { ...before, roles: before.roles.filter((entry) => entry.id !== role.id) }),
      rollback: () => invalidateServerResources(connection, [rolesViewResource.name]),
      commit: async () => {
        const fresh = await readServerResource(connection, rolesViewResource).catch(() => before);
        await serverCommand((client) => client.roleDelete(connection, role.id, fresh.version, newIntentId()));
        invalidateServerResources(connection, [...ROLE_RESOURCES]);
      },
      onError: (reason) => {
        invalidateServerResources(connection, [...ROLE_RESOURCES]);
        const error = reason as ServerCommandError;
        if (roleFailure(error) === 'in-use') { setMoving(role); return; }
        toast.show({ title: failureText(error), tone: 'danger' });
      },
    });
  };
  const reset = async (role: RoleSummary) => {
    const connection = id();
    const before = view.value();
    if (!before) return;
    try {
      const result = await serverCommand((client) => client.roleReset(connection, role.id, before.version, newIntentId()));
      seedServerResource(connection, rolesViewResource, { version: result.version, roles: before.roles.map((entry) => (entry.id === result.role.id ? result.role : entry)) });
      invalidateServerResources(connection, ROLE_RESOURCES.filter((entry) => entry !== rolesViewResource.name));
      toast.show({ title: t('server-roles.reset-done', { name: result.role.name }), tone: 'success', duration: 2500 });
    } catch (reason) {
      const error = reason as ServerCommandError;
      if (roleFailure(error) === 'changed') void view.refresh();
      toast.show({ title: failureText(error), tone: 'danger' });
    }
  };
  const savePreset = async (role: RoleSummary) => {
    const host = hostId();
    if (!host) return;
    const key = hostKey(host);
    try {
      const presets = await readServerResource(key, hostPresetsResource);
      await hostCommand((client) => client.createRolePreset(host, props.snapshot.connection.serverId, role.id, null, presets.version, newIntentId()));
      invalidateServerResources(key, [...HOST_ACCESS_RESOURCES]);
      toast.show({ title: t('server-roles.preset-saved', { name: role.name }), tone: 'success', duration: 2500 });
    } catch (reason) {
      toast.show({ title: t(errorMessage(reason)), tone: 'danger' });
    }
  };

  const detail = (session: Accessor<RoleEditSession>) => {
    const current = () => {
      const target = session().target;
      return target.mode === 'edit' ? roles().find((role) => role.id === target.role.id) ?? target.role : null;
    };
    return <RoleDetail snapshot={props.snapshot} session={session()} catalog={data.abilities()} catalogState={data.catalog} view={view}
      people={current() && users.value() ? usage(current()!) : null}
      readOnly={!!current() && !canEdit(current()!)} canDuplicate={canCreate() && !!data.abilities() && rankChoices(roles(), null, ceiling()).length > 0}
      onDuplicate={duplicate} onClose={(closed) => { if (editing() === closed) setEditing(null); }}
      onCreated={(saved, role) => { if (editing() === saved) select(role); }} embedded={layout.wide()} />;
  };

  return (
    <SettingsPanel title={t('server-roles.title-server', { name: props.snapshot.connection.name })} name="access-roles"
      description={<>
        {t('server-roles.help-server')}
        <Show when={hostId()}>{(host) => <> <button type="button" data-vesta="server-roles-host-link" onClick={() => transitionTo(`/servers/host/${host()}/access`)}>{t('server-roles.host-link')}</button></>}</Show>
      </>}
      action={<Show when={canCreate() && view.value()}>
        <Button size="sm" tone="accent" icon={<Icon name="icons/actions/add" />} disabled={!rankChoices(roles(), null, ceiling()).length || !data.abilities()} onClick={create}>
          {t('server-roles.new')}
        </Button>
      </Show>}>
      <Show when={view.error()?.code !== 'unsupported'} fallback={<p data-vesta="server-muted" class="server-panel-note">{t('server-roles.unsupported')}</p>}>
        <Show when={!view.value()}><ServerErrorNote error={view.error()} onRetry={() => void view.refresh()} /></Show>
        <Show when={view.value()} fallback={<Show when={!view.error()}><Skeleton height={160} radius={0} /></Show>}>
          <div data-vesta="server-roles-layout" data-wide={layout.wide() ? '' : undefined} ref={layout.ref}>
            <div data-vesta="server-roles" role="list" aria-label={t('server-roles.tab')} data-dragging={drag() ? '' : undefined}
              onPointerMove={moveDrag} onPointerUp={(event) => endDrag(event)} onPointerCancel={(event) => endDrag(event, true)}
              onKeyDown={(event) => { if (event.key === 'Escape' && drag()) { setDrag(null); } }}>
              <For each={ordered()} keyed={(role) => role.id} fallback={<p data-vesta="server-muted" class="server-panel-note">{t('server-roles.empty')}</p>}>
                {(role) => {
                  const roleId = untrack(() => role().id); // The row is keyed by this id.
                  const pinned = () => PINNED_ROLES.has(role().id);
                  return (
                    <div data-vesta="server-role-row" role="listitem" data-server-role={roleId} ref={(element: HTMLElement) => rows.set(roleId, element)}
                      data-selected={selectedId() === role().id ? '' : undefined} data-pinned={pinned() ? '' : undefined}
                      data-dragged={drag()?.id === role().id ? '' : undefined} data-drop={dropMark(role())}
                      data-refused={dropMark(role()) && drag() && !drag()!.placement.ok ? '' : undefined}>
                      <Show when={canMove(role())} fallback={
                        <span data-vesta="server-role-grip" data-locked data-tip={t(pinned() ? 'server-roles.locked-tip' : 'server-roles.fixed-tip')}>
                          <Show when={pinned() || !roleEditable(role())}><Icon name="icons/security/lock" size={14} /></Show>
                        </span>
                      }>
                        <button type="button" data-vesta="server-role-grip" aria-label={t('server-roles.move', { name: role().name })} data-tip={t('server-roles.move-tip')}
                          disabled={saving() || orderConflict()} onPointerDown={(event) => startDrag(role(), event)} onKeyDown={(event) => keyMove(role(), event)}>
                          <Icon name="icons/controls/grip" size={14} />
                        </button>
                      </Show>
                      <button type="button" data-vesta="server-role-pick" aria-pressed={selectedId() === role().id ? "true" : "false"} onClick={() => select(role())}>
                        <span data-vesta="setting-row-label">{role().name}</span>
                        <span data-vesta="server-person-meta">
                          <Show when={users.value()}><span>{t('server-roles.people', { count: usage(role()) })}</span></Show>
                          <Show when={role().modified}><span>{t('server-roles.edited')}</span></Show>
                        </span>
                      </button>
                      <Show when={canCreate() || canEdit(role()) || presetsAllowed()}>
                        <Menu placement="bottom-end" trigger={(trigger) =>
                          <IconButton {...trigger} size="sm" variant="ghost" tooltip={false} label={t('server-roles.actions', { name: role().name })} icon={<Icon name="icons/content/ellipsis-v" />} />
                        }>
                          <Show when={canCreate()}>
                            <MenuItem icon={<Icon name="icons/actions/duplicate" />} disabled={!data.abilities() || !rankChoices(roles(), null, ceiling()).length} onSelect={() => duplicate(role())}>
                              {t('server-roles.duplicate')}
                            </MenuItem>
                          </Show>
                          <Show when={presetsAllowed()}>
                            <MenuItem icon={<Icon name="icons/content/layers" />} onSelect={() => void savePreset(role())}>{t('server-roles.save-preset')}</MenuItem>
                          </Show>
                          <Show when={role().builtin && role().modified && canEdit(role())}>
                            <MenuItem icon={<Icon name="icons/actions/reset" />} onSelect={() => void reset(role())}>{t('server-roles.reset')}</MenuItem>
                          </Show>
                          <Show when={!role().builtin && canEdit(role())}>
                            <MenuItem tone="danger" icon={<Icon name="icons/actions/delete" />} onSelect={() => remove(role())}>{t('server-roles.delete')}</MenuItem>
                          </Show>
                        </Menu>
                      </Show>
                    </div>
                  );
                }}
              </For>
              <Show when={drag() && !drag()!.placement.ok}>
                <p data-vesta="server-role-refusal" role="status">{t(refusalText[(drag()!.placement as { reason: PlaceRefusal }).reason])}</p>
              </Show>
            </div>
            <Show when={layout.wide()}>
              <aside data-vesta="server-role-panel" aria-label={t('server-roles.can')}>
                <Show when={shown()} fallback={<p data-vesta="server-muted" class="server-panel-note">{t('server-roles.pick')}</p>}>
                  {detail}
                </Show>
              </aside>
            </Show>
          </div>
          <p data-vesta="server-roles-live" aria-live="polite">{announcement()}</p>
        </Show>
      </Show>
      <Show when={!layout.wide() && shown()}>
        {detail}
      </Show>
      <WaitingForHost when={saving()} />
      <Show when={orderConflict()} fallback={<ServerErrorNote error={rankError()} onRetry={() => void commitRanks()} />}>
        <p data-vesta="server-callout" data-tone="warning" role="status">{t('server-roles.changed')}</p>
      </Show>
      <SaveBar show={!!rankDraft()} label={t('server-settings.unsaved', { count: rankDraft()?.changes.length ?? 0 })}
        busy={saving()} disabled={orderConflict() || !canWrite()} onDiscard={discardRanks} onSave={() => void commitRanks()} />
      <Show when={moving()} keyed>
        {(role) => <ReassignDialog snapshot={props.snapshot} role={role} roles={roles()} users={users.value() ?? []} onClose={() => setMoving(null)} />}
      </Show>
    </SettingsPanel>
  );
}

/**
 * Name and abilities of one role. A role you can't change opens read-only, with Duplicate as
 * the way to start one like it. `embedded` shows it in the panel beside the list instead of a dialog.
 */
function RoleDetail(props: {
  snapshot: ServerSnapshot; session: RoleEditSession; catalog?: RoleCapabilityInfo[];
  catalogState: ServerResourceState<RoleCapabilityInfo[]>; view: ServerResourceState<RoleList>; people: number | null; readOnly: boolean; canDuplicate: boolean; embedded: boolean;
  onDuplicate: (role: RoleSummary) => void; onClose: (session: RoleEditSession) => void; onCreated: (session: RoleEditSession, role: RoleSummary) => void;
}) {
  const id = stableConnectionId(() => props.snapshot);
  const view = untrack(() => props.view);
  const catalog = () => props.catalog ?? [];
  const can = (capability: string) => gate(props.snapshot.capabilities, capability) === 'allowed';
  const target = () => props.session.target;
  const busy = () => props.session.busy();
  const error = () => props.session.error();
  const close = () => props.onClose(props.session);
  const roles = () => view.value()?.roles ?? [];
  const groups = createMemo(() => groupCatalog(catalog()), { name: 'server-role-editor:groups' });
  const block = (item: RoleCapabilityInfo): GrantBlock => grantBlock(item, can);
  // A blocked row can't change: one the role already has stays checked, so editing other
  // rows never asks the server to drop or add something you can't give.
  const editable = (capability: string) => {
    const item = catalog().find((entry) => entry.id === capability);
    return !!item && block(item) === null;
  };
  const existing = () => {
    const selection = target();
    return selection.mode === 'edit' ? roles().find((role) => role.id === selection.role.id) ?? selection.role : null;
  };
  const start = () => {
    const selection = target();
    return selection.mode === 'new' ? selection.draft : selection.role;
  };
  const rank = () => (existing() ?? start()).rank;
  const name = () => props.session.name() ?? (existing() ?? start()).name;
  const savedGrants = createMemo(() => grantSet(existing() ?? start()), { name: 'server-role-editor:saved-grants' });
  const selected = createMemo(() => {
    const grants = new Set(savedGrants());
    for (const [ability, on] of props.session.grants()) {
      if (on) grants.add(ability);
      else grants.delete(ability);
    }
    return grants;
  }, { name: 'server-role-editor:selected' });
  const setSelected = (next: ReadonlySet<string>) => {
    const saved = savedGrants();
    const changes = new Map<string, boolean>();
    for (const ability of new Set([...saved, ...next])) {
      if (saved.has(ability) !== next.has(ability)) changes.set(ability, next.has(ability));
    }
    props.session.setGrants(changes);
  };
  const problems = () => roleProblems({ name: name(), rank: rank() }, roles(), existing()?.id ?? null).filter((problem) => problem !== 'no-place' || target().mode === 'new');
  const draft = (): RoleDraft => ({
    name: name().trim(), rank: rank(),
    capabilities: draftGrants(selected(), catalog()),
  });
  const patch = createMemo(() => { const role = existing(); return role ? rolePatch(role, draft()) : null; }, { name: 'server-role-editor:patch' });
  const changed = createMemo(() => { const role = existing(); return role ? roleEditCount(role, draft()) : 0; }, { name: 'server-role-editor:change-count' });
  const dirty = () => target().mode === 'new' || changed() > 0;
  const shownProblem = () => (name().trim() || target().mode === 'edit' ? problems()[0] : problems().find((problem) => problem !== 'name-empty'));
  const discard = (session: RoleEditSession) => { session.setName(null); session.setGrants(new Map()); session.setError(null); };

  let panelBody: HTMLDivElement | undefined;
  createEffect(() => props.session, () => { if (panelBody) panelBody.scrollTop = 0; });

  const save = async () => {
    const value = view.value();
    if (!value || !props.catalog || props.readOnly || problems().length || busy() || !dirty()) return;
    const session = props.session;
    const { target: selection, intent, setBusy, setError } = session;
    const embedded = props.embedded;
    setBusy(true); setError(null);
    const connection = id();
    try {
      if (selection.mode === 'new') {
        const next = draft();
        const result = await serverCommand((client) => client.roleCreate(connection, next, value.version, intent.idFor([connection, next, value.version])));
        intent.settle();
        seedServerResource(connection, rolesViewResource, { version: result.version, roles: [...value.roles, result.role] });
        toast.show({ title: t('server-roles.created', { name: result.role.name }), tone: 'success', duration: 2500 });
        invalidateServerResources(connection, ROLE_RESOURCES.filter((entry) => entry !== rolesViewResource.name));
        props.onCreated(session, result.role);
        return;
      }
      const changes = patch();
      const editingId = selection.role.id;
      if (changes) {
        const result = await serverCommand((client) => client.roleUpdate(connection, editingId, changes, value.version, intent.idFor([connection, editingId, changes, value.version])));
        intent.settle();
        discard(session);
        seedServerResource(connection, rolesViewResource, { version: result.version, roles: value.roles.map((role) => (role.id === result.role.id ? result.role : role)) });
        toast.show({ title: t('server-roles.saved'), tone: 'success', duration: 2500 });
      }
      invalidateServerResources(connection, ROLE_RESOURCES.filter((entry) => entry !== rolesViewResource.name));
      if (!embedded) props.onClose(session);
    } catch (reason) {
      const failure = reason as ServerCommandError;
      intent.settle(failure);
      setError(failure);
      // Someone saved first: load theirs. The fields here keep what was typed.
      if (roleFailure(failure) === 'changed') await view.refresh();
    } finally { setBusy(false); }
  };

  const title = () => existing()?.name ?? t('server-roles.new-title');
  const locked = () => PINNED_ROLES.has(existing()?.id ?? '');
  // A role you can't change lists only what it can do, as text rather than greyed-out boxes.
  const granted = createMemo(() => {
    const grants = savedGrants();
    return groups().map((group) => ({ name: group.name, items: group.items.filter((item) => grants.has(item.id)) })).filter((group) => group.items.length);
  }, { name: 'server-role-editor:granted' });
  const viewOnly = () => props.readOnly && target().mode === 'edit';
  /** Who has it, and for a role you can't change, why. */
  const meta = () => (
    <>
      <Show when={!viewOnly() && props.people !== null}>
        <p data-vesta="server-muted">{t('server-roles.used-by', { count: props.people ?? 0 })}</p>
      </Show>
      <Show when={viewOnly()}>
        <p data-vesta="server-role-note">
          <Show when={props.people !== null}><span>{t('server-roles.people', { count: props.people ?? 0 })}</span></Show>
          <span>
            <Show when={locked()}><Icon name="icons/security/lock" size={12} /></Show>
            {t(locked() ? 'server-roles.locked-note' : 'server-roles.read-only-note')}
          </span>
        </p>
      </Show>
    </>
  );
  const body = () => (
    <div data-vesta="server-role-editor">
      <Show when={error()}>
        {(failure) => (
          <Show when={roleFailure(failure()) !== 'other'} fallback={<ServerErrorNote error={failure()} onRetry={() => void save()} />}>
            <p data-vesta="server-callout" data-tone="warning" role="status">{failureText(failure())}</p>
          </Show>
        )}
      </Show>
      <Show when={!props.readOnly}>
        <TextField size="sm" label={t('server-roles.name')} value={name()} onChange={(value) => props.session.setName(value.trim() === existing()?.name ? null : value)} maxlength={64} autocomplete="off"
          error={shownProblem() ? t(problemText[shownProblem()!]) : undefined} />
      </Show>
      <WaitingForHost when={busy()} />
      <Show when={props.catalog} fallback={<Show when={props.catalogState.error()} fallback={<Skeleton height={80} radius={0} />}><ServerErrorNote error={props.catalogState.error()} onRetry={() => void props.catalogState.refresh()} /></Show>}>
        <section data-vesta="server-role-abilities" aria-label={t('server-roles.can')} data-readonly hidden={!props.readOnly}>
          <For each={granted()} keyed={(group) => group.name} fallback={<p data-vesta="server-muted">{t('server-roles.abilities', { count: 0 })}</p>}>
            {(group) => (
              <div data-vesta="server-role-group">
                <div data-vesta="server-role-group-head"><h4>{group().name}</h4></div>
                <ul data-vesta="server-role-items">
                  <For each={group().items} keyed={(item) => item.id}>
                    {(item) => (
                      <li>
                        <Icon name="icons/controls/check" size={14} />
                        <span data-vesta="server-role-item-copy">
                          <span data-vesta="server-role-item-label">{item().label}</span>
                          <span data-vesta="server-role-item-help">{item().description}</span>
                        </span>
                      </li>
                    )}
                  </For>
                </ul>
              </div>
            )}
          </For>
        </section>
        {/* Keep both presentations mounted so toggling read-only never builds the checkbox list during a switch. */}
        <section data-vesta="server-role-abilities" aria-label={t('server-roles.can')} hidden={props.readOnly}>
          <For each={groups()} keyed={(group) => group.name}>
            {(group) => {
              const anyEditable = () => group().items.some((item) => editable(item.id));
              const target = () => groupToggleTarget(group().items, selected(), editable);
              const on = () => group().items.filter((item) => selected().has(item.id)).length;
              return (
                <div data-vesta="server-role-group" role="group" aria-label={group().name}>
                  <div data-vesta="server-role-group-head">
                    <h4>{group().name}</h4>
                    <span data-vesta="server-role-group-count" data-state={groupState(group().items, selected())}>
                      {t('server-roles.group-count', { count: on(), total: group().items.length })}
                    </span>
                    <Show when={anyEditable()}>
                      <Button size="sm" variant="ghost" aria-label={t(target() ? 'server-roles.select-group' : 'server-roles.clear-group', { name: group().name })}
                        onClick={() => setSelected(toggleGroup(group().items, selected(), target(), editable))}>
                        {t(target() ? 'server-roles.select-all' : 'server-roles.clear-all')}
                      </Button>
                    </Show>
                  </div>
                  <div data-vesta="server-role-items">
                    <For each={group().items} keyed={(item) => item.id}>
                      {(item) => (
                        <Checkbox native size="sm" label={item().label}
                          description={block(item())
                            // Only on rows this person can't change (the box is disabled too): a quiet line of its own, not a warning.
                            ? <><span>{item().description}</span><span data-vesta="server-role-block"><Icon name="icons/security/lock" size={12} />{t(blockText[block(item())!])}</span></>
                            : item().description}
                          checked={selected().has(item().id)} disabled={!editable(item().id)}
                          onChange={(on) => { const next = new Set(selected()); if (on) next.add(item().id); else next.delete(item().id); setSelected(next); }} />
                      )}
                    </For>
                  </div>
                </div>
              );
            }}
          </For>
        </section>
      </Show>
    </div>
  );
  const actions = () => (
    <Show when={!props.readOnly} fallback={
      <>
        <Show when={!props.embedded}><Button variant="ghost" onClick={close}>{t('server-roles.close')}</Button></Show>
        <Show when={props.canDuplicate && target().mode === 'edit'}>
          <Button size={props.embedded ? 'sm' : undefined} variant={props.embedded ? 'ghost' : undefined} icon={<Icon name="icons/actions/duplicate" />} onClick={() => { const role = existing(); if (role) props.onDuplicate(role); }}>{t('server-roles.duplicate')}</Button>
        </Show>
      </>
    }>
      <Show when={!(props.embedded && target().mode === 'edit') || dirty()}>
        <Button size={props.embedded ? 'sm' : undefined} variant="ghost" disabled={busy()}
          onClick={() => (props.embedded && target().mode === 'edit' ? discard(props.session) : close())}>
          {t(props.embedded && target().mode === 'edit' ? 'server-roles.discard' : 'common.cancel')}
        </Button>
      </Show>
      <Show when={changed() > 0}><span data-vesta="server-muted">{t('server-settings.unsaved', { count: changed() })}</span></Show>
      <Button size={props.embedded ? 'sm' : undefined} tone="accent" disabled={busy() || problems().length > 0 || !dirty() || !props.catalog || !view.value()} onClick={() => void save()}>
        {t(target().mode === 'new' ? 'server-roles.create' : 'server-roles.save')}
      </Button>
    </Show>
  );
  return (
    <Show when={props.embedded} fallback={
      <Dialog closeLabel={t('nav.close')} open size="lg" dismissible={!busy()} onOpenChange={(open) => { if (!open && !busy()) close(); }}
        title={title()} footer={actions()}>
        <div data-vesta="server-role-dialog-meta">{meta()}</div>
        {body()}
      </Dialog>
    }>
      <div data-vesta="server-role-detail">
        <header data-vesta="server-role-detail-head">
          <div>
            <h3>{title()}</h3>
            {meta()}
          </div>
          <div data-vesta="server-role-detail-actions">
            {actions()}
          </div>
          <IconButton data-role-close size="sm" variant="ghost" label={t('nav.close')} icon={<Icon name="icons/actions/close" />} disabled={busy()} onClick={close} />
        </header>
        <div data-vesta="server-role-detail-body" ref={panelBody}>{body()}</div>
      </div>
    </Show>
  );
}

/** Assignable roles for someone below you: never Owner, and nothing at or above your rank. */
export function assignableRoles(snapshot: ServerSnapshot, roles: readonly RoleSummary[], user: Pick<ServerUser, 'minecraftAccounts'>) {
  const rank = myRank(snapshot, roles);
  const owner = (snapshot.capabilities.roles ?? []).includes('owner');
  return sortRoles(roles).filter((role) => (role.rank < rank && role.id !== 'owner')
    || (owner && user.minecraftAccounts.length > 0 && ['owner', 'administrator'].includes(role.id)));
}

/** A role still in use: pick where its people go, move them, then delete it. */
function ReassignDialog(props: { snapshot: ServerSnapshot; role: RoleSummary; roles: RoleSummary[]; users: ServerUser[]; onClose: () => void }) {
  const id = stableConnectionId(() => props.snapshot);
  const holders = () => props.users.filter((user) => user.roles.some((entry) => entry.role.id === props.role.id));
  const rank = () => myRank(props.snapshot, props.roles);
  const targets = () => sortRoles(props.roles).filter((role) => role.id !== props.role.id && role.rank < rank() && !['owner', 'administrator'].includes(role.id));
  const [target, setTarget] = createSignal(untrack(() => targets().find((role) => role.rank < props.role.rank)?.id ?? targets()[0]?.id ?? ''), { name: 'server-role-reassign:target' });
  const [busy, setBusy] = createSignal(false, { name: 'server-role-reassign:busy' });
  const [error, setError] = createSignal<ServerCommandError | null>(null, { name: 'server-role-reassign:error' });
  const run = async () => {
    const to = target();
    if (!to || busy()) return;
    setBusy(true); setError(null);
    const connection = id();
    try {
      let people = holders();
      for (const person of people) {
        const move = (version: string) => serverCommand((client) => client.userRoles(connection, person.id, [to], [props.role.id], version, newIntentId()));
        try { await move(person.version); }
        catch (reason) {
          if (roleFailure(reason as ServerCommandError) !== 'changed') throw reason;
          // Each move bumps the server's revision; read the person again and retry once.
          invalidateServerResources(connection, [usersResource.name]);
          people = await readServerResource(connection, usersResource);
          const fresh = people.find((entry) => entry.id === person.id);
          if (fresh?.roles.some((entry) => entry.role.id === props.role.id)) await move(fresh.version);
        }
      }
      invalidateServerResources(connection, [rolesViewResource.name]);
      const view = await readServerResource(connection, rolesViewResource);
      await serverCommand((client) => client.roleDelete(connection, props.role.id, view.version, newIntentId()));
      toast.show({ title: t('server-roles.deleted', { name: props.role.name }), tone: 'success', duration: 2500 });
      props.onClose();
    } catch (reason) { setError(reason as ServerCommandError); }
    finally { invalidateServerResources(connection, [...ROLE_RESOURCES]); setBusy(false); }
  };
  return (
    <Dialog closeLabel={t('nav.close')} open size="sm" dismissible={!busy()} onOpenChange={(open) => { if (!open && !busy()) props.onClose(); }}
      title={t('server-roles.in-use-title', { name: props.role.name })} description={t('server-roles.in-use-body', { count: holders().length })}
      footer={<>
        <Button variant="ghost" disabled={busy()} onClick={props.onClose}>{t('common.cancel')}</Button>
        <Button tone="danger" disabled={busy() || !target()} onClick={() => void run()}>{t(busy() ? 'server-roles.moving' : 'server-roles.reassign-action')}</Button>
      </>}>
      <Show when={targets().length} fallback={<p data-vesta="server-callout" data-tone="warning">{t('server-roles.reassign-none')}</p>}>
        <Select size="sm" label={t('server-roles.reassign')} value={target()} onChange={setTarget} disabled={busy()}
          options={targets().map((role) => ({ value: role.id, label: role.name }))} />
        <p data-vesta="server-muted">{t('server-roles.reassign-note')}</p>
      </Show>
      <Show when={error()}>{(failure) => <p data-vesta="server-callout" data-tone="danger" role="alert">{failureText(failure())}</p>}</Show>
    </Dialog>
  );
}

/**
 * One person's exceptions: allow or block single abilities on top of their role. Rows use the
 * same groups and labels as the role editor, server abilities only.
 */
export function ExceptionsEditor(props: {
  catalog: RoleCapabilityInfo[]; role: RoleSummary | null; value: RoleOverride[]; disabled: boolean; holds: (capability: string) => boolean;
  onChange: (next: RoleOverride[]) => void;
}) {
  const groups = createMemo(() => exceptionGroups(props.catalog, props.value), { name: 'server-exceptions:groups' });
  const addable = () => props.catalog.filter((item) => !overrideFor(props.value, item.id) && grantBlock(item, props.holds) === null);
  const add = (capability: string) => {
    // Start from the opposite of what the role gives, which is why you'd add one.
    const fromRole = effectiveGrant(props.role, [], capability);
    props.onChange(setOverride(props.value, capability, fromRole ? 'deny' : 'allow'));
  };
  return (
    <div data-vesta="server-exceptions">
      <Show when={props.value.length} fallback={<p data-vesta="server-muted">{t('server-roles.exceptions-none')}</p>}>
        <For each={groups()} keyed={(group) => group.name}>
          {(group) => (
            <div data-vesta="server-exception-group">
              <Show when={group().name}><span data-vesta="backup-form-label">{group().name}</span></Show>
              <For each={group().items} keyed={(item) => item.id}>
                {(item) => {
                  const effect = () => overrideFor(props.value, item().id) ?? 'allow';
                  const known = () => props.catalog.some((entry) => entry.id === item().id);
                  const locked = () => props.disabled || !known() || grantBlock(item(), props.holds) !== null;
                  return (
                    <div data-vesta="setting-row" data-effect={effect()}>
                      <div data-vesta="setting-row-copy">
                        <span data-vesta="setting-row-label">{item().label}</span>
                        <span data-vesta="setting-row-description">
                          {!known() ? t('server-roles.unknown-ability') : t(effectiveGrant(props.role, [], item().id) ? 'server-roles.from-role' : 'server-roles.not-from-role')}
                        </span>
                      </div>
                      <div data-vesta="setting-row-control">
                        <SegmentedControl size="sm" aria-label={item().label} value={effect()} disabled={locked()}
                          onChange={(value) => props.onChange(setOverride(props.value, item().id, value as RoleOverride['effect']))}
                          options={[{ value: 'allow', label: t('server-roles.allow') }, { value: 'deny', label: t('server-roles.deny') }]} />
                        <IconButton size="sm" variant="ghost" disabled={props.disabled} label={t('server-roles.remove-exception', { name: item().label })}
                          icon={<Icon name="icons/actions/close" />} onClick={() => props.onChange(setOverride(props.value, item().id, null))} />
                      </div>
                    </div>
                  );
                }}
              </For>
            </div>
          )}
        </For>
      </Show>
      <Show when={!props.disabled && addable().length}>
        <Select size="sm" aria-label={t('server-roles.add-exception')} placeholder={t('server-roles.add-exception')} value=""
          onChange={(value) => { if (value) add(value); }}
          options={addable().map((item) => ({ value: item.id, label: `${item.group}: ${item.label}`, description: item.description }))} />
      </Show>
    </div>
  );
}
