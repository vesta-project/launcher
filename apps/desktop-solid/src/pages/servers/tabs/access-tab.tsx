import { Badge, Button, Dialog, IconButton, Menu, MenuItem, SegmentedControl, Select, Switch as Toggle, TextField, toast } from '@vesta/ui';
import type { JSX } from '@solidjs/web';
import { For, Show, createEffect, createMemo, createSignal, onSettled, untrack } from 'solid-js';
import { transitionTo } from '../../../app/transition';
import { canManageHost, hostIdOf } from '../../../features/servers/host-model';
import { hostInfo, loadHostInfo, vestaHost } from '../../../features/servers/hosts-store';
import { Icon } from '../../../components/icon';
import { PlayerHead } from '../../../components/player-head';
import { SettingRow } from '../../../components/setting-row';
import { t } from '../../../localization';
import type { MessageId } from '../../../localization/messages';
import { gate } from '../../../features/servers/capabilities';
import { stableConnectionId } from '../../../features/servers/connection-id';
import { errorMessage, toServerError } from '../../../features/servers/errors';
import { age, newIntentId, roleLabel } from '../../../features/servers/model';
import { invalidateServerResources, prefetchServerResource, readServerResource, seedServerResource, useServerResource } from '../../../features/servers/resources';
import { accessSourcesResource, devicesResource, invitationsResource, rolesResource, usersResource } from '../../../features/servers/server-resources';
import { serverCommand, useServersClock } from '../../../features/servers/store';
import type { ServerCommandError, ServerSnapshot } from '../../../features/servers/native';
import type { AccessSources, Invitation, IssuedInvitation, RoleSummary, ServerDevice, ServerUser } from '../../../features/servers/native-manage';
import { Sensitive, ServerErrorNote } from '../parts';
import { SettingsColumns, SettingsPage, SettingsPanel } from '../settings-parts';
import { activeDevices, deviceNameProblem, groupAccess, invitableRoles, renamable, type AccessPerson } from '../../../features/servers/access-model';
import { IntentMemo } from '../../../features/servers/model';
import { defaultAccessResource, warmRoles } from '../../../features/servers/access-resources';
import { ExceptionsEditor, RolesView, assignableRoles, myRank, useRoleData } from './access-roles';
import { roleFailure, sameOverrides } from '../../../features/servers/roles-model';
import type { RoleOverride } from '../../../features/servers/native-manage';
import { DefaultAccessRows } from './default-access-panel';
import { clearSettingView, requestedSettingView } from '../../../features/servers/settings-focus';
import { AutoWhitelistRoles } from './auto-whitelist-roles';

type View = 'people' | 'roles' | 'invitations' | 'rules';

/** Owner remains a special grant, offered only for Microsoft-linked users below. */
const LOCAL_ONLY = new Set(['owner']);
/** Automatic sources may only hold public and pack roles. */
const SAFE_SOURCE_ROLES = ['public', 'player'];

export function AccessTab(props: { snapshot: ServerSnapshot }) {
  const can = (capability: string) => gate(props.snapshot.capabilities, capability) === 'allowed';
  const hostId = () => hostIdOf(props.snapshot);
  const [hostError, setHostError] = createSignal<ServerCommandError | null>(null, { name: 'server-access:host-error' });
  const readHost = async (host: string) => {
    setHostError(null);
    try { await loadHostInfo(host); }
    catch (reason) { setHostError(toServerError(reason)); }
  };
  onSettled(() => {
    const host = untrack(hostId);
    if (host && !hostInfo(host)) void readHost(host);
  });
  const views = (): { value: View; label: MessageId }[] => [
    // People and their devices are one view: devices sit under the person they belong to.
    ...(can('principals.view') || can('devices.revoke') ? [{ value: 'people' as const, label: 'servers.access.people' as MessageId }] : []),
    ...(can('roles.create') || can('roles.manage') ? [{ value: 'roles' as const, label: 'server-roles.tab' as MessageId }] : []),
    ...(can('invitations.create') ? [{ value: 'invitations' as const, label: 'servers.access.invitations' as MessageId }] : []),
    ...(can('access-sources.manage') ? [{ value: 'rules' as const, label: 'servers.access.rules' as MessageId }] : []),
  ];
  const canManageRoles = () => can('roles.create') || can('roles.manage');
  const roleData = useRoleData(() => props.snapshot, {
    catalog: canManageRoles,
    enabled: () => canManageRoles() || can('principals.view') || can('devices.revoke') || can('invitations.create'),
  });
  const openView = (next: View) => {
    setView(next);
    if (next === 'roles') warmRoles(props.snapshot, prefetchServerResource);
  };
  // The settings search can ask for a view (a Join rules row opens Join rules).
  const requested = () => { const wanted = requestedSettingView(); return views().some((entry) => entry.value === wanted) ? wanted as View : null; };
  const [view, setView] = createSignal<View>(untrack(() => requested() ?? views()[0]?.value ?? 'people'), { name: 'server-access:view' });
  createEffect(requested, (wanted) => { if (wanted) { openView(wanted); clearSettingView(); } }, { name: 'server-access:requested-view' });
  return (
    <SettingsPage>
      <Show when={views().length > 1}>
        <div data-vesta="server-settings-bar">
          <SegmentedControl size="md" aria-label={t('servers.tab.access')} value={view()} onChange={(value) => openView(value as View)}
            options={views().map((entry) => ({ value: entry.value, label: t(entry.label) }))} />
        </div>
      </Show>
      <Show when={view() === 'people'}><PeopleView snapshot={props.snapshot} roleData={roleData} /></Show>
      <Show when={view() === 'roles'}><RolesView snapshot={props.snapshot} data={roleData} /></Show>
      <Show when={view() === 'invitations'}><InvitationsView snapshot={props.snapshot} roleData={roleData} /></Show>
      <Show when={view() === 'rules'}>
        {/* Who gets in by default is a join rule, so it leads the Join rules panel. */}
        <RulesView snapshot={props.snapshot} defaultAccess={
          <Show when={hostId()}>
            {(host) => (
              <>
                <Show when={!hostInfo(host()) && hostError()}>
                  <ServerErrorNote error={hostError()} onRetry={() => void readHost(host())} />
                </Show>
                <Show when={hostInfo(host())?.capabilities.includes('public-access')}>
                  <DefaultAccessRows connectionId={props.snapshot.connection.id} hostId={host()} />
                </Show>
              </>
            )}
          </Show>
        } />
      </Show>
    </SettingsPage>
  );
}


/** Roles from the shared cache; an unavailable list offers nothing rather than guessing. */
function useRoles(data: ReturnType<typeof useRoleData>) {
  // The versioned list is what role edits write, so custom roles show up as soon as they're
  // saved; older Vesta Servers without it keep the plain list.
  const legacy = useServerResource(data.id, rolesResource, { enabled: () => data.view.error()?.code === 'unsupported' && !data.view.value() });
  return () => data.view.value()?.roles ?? legacy.value() ?? [];
}

/**
 * People with management roles first, each with their devices nested under them; pack users
 * (who only download the pack) folded into one group. Revoke and rename stay per device.
 */
function PeopleView(props: { snapshot: ServerSnapshot; roleData: ReturnType<typeof useRoleData> }) {
  const id = stableConnectionId(() => props.snapshot);
  const can = (capability: string) => gate(props.snapshot.capabilities, capability) === 'allowed';
  const roles = useRoles(props.roleData);
  const users = useServerResource(id, usersResource, { enabled: () => can('principals.view') });
  const devices = useServerResource(id, devicesResource, { enabled: () => can('devices.revoke') });
  const groups = createMemo(() => groupAccess(users.value(), devices.value()), { name: 'server-access:groups' });
  const [editing, setEditing] = createSignal<ServerUser | null>(null, { name: 'server-access:editing' });

  const [renaming, setRenaming] = createSignal<ServerDevice | null>(null, { name: 'server-access:renaming' });
  const [peopleView, setPeopleView] = createSignal('people', { name: 'server-access:people-view' });
  const packUsers = () => groups().packUsers;
  const showPack = () => packUsers().length > 0 && peopleView() === 'pack';
  const canManage = () => can('principals.manage') || can('roles.manage');
  const saved = (next: ServerUser) => seedServerResource(id(), usersResource, (users.value() ?? []).map((entry) => (entry.id === next.id ? next : entry)));
  const renamed = (device: ServerDevice, name: string) =>
    seedServerResource(id(), devicesResource, (devices.value() ?? []).map((entry) => (entry.id === device.id ? { ...entry, name } : entry)));
  const loaded = () => !!(users.value() || devices.value());
  // On a Vesta Server, devices belong to the whole machine and its owners are managed there.
  const hostId = () => hostIdOf(props.snapshot);
  const machine = () => { const id = hostId(); return id ? vestaHost(id)?.name ?? null : null; };
  const ownsMachine = () => { const id = hostId(); return !!id && canManageHost(hostInfo(id)?.role); };
  const Person = (row: { entry: AccessPerson }) => (
    <PersonRow snapshot={props.snapshot} person={row.entry} roles={roles()} canManage={canManage()} canRevoke={can('devices.revoke')} machine={machine()}
      allDevices={devices.value() ?? []} onRole={setEditing} onRevoke={target => {
        const connection = id();
        const previous = devices.value() ?? [];
        toast.undo({ title: t('servers.access.revoke-title', { name: target.name }), undoLabel: t('common.undo'),
          apply: () => seedServerResource(connection, devicesResource, previous.filter(item => item.id !== target.id)),
          rollback: () => invalidateServerResources(connection, [devicesResource.name, usersResource.name]),
          commit: async () => { await serverCommand(client => client.revokeDevice(connection, target.id, newIntentId())); invalidateServerResources(connection, [devicesResource.name, usersResource.name]); },
          onError: reason => toast.show({ title: t(errorMessage(reason)), tone: 'danger' }) });
      }} onRename={setRenaming} />
  );
  return (
    <>
      <SettingsColumns aside={
        <>
          <Show when={machine()}>
            {(name) => (
              <SettingsPanel title={t('servers.access.devices')} name="access-machine-devices"
                description={t('servers.access.machine-devices', { name: name() })}
                action={
                  <Show when={ownsMachine()}>
                    <Button size="sm" variant="ghost" icon={<Icon name="icons/content/monitor" />} onClick={() => transitionTo(`/servers/host/${hostId()}`)}>
                      {t('servers.access.manage-devices')}
                    </Button>
                  </Show>
                }
              />
            )}
          </Show>
        </>
      }>
        <SettingsPanel title={t('servers.access.people')} name="access-people"
          action={<Show when={packUsers().length}>
            <SegmentedControl size="sm" aria-label={t('servers.access.people')} value={showPack() ? 'pack' : 'people'} onChange={setPeopleView}
              options={[{ value: 'people', label: t('servers.access.people') }, { value: 'pack', label: t('servers.access.pack-users', { count: packUsers().length }) }]} />
          </Show>}>
          <ServerErrorNote error={users.error() ?? devices.error()} onRetry={() => { void users.refresh(); void devices.refresh(); }} />
          <Show when={loaded()} fallback={<Show when={!users.error() && !devices.error()}><p data-vesta="server-muted" class="server-panel-note">{t('servers.loading')}</p></Show>}>
            <div data-vesta="server-access-people">
              <Show when={showPack()} fallback={
                <>
                  <For each={groups().people} keyed={(entry) => entry.key}>{(entry) => <Person entry={entry()} />}</For>
                  <For each={groups().others} keyed={(entry) => entry.key}>{(entry) => <Person entry={entry()} />}</For>
                  <Show when={!groups().people.length && !groups().others.length}>
                    <p data-vesta="server-muted" class="server-panel-note">{t('servers.access.no-people')}</p>
                  </Show>
                </>
              }>
                <p data-vesta="server-muted" class="server-panel-note">
                  {t('servers.access.pack-users-help')} {t('servers.access.pack-users-summary', { count: packUsers().reduce((sum, entry) => sum + activeDevices(entry), 0) })}
                </p>
                <For each={packUsers()} keyed={(entry) => entry.key}>{(entry) => <Person entry={entry()} />}</For>
              </Show>
            </div>
          </Show>
        </SettingsPanel>
      </SettingsColumns>
      <Show when={editing()} keyed>
        {(user) => <RoleDialog snapshot={props.snapshot} roleData={props.roleData} user={user} roles={roles()} onClose={() => setEditing(null)} onSaved={saved} />}
      </Show>
      <Show when={renaming()} keyed>
        {(device) => <RenameDialog snapshot={props.snapshot} device={device} onClose={() => setRenaming(null)} onSaved={(name) => { renamed(device, name); setRenaming(null); }} />}
      </Show>

    </>
  );
}

/** One person: avatar, roles and role change, with their devices nested underneath. */
function PersonRow(props: {
  snapshot: ServerSnapshot; person: AccessPerson; roles: RoleSummary[]; canManage: boolean; canRevoke: boolean; allDevices: ServerDevice[];
  /** The Vesta Server's name when this server runs on one. */
  machine: string | null;
  onRole: (user: ServerUser) => void; onRevoke: (device: ServerDevice) => void; onRename: (device: ServerDevice) => void;
}) {
  const now = useServersClock();
  const user = () => props.person.user;
  /** Owners of the machine are owners everywhere on it: not demoted or removed from one server. */
  const machineOwner = () => (props.machine && user()?.machineOwner ? props.machine : null);
  const count = () => user()?.deviceCount ?? activeDevices(props.person);
  return (
    <div data-vesta="server-access-person" data-self={props.person.self ? '' : undefined}>
      <div data-vesta="setting-row">
        {/* Face, then who they are; what they can do and how many devices sit on the line below. */}
        <div data-vesta="server-person">
          <PlayerHead uuid={user()?.minecraftAccounts[0]?.uuid} name={props.person.name} size={40} />
          <div data-vesta="server-person-copy">
            <span data-vesta="server-person-name">
              {props.person.name || t('servers.access.unknown-person')}
              <Show when={props.person.self}><small>{t('servers.access.you')}</small></Show>
            </span>
            <span data-vesta="server-person-meta">
              <Show when={machineOwner()} fallback={
                <For each={user()?.roles ?? []}>{(entry) => <span data-rank={entry.role.rank >= 90 ? 'high' : undefined}>{entry.role.name}</span>}</For>
              }>
                {(name) => <span data-rank="high">{t('servers.access.machine-owner', { name: name() })}</span>}
              </Show>
              <Show when={user()?.overrides?.length}>{(exceptions) => <span>{t('server-roles.exceptions-count', { count: exceptions() })}</span>}</Show>
              <span>{t('servers.access.devices-count', { count: count() })}</span>
            </span>
          </div>
        </div>
        <Show when={user() && !machineOwner() && props.canManage && user()!.rank < myRank(props.snapshot, props.roles)}>
          <div data-vesta="setting-row-control">
            <Button size="sm" variant="outline" onClick={() => props.onRole(user()!)}>{t('servers.access.change-role')}</Button>
          </div>
        </Show>
      </div>
      <Show when={props.person.devices.length}>
        <ul data-vesta="server-access-devices" aria-label={t('servers.access.devices-of', { name: props.person.name })}>
          <For each={props.person.devices} keyed={(device) => device.id}>
            {(device) => {
              const canRename = () => renamable(device(), props.allDevices);
              const canRevoke = () => props.canRevoke && !device().current && !device().revoked;
              return <li data-revoked={device().revoked ? '' : undefined}>
                <Icon name="icons/content/monitor" size={14} />
                <div data-tip={device().id}>
                  <span>
                    {device().current && device().name === 'Vesta Launcher' ? t('servers.access.this-device') : device().name}
                    <Show when={device().current && device().name !== 'Vesta Launcher'}><Badge size="sm" variant="soft" tone="accent">{t('servers.access.this-device')}</Badge></Show>
                    <Show when={device().revoked}><Badge size="sm" variant="soft" tone="danger">{t('servers.access.revoked')}</Badge></Show>
                  </span>
                  <Show when={device().lastSeenAtMs}>
                    {(seen) => <small>{t('servers.seen', { time: t(age(seen(), now()).message, { count: age(seen(), now()).count }) })}</small>}
                  </Show>
                </div>
                <Show when={canRename() || canRevoke()}>
                  <Menu placement="bottom-end" trigger={(triggerProps) =>
                    <IconButton {...triggerProps} size="sm" variant="ghost" tooltip={false}
                      label={t('common.actions-for', { name: device().name })} icon={<Icon name="icons/content/ellipsis-v" />} />
                  }>
                    <Show when={canRename()}>
                      <MenuItem icon={<Icon name="icons/actions/edit" />} onSelect={() => props.onRename(device())}>
                        {t('servers.access.rename-device', { name: device().name })}
                      </MenuItem>
                    </Show>
                    <Show when={canRevoke()}>
                      <MenuItem tone="danger" onSelect={() => props.onRevoke(device())}>{t('servers.access.revoke')}</MenuItem>
                    </Show>
                  </Menu>
                </Show>
              </li>;
            }}
          </For>
        </ul>
      </Show>
    </div>
  );
}

function RenameDialog(props: { snapshot: ServerSnapshot; device: ServerDevice; onClose: () => void; onSaved: (name: string) => void }) {
  const [name, setName] = createSignal(untrack(() => props.device.name), { name: 'server-device:rename' });
  const [busy, setBusy] = createSignal(false, { name: 'server-device:rename-busy' });
  const [error, setError] = createSignal<ServerCommandError | null>(null, { name: 'server-device:rename-error' });
  const intents = new IntentMemo();
  const problem = () => deviceNameProblem(name());
  const save = async () => {
    if (problem()) return;
    const value = name().trim();
    setBusy(true); setError(null);
    const intentId = intents.idFor({ device: props.device.id, name: value });
    try {
      const result = await serverCommand((client) => client.renameDevice(props.snapshot.connection.id, props.device.id, value, intentId));
      intents.settle();
      props.onSaved(result.name);
    } catch (reason) {
      intents.settle(reason as ServerCommandError);
      setError(reason as ServerCommandError);
    } finally { setBusy(false); }
  };
  return (
    <Dialog closeLabel={t('nav.close')} open onOpenChange={(open) => { if (!open) props.onClose(); }} title={t('servers.access.rename-title')} size="sm"
      footer={<><Button variant="ghost" onClick={props.onClose}>{t('common.cancel')}</Button><Button tone="accent" disabled={busy() || !!problem() || name().trim() === props.device.name} onClick={() => void save()}>{t('servers.save')}</Button></>}>
      <TextField label={t('servers.access.device-name')} value={name()} onChange={setName} maxlength={64}
        error={problem() && problem() !== 'empty' ? t(problem() === 'long' ? 'servers.access.device-name-long' : 'servers.access.device-name-invalid') : undefined} />
      <ServerErrorNote error={error()} />
    </Dialog>
  );
}

/**
 * One person's role and, for people who manage roles, their exceptions on top of it. A role
 * change and exception edits save separately: changing the role clears exceptions on the server.
 */
function RoleDialog(props: { snapshot: ServerSnapshot; user: ServerUser; roles: RoleSummary[]; roleData: ReturnType<typeof useRoleData>; onClose: () => void; onSaved: (user: ServerUser) => void }) {
  const id = stableConnectionId(() => props.snapshot);
  const can = (capability: string) => gate(props.snapshot.capabilities, capability) === 'allowed';
  const canExceptions = () => can('roles.manage');
  // The person as last read; a 412 re-reads them and the draft stays on top.
  const [user, setUser] = createSignal(untrack(() => props.user), { name: 'server-role:user' });
  const assignable = () => assignableRoles(props.snapshot, props.roles, user());
  const current = () => user().roles.find((entry) => !LOCAL_ONLY.has(entry.role.id))?.role.id ?? '';
  const [choice, setChoice] = createSignal(untrack(current), { name: 'server-role:choice' });
  const [overrides, setOverrides] = createSignal<RoleOverride[]>(untrack(() => props.user.overrides ?? []), { name: 'server-role:overrides' });
  const [error, setError] = createSignal<ServerCommandError | null>(null, { name: 'server-role:error' });
  const [busy, setBusy] = createSignal(false, { name: 'server-role:busy' });
  const roleChanged = () => !!choice() && choice() !== current();
  const exceptionsChanged = () => !roleChanged() && !sameOverrides(overrides(), user().overrides ?? []);
  const role = () => props.roles.find((entry) => entry.id === current()) ?? user().roles[0]?.role ?? null;
  const save = async () => {
    if (busy() || !(roleChanged() || exceptionsChanged())) return;
    setBusy(true); setError(null);
    const connection = id();
    try {
      let next: ServerUser;
      if (roleChanged()) {
        const remove = user().roles.map((entry) => entry.role.id).filter((entry) => entry !== choice() && assignable().some((option) => option.id === entry));
        next = await serverCommand((client) => client.userRoles(connection, user().id, [choice()], remove, user().version, newIntentId()));
      } else {
        next = await serverCommand((client) => client.userOverrides(connection, user().id, overrides(), user().version, newIntentId()));
      }
      props.onSaved(next);
      props.onClose();
    } catch (reason) {
      const failure = reason as ServerCommandError;
      setError(failure);
      if (roleFailure(failure) === 'changed') {
        invalidateServerResources(connection, [usersResource.name]);
        const fresh = (await readServerResource(connection, usersResource).catch(() => null))?.find((entry) => entry.id === user().id);
        if (fresh) { setUser(fresh); props.onSaved(fresh); }
      }
    } finally { setBusy(false); }
  };
  const failureCopy = (failure: ServerCommandError) => {
    const kind = roleFailure(failure);
    return kind === 'changed' ? t('server-roles.changed') : kind === 'too-high' ? t('server-roles.too-high') : null;
  };
  return (
    <Dialog closeLabel={t('nav.close')} open dismissible={!busy()} onOpenChange={(open) => { if (!open && !busy()) props.onClose(); }}
      title={t('servers.access.role-title', { name: user().displayName })} size={canExceptions() ? 'md' : 'sm'}
      footer={<><Button variant="ghost" disabled={busy()} onClick={props.onClose}>{t('common.cancel')}</Button><Button tone="accent" disabled={busy() || !(roleChanged() || exceptionsChanged())} onClick={() => void save()}>{t('servers.save')}</Button></>}
    >
      <div data-vesta="server-role-editor">
        <Show when={can('principals.manage')} fallback={<p><strong>{role()?.name ?? ''}</strong></p>}>
          <Select label={t('server-roles.person-role')} value={choice()} onChange={setChoice} disabled={busy()} options={assignable().map((entry) => ({ value: entry.id, label: entry.name }))} />
          <p data-vesta="server-muted">{t('servers.access.role-help')}</p>
        </Show>
        <Show when={canExceptions()}>
          <section data-vesta="server-role-abilities" aria-label={t('server-roles.exceptions')}>
            <h4 data-vesta="backup-form-label">{t('server-roles.exceptions')}</h4>
            <p data-vesta="server-muted">{t('server-roles.exceptions-help')}</p>
            <Show when={roleChanged()} fallback={
              <Show when={current()} fallback={<p data-vesta="server-muted">{t('server-roles.exceptions-need-role')}</p>}>
                <Show when={props.roleData.abilities()} fallback={<ServerErrorNote error={props.roleData.catalog.error()} onRetry={() => void props.roleData.catalog.refresh()} />}>
                  {(list) => <ExceptionsEditor catalog={list()} role={role()} value={overrides()} disabled={busy()} holds={can} onChange={setOverrides} />}
                </Show>
              </Show>
            }>
              <p data-vesta="server-callout" data-tone="warning" role="status">{t('server-roles.exceptions-cleared')}</p>
            </Show>
          </section>
        </Show>
        <Show when={error()}>
          {(failure) => (
            <Show when={failureCopy(failure())} fallback={<ServerErrorNote error={failure()} onRetry={() => void save()} />}>
              {(copy) => <p data-vesta="server-callout" data-tone="warning" role="status">{copy()}</p>}
            </Show>
          )}
        </Show>
      </div>
    </Dialog>
  );
}

function InvitationsView(props: { snapshot: ServerSnapshot; roleData: ReturnType<typeof useRoleData> }) {
  const now = useServersClock();
  const id = stableConnectionId(() => props.snapshot);
  const roles = useRoles(props.roleData);
  const invitations = useServerResource(id, invitationsResource);
  const [creating, setCreating] = createSignal(false, { name: 'server-access:creating' });
  const reload = () => invalidateServerResources(id(), [invitationsResource.name]);
  const revoke = (invitation: Invitation) => {
    if (!invitation.id) return;
    const connection = id(), target = invitation.id, previous = invitations.value();
    toast.undo({ title: t('servers.access.revoke'), undoLabel: t('common.undo'),
      apply: () => { if (previous) seedServerResource(connection, invitationsResource, previous.filter(item => item.id !== target)); },
      rollback: () => invalidateServerResources(connection, [invitationsResource.name]),
      commit: async () => { await serverCommand(client => client.revokeInvitation(connection, target, newIntentId())); invalidateServerResources(connection, [invitationsResource.name]); },
      onError: reason => toast.show({ title: t(errorMessage(reason)), tone: 'danger' }) });
  };
  const unsupported = () => invitations.error()?.code === 'unsupported';
  return (
    <SettingsPanel
      title={t('servers.access.invitations')}

      name="access-invitations"
      action={<Show when={!unsupported()}><Button size="sm" tone="accent" icon={<Icon name="icons/actions/add" />} onClick={() => setCreating(true)}>{t('servers.access.invite')}</Button></Show>}
    >
      <Show when={!unsupported()} fallback={<p data-vesta="server-muted" class="server-panel-note">{t('servers.access.invitations-unsupported')}</p>}>
        <ServerErrorNote error={invitations.error()} onRetry={() => void invitations.refresh()} />
        <div data-vesta="settings-panel-body">
          <For each={invitations.value() ?? []} fallback={<Show when={invitations.value()}><p data-vesta="server-muted" class="server-panel-note">{t('servers.access.no-invitations')}</p></Show>}>
            {(invitation) => {
              const left = () => Math.max(0, Math.ceil((invitation.expiresAtMs - now()) / 60_000));
              return (
                <div data-vesta="setting-row">
                  <div data-vesta="setting-row-copy">
                    <span data-vesta="setting-row-label">{t('servers.access.invitation-for', { name: invitation.role.name })}</span>
                    <span data-vesta="setting-row-description" style={{ display: 'flex', gap: 'var(--vesta-space-2)', 'flex-wrap': 'wrap' }}>
                      <span>{t('servers.access.expires-in', { count: left() })}</span>
                      <Show when={invitation.createdBy}>{(who) => <span>{t('servers.access.created-by', { name: who() })}</span>}</Show>
                    </span>
                  </div>
                  <div data-vesta="setting-row-control">
                    <Button size="sm" variant="outline" tone="danger" disabled={!invitation.id} onClick={() => void revoke(invitation)}>{t('servers.access.revoke')}</Button>
                  </div>
                </div>
              );
            }}
          </For>
        </div>
      </Show>
      <Show when={creating()}>
        <InviteDialog snapshot={props.snapshot} roles={roles()} onClose={() => { setCreating(false); reload(); }} />
      </Show>
    </SettingsPanel>
  );
}

function InviteDialog(props: { snapshot: ServerSnapshot; roles: RoleSummary[]; onClose: () => void }) {
  const assignable = createMemo(
    () => invitableRoles(props.roles, myRank(props.snapshot, props.roles)),
    { name: 'server-invite:assignable' },
  );
  // Pack User is the everyday role (it was called Player on Vesta Server); the server accepts both.
  const [role, setRole] = createSignal('pack-user', { name: 'server-invite:role' });
  const selectedRole = () => (assignable().find((entry) => entry.id === role()) ?? assignable()[0])?.id;
  const [bulk, setBulk] = createSignal(false, { name: 'server-invite:bulk' });
  const [maxUses, setMaxUses] = createSignal('', { name: 'server-invite:max-uses' });
  const [minutes, setMinutes] = createSignal('30', { name: 'server-invite:minutes' });
  const [issued, setIssued] = createSignal<IssuedInvitation | null>(null, { name: 'server-invite:issued' });
  const [error, setError] = createSignal<ServerCommandError | null>(null, { name: 'server-invite:error' });
  const [busy, setBusy] = createSignal(false, { name: 'server-invite:busy' });
  const create = async () => {
    const grant = selectedRole();
    if (!grant) return;
    setBusy(true); setError(null);
    try { setIssued(await serverCommand((client) => client.createInvitation(props.snapshot.connection.id, grant, Number(minutes()), newIntentId(), bulk(), bulk() && maxUses() ? Number(maxUses()) : null))); }
    catch (reason) { setError(reason as ServerCommandError); }
    finally { setBusy(false); }
  };
  const copy = (value: string) => { void navigator.clipboard?.writeText(value); toast.show({ title: t('servers.copied'), tone: 'neutral' }); };
  return (
    <Dialog closeLabel={t('nav.close')} open onOpenChange={(open) => { if (!open) props.onClose(); }} title={t('servers.access.invite')} size="sm"
      footer={
        <Show when={!issued()} fallback={<Button tone="accent" onClick={props.onClose}>{t('servers.done')}</Button>}>
          <Button variant="ghost" onClick={props.onClose}>{t('common.cancel')}</Button>
          <Button tone="accent" disabled={busy() || assignable().length === 0 || (bulk() && !!maxUses() && (!Number.isSafeInteger(Number(maxUses())) || Number(maxUses()) < 1 || Number(maxUses()) > 4294967295))} onClick={() => void create()}>{t('servers.access.create-invite')}</Button>
        </Show>
      }
    >
      <Show
        when={issued()}
        fallback={
          <div data-vesta="server-invite-form">
            <Select label={t('servers.access.role')} value={selectedRole()} onChange={setRole} options={assignable().map((entry) => ({ value: entry.id, label: entry.name }))} />
            <Select label={t('servers.access.expiry')} value={minutes()} onChange={setMinutes}
              options={['10', '30', '60'].map((value) => ({ value, label: t('servers.access.expires-in', { count: Number(value) }) }))} />
            <SettingRow label={t('servers.access.bulk-invite')}>
              <Toggle aria-label={t('servers.access.bulk-invite')} checked={bulk()} onChange={setBulk} />
            </SettingRow>
            <Show when={bulk()}><TextField label={t('servers.access.max-uses')} value={maxUses()} onChange={setMaxUses} type="number" min="1" /></Show>
          </div>
        }
      >
        {(invite) => (
          <div data-vesta="server-invite-result">
            <p>{t(bulk() ? 'servers.access.invite-many' : 'servers.access.invite-once')}</p>
            <Show when={invite().pairingLink}>
              {(link) => (
                <div data-vesta="server-invite-value">
                  <span>{t('servers.access.pairing-link')}</span>
                  <code><Sensitive label={t('servers.access.pairing-link')}>{link()}</Sensitive></code>
                  <IconButton size="sm" variant="ghost" label={t('servers.copy')} icon={<Icon name="icons/actions/copy" />} onClick={() => copy(link())} />
                </div>
              )}
            </Show>
            <div data-vesta="server-invite-value">
              <span>{t('servers.sign-in.code-label')}</span>
              <code><Sensitive label={t('servers.sign-in.code-label')}>{invite().code}</Sensitive></code>
              <IconButton size="sm" variant="ghost" label={t('servers.copy')} icon={<Icon name="icons/actions/copy" />} onClick={() => copy(invite().code)} />
            </div>
          </div>
        )}
      </Show>
      <ServerErrorNote error={error()} />
    </Dialog>
  );
}

const sourceRows: { key: 'anonymous' | 'newUser' | 'whitelist' | 'password'; label: MessageId; help: MessageId }[] = [
  { key: 'anonymous', label: 'servers.access.rule-anonymous', help: 'servers.access.rule-anonymous-help' },
  { key: 'newUser', label: 'servers.access.rule-new-user', help: 'servers.access.rule-new-user-help' },
  { key: 'whitelist', label: 'servers.access.rule-whitelist', help: 'servers.access.rule-whitelist-help' },
  { key: 'password', label: 'servers.access.rule-password', help: 'servers.access.rule-password-help' },
];

function RulesView(props: { snapshot: ServerSnapshot; defaultAccess?: JSX.Element }) {
  const id = stableConnectionId(() => props.snapshot);
  const hosted = () => !!hostIdOf(props.snapshot);
  const whitelistLabel = () => t(hosted() ? 'servers.access.sync-whitelist-owners' : 'servers.access.sync-whitelist');
  /** Newer Vesta Servers whitelist chosen roles, which replaces the owners-only switch. */
  const byRole = () => sources.value()?.autoWhitelistRoles !== undefined;
  const sources = useServerResource(id, accessSourcesResource);
  const [busy, setBusy] = createSignal(false, { name: 'server-access:sources-busy' });
  const update = async (patch: Partial<Omit<AccessSources, 'version'>>) => {
    const current = sources.value();
    if (!current || busy()) return;
    const connection = id();
    setBusy(true);
    try {
      const next = await serverCommand((client) => client.updateAccessSources(connection, patch, current.version, newIntentId()));
      seedServerResource(connection, accessSourcesResource, next);
      if (hosted()) invalidateServerResources(connection, [defaultAccessResource.name]);
    }
    catch (reason) {
      toast.show({ title: t(errorMessage(reason)), tone: 'danger' });
      if ((reason as ServerCommandError).code === 'stale_target') void sources.refresh();
    } finally { setBusy(false); }
  };
  return (
    <SettingsPanel title={t('servers.access.rules')} name="access-rules">
      {props.defaultAccess}
      <ServerErrorNote error={sources.error()} onRetry={() => void sources.refresh()} />
      <Show when={sources.value()}>
        {(current) => (
          <div data-vesta="settings-panel-body">
            <Show when={byRole()}>
              <AutoWhitelistRoles snapshot={props.snapshot} sources={current()} />
            </Show>
            <Show when={!hosted()}>
              <SettingRow label={t('servers.access.rule-whitelist-sync')} description={t('servers.access.rule-whitelist-sync-help')}>
                <Toggle size="sm" aria-label={t('servers.access.rule-whitelist-sync')} disabled={busy()} checked={current().whitelistEnabled} onChange={(value: boolean) => void update({ whitelistEnabled: value })} />
              </SettingRow>
            </Show>
            {/* "Add Vesta players to the whitelist" is part of Auto whitelist by role on Vesta Servers
                that have it: the role picker is the one control. Older ones keep the plain switch. */}
            <Show when={!byRole()}>
              <SettingRow label={whitelistLabel()} description={t(hosted() ? 'servers.access.sync-whitelist-owners-help' : 'servers.access.sync-whitelist-help')}>
                <Toggle size="sm" aria-label={whitelistLabel()} disabled={busy()} checked={current().syncWhitelist ?? false} onChange={(value: boolean) => void update({ syncWhitelist: value })} />
              </SettingRow>
            </Show>
            <Show when={!hosted()}>
              <For each={sourceRows}>
                {(row) => (
                  <SettingRow label={t(row.label)} description={t(row.help)}>
                    <Select size="sm" aria-label={t(row.label)} disabled={busy()} value={current()[row.key]} onChange={(value) => void update({ [row.key]: value })}
                      options={SAFE_SOURCE_ROLES.map((role) => ({ value: role, label: roleLabel(role) }))} />
                  </SettingRow>
                )}
              </For>
            </Show>
          </div>
        )}
      </Show>
    </SettingsPanel>
  );
}
