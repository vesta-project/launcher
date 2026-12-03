// `/servers/host/<hostId>/access`: who can do what on the whole Host. People with their Host
// abilities and their role on each server, and the role presets kept on the Host. Owners can do
// everything and are shown but not changed here. What the viewer can't do is hidden or disabled.
import { Badge, Button, Checkbox, Dialog, Select, Skeleton, toast } from '@vesta/ui';
import { For, Show, createMemo, createSignal, onSettled, untrack } from 'solid-js';
import { Board } from '../../components/board';
import { Icon } from '../../components/icon';
import { transitionTo } from '../../app/transition';
import { t } from '../../localization';
import type { MessageId } from '../../localization/messages';
import { toServerError } from '../../features/servers/errors';
import { hostAbilityBlock, hostAccessFailure, hostAccessViews, isHostOwner, orderPeople } from '../../features/servers/host-access-model';
import { hostCommand, hostInfo, hostServers, loadHostInfo, vestaHost } from '../../features/servers/hosts-store';
import { hostConnectionId, type HostMembership, type HostPerson } from '../../features/servers/native-hosts';
import type { RoleCapabilityInfo, RoleSummary } from '../../features/servers/native-manage';
import type { ConnectionId, ServerCommandError } from '../../features/servers/native';
import { newIntentId } from '../../features/servers/model';
import { serverLoadingSince, invalidateServerResources, peekServerResource, readServerResource, seedServerResource, useServerResource } from '../../features/servers/resources';
import { ROLE_RESOURCES } from '../../features/servers/server-resources';
import {
  HOST_ACCESS_RESOURCES, hostCatalogResource, hostKey, hostMembershipsResource, hostPeopleResource, rolesViewResource, versionTag, warmRemembered,
} from '../../features/servers/access-resources';
import { draftGrants, hostCatalog, roleFailure, sortRoles } from '../../features/servers/roles-model';
import { serverSnapshot } from '../../features/servers/store';
import { Card as Panel } from '../settings/parts';
import { HostReadWait, ServerErrorNote } from './parts';
import { SettingsColumns } from './settings-parts';
import { PresetsPanel } from './host-presets';
import { myRank } from './tabs/access-roles';
import '../library/instance/settings-tab.css';
import './vesta-server.css';
import './host-access.css';

const isOwner = isHostOwner;
/** The "No role" choice; role ids are never this. */
const NO_ROLE = '~none';
const failureText = (reason: unknown) => t(hostAccessFailure(reason));

/** What the signed-in account may do here, from GET /v1/host. */
function useHostAbilities(hostId: () => string) {
  const info = () => hostInfo(hostId());
  const owner = () => isHostOwner(info());
  const mine = () => info()?.hostCapabilities ?? [];
  const has = (ability: string) => owner() || mine().includes(ability);
  const views = () => hostAccessViews(owner(), mine());
  return { info, owner, mine, has, views };
}

export function HostAccessPage(props: { hostId: string }) {
  const host = () => vestaHost(props.hostId);
  const abilities = useHostAbilities(() => props.hostId);
  onSettled(() => { if (!hostInfo(props.hostId)) loadHostInfo(props.hostId).catch(() => undefined); });
  const supported = () => abilities.info()?.capabilities.includes('host-access') ?? true;
  const canPeople = () => abilities.views().people;
  const canPresets = () => abilities.views().presets;
  return (
    <Board class="servers-board">
      <div data-vesta="vesta-host" data-vesta-host-access>
        <header data-vesta="vesta-host-header">
          <Button size="sm" variant="ghost" icon={<Icon name="icons/navigation/arrow-back" />} onClick={() => transitionTo(`/servers/host/${props.hostId}`)}>
            {t('host-access.back', { machine: host()?.name ?? '' })}
          </Button>
          <div><h1>{t('host-access.title')}</h1></div>
        </header>
        <HostReadWait since={serverLoadingSince(hostKey(props.hostId))} />
        <Show when={abilities.info()} fallback={<Skeleton height={160} radius={0} />}>
          <Show when={supported()} fallback={<p data-vesta="server-muted" class="server-panel-note">{t('host-access.unsupported')}</p>}>
            <Show when={canPeople() || canPresets()} fallback={<p data-vesta="server-muted" class="server-panel-note">{t('host-access.no-access')}</p>}>
              <SettingsColumns aside={<Show when={canPresets()}><PresetsPanel hostId={props.hostId} owner={abilities.owner()} /></Show>}>
                <Show when={canPeople()}><PeoplePanel hostId={props.hostId} /></Show>
              </SettingsColumns>
            </Show>
          </Show>
        </Show>
      </div>
    </Board>
  );
}

// -------------------------------------------------------------------- people

function PeoplePanel(props: { hostId: string }) {
  const key = () => hostKey(props.hostId);
  const abilities = useHostAbilities(() => props.hostId);
  const people = useServerResource(key, hostPeopleResource);
  const catalog = useServerResource(key, hostCatalogResource);
  const self = () => vestaHost(props.hostId)?.accountId;
  const sorted = createMemo(() => orderPeople(people.value()?.people ?? []), { name: 'host-access:people' });
  const [open, setOpen] = createSignal<string | null>(null, { name: 'host-access:open' });
  const opened = () => sorted().find((person) => person.accountId === open()) ?? null;
  return (
    <Panel title={t('host-access.people')} description={t('host-access.people-help')}>
      <Show when={!people.value()}><ServerErrorNote error={people.error()} onRetry={() => void people.refresh()} /></Show>
      <Show when={people.value()} fallback={<Show when={!people.error()}><Skeleton height={120} radius={0} /></Show>}>
        <ul data-vesta="host-access-people">
          <For each={sorted()} keyed={(person) => person.accountId} fallback={<p data-vesta="server-muted" class="server-panel-note">{t('host-access.empty')}</p>}>
            {(person) => (
              <li data-owner={isOwner(person()) ? '' : undefined}>
                <span data-vesta="host-access-avatar" aria-hidden="true">{(person().name ?? '?').slice(0, 1).toUpperCase()}</span>
                <div data-vesta="host-access-person">
                  <span data-vesta="setting-row-label">
                    {person().name ?? t('host-access.no-name')}
                    <Show when={person().accountId === self()}><small>{t('host-access.you')}</small></Show>
                  </span>
                  <span data-vesta="server-person-meta">
                    <Show when={isOwner(person())} fallback={<span>{t('host-access.host-count', { count: person().capabilities.length })}</span>}>
                      <span data-rank="high">{t(person().role === 'primary_owner' ? 'host-access.primary-owner' : 'host-access.owner')}</span>
                    </Show>
                  </span>
                </div>
                <Button size="sm" variant="outline" onClick={() => setOpen(person().accountId)}>
                  {t(isOwner(person()) || person().accountId === self() ? 'host-access.view' : 'host-access.change')}
                </Button>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show when={opened()} keyed>
        {(person) => (
          <PersonDialog hostId={props.hostId} person={person} self={person.accountId === self()} catalog={hostCatalog(catalog.value() ?? [])}
            callerOwner={abilities.owner()} holds={abilities.has} onClose={() => setOpen(null)} />
        )}
      </Show>
    </Panel>
  );
}

/** One person: their Host abilities, then their role on each server. */
function PersonDialog(props: {
  hostId: string; person: HostPerson; self: boolean; catalog: RoleCapabilityInfo[]; callerOwner: boolean; holds: (ability: string) => boolean; onClose: () => void;
}) {
  const key = () => hostKey(props.hostId);
  const owner = () => isOwner(props.person);
  const canAbilities = () => props.holds('host.access.manage') && !owner() && !props.self;
  const canRoles = () => props.holds('host.memberships.manage');
  const [selected, setSelected] = createSignal(new Set(untrack(() => props.person.capabilities)), { name: 'host-access:abilities' });
  const [busy, setBusy] = createSignal(false, { name: 'host-access:busy' });
  const [error, setError] = createSignal<ServerCommandError | null>(null, { name: 'host-access:error' });
  const block = (item: RoleCapabilityInfo): MessageId | null => hostAbilityBlock(item, props.callerOwner, props.holds);
  const editable = (item: RoleCapabilityInfo) => canAbilities() && block(item) === null;
  const dirty = () => [...selected()].sort().join() !== [...props.person.capabilities].sort().join();
  const save = async () => {
    if (busy() || !dirty()) return;
    setBusy(true); setError(null);
    try {
      const people = await readServerResource(key(), hostPeopleResource);
      const capabilities = draftGrants(selected(), props.catalog).map((grant) => grant.capability);
      const result = await hostCommand((client) => client.setPersonCapabilities(props.hostId, props.person.accountId, capabilities, people.version, newIntentId()));
      seedServerResource(key(), hostPeopleResource, { version: result.version, people: people.people.map((entry) => (entry.accountId === result.person.accountId ? result.person : entry)) });
      invalidateServerResources(key(), HOST_ACCESS_RESOURCES.filter((name) => name !== hostPeopleResource.name));
      toast.show({ title: t('host-access.saved'), tone: 'success' });
    } catch (reason) {
      setError(toServerError(reason));
      if (roleFailure(toServerError(reason)) === 'changed') invalidateServerResources(key(), [...HOST_ACCESS_RESOURCES]);
    } finally { setBusy(false); }
  };
  return (
    <Dialog closeLabel={t('nav.close')} open size="md" dismissible={!busy()} onOpenChange={(open) => { if (!open && !busy()) props.onClose(); }}
      title={props.person.name ?? t('host-access.no-name')}
      description={owner() ? t('host-access.owner-note') : undefined}
      footer={<>
        <Button variant="ghost" disabled={busy()} onClick={props.onClose}>{t('server-roles.close')}</Button>
        <Show when={canAbilities()}>
          <Button tone="accent" disabled={busy() || !dirty()} onClick={() => void save()}>{t('servers.save')}</Button>
        </Show>
      </>}>
      <div data-vesta="host-access-dialog">
        <Show when={!owner()}>
          <section data-vesta="host-access-servers" aria-label={t('host-access.host-abilities')}>
            <header>
              <h4>{t('host-access.host-abilities')}</h4>
              <p>{t('host-access.host-abilities-help')}</p>
            </header>
            <Show when={canAbilities()} fallback={
              // Read only: just what they have, in words.
              <p>{props.catalog.filter((item) => props.person.capabilities.includes(item.id)).map((item) => item.label).join(', ') || t('host-access.host-count', { count: 0 })}</p>
            }>
            <div data-vesta="server-role-items">
              <For each={props.catalog} keyed={(item) => item.id}>
                {(item) => (
                  <Checkbox size="sm" label={item().label}
                    description={canAbilities() && block(item()) ? <><span>{item().description}</span><span data-vesta="server-role-block"><Icon name="icons/security/lock" size={12} />{t(block(item())!)}</span></> : item().description}
                    checked={selected().has(item().id)} disabled={!editable(item()) || busy()}
                    onChange={(on) => { const next = new Set(selected()); if (on) next.add(item().id); else next.delete(item().id); setSelected(next); }} />
                )}
              </For>
            </div>
            </Show>
            <Show when={error()}>{(failure) => <p data-vesta="server-callout" data-tone="warning" role="status">{failureText(failure())}</p>}</Show>
          </section>
        </Show>
        <Show when={canRoles()}>
          <Memberships hostId={props.hostId} person={props.person} />
        </Show>
      </div>
    </Dialog>
  );
}

/** The person's role on each server you can manage. A change saves at once, with Undo. */
function Memberships(props: { hostId: string; person: HostPerson }) {
  const key = () => hostKey(props.hostId);
  const rows = useServerResource(key, hostMembershipsResource, { args: () => props.person.accountId });
  const owner = () => isOwner(props.person);
  // An owner's note is the dialog's description already; here it would only say it again.
  return (
    <section data-vesta="host-access-servers" aria-label={t('host-access.servers')}>
      <header>
        <h4>{t('host-access.servers')}</h4>
        <Show when={!owner()}><p>{t('host-access.servers-help')}</p></Show>
      </header>
      <Show when={!rows.value()}><ServerErrorNote error={rows.error()} onRetry={() => void rows.refresh()} /></Show>
      <Show when={rows.value()} fallback={<Show when={!rows.error()}><Skeleton height={80} radius={0} /></Show>}>
        {(value) => (
          <div data-vesta="host-access-memberships">
            <For each={value().memberships} keyed={(row) => row.serverId}>
              {(row) => <MembershipRow hostId={props.hostId} person={props.person} row={row()} />}
            </For>
          </div>
        )}
      </Show>
    </section>
  );
}

function MembershipRow(props: { hostId: string; person: HostPerson; row: HostMembership }) {
  const key = () => hostKey(props.hostId);
  const connection = () => hostConnectionId({ hostId: props.hostId, serverId: props.row.serverId }) as ConnectionId;
  const snapshot = () => serverSnapshot(connection());
  const [visible, setVisible] = createSignal(false, { name: 'host-membership:visible' });
  let rowElement: HTMLDivElement | undefined;
  onSettled(() => {
    if (!rowElement || typeof IntersectionObserver === 'undefined') { setVisible(true); return; }
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      warmRoleList();
      observer.disconnect();
    });
    observer.observe(rowElement);
    return () => observer.disconnect();
  });
  const view = useServerResource(connection, rolesViewResource, { enabled: () => visible() && !!snapshot() && !props.row.inherited });
  const warmRoleList = () => {
    const current = snapshot();
    if (current && !props.row.inherited) warmRemembered(connection(), rolesViewResource, versionTag(current));
    setVisible(true);
  };
  const off = () => hostServers(props.hostId).find((server) => server.serverId === props.row.serverId)?.state === 'disabled';
  const roles = (): RoleSummary[] => view.value()?.roles ?? [];
  // Roles you could give there: below your own rank, never Owner, Administrator for owners only.
  const options = () => {
    const current = snapshot();
    const rank = current ? myRank(current, roles()) : 0;
    const ownerThere = (current?.capabilities.roles ?? []).includes('owner');
    const list = sortRoles(roles()).filter((role) => role.id !== 'owner' && (role.rank < rank || (ownerThere && role.id === 'administrator')));
    const known = props.row.roleId && !list.some((role) => role.id === props.row.roleId)
      ? [{ value: props.row.roleId, label: roles().find((role) => role.id === props.row.roleId)?.name ?? props.row.roleId, disabled: true }] : [];
    return [{ value: NO_ROLE, label: t('host-access.no-role') }, ...known, ...list.map((role) => ({ value: role.id, label: role.name }))];
  };
  const name = (roleId: string | null) => (roleId ? roles().find((role) => role.id === roleId)?.name ?? roleId : t('host-access.no-role'));
  const change = (next: string) => {
    const to = next === NO_ROLE ? null : next;
    if (to === props.row.roleId) return;
    const before = props.row.roleId;
    const person = props.person.name ?? t('host-access.no-name');
    const current = rows();
    if (!current) return;
    const swap = (roleId: string | null) => ({ ...current, memberships: current.memberships.map((row) => (row.serverId === props.row.serverId ? { ...row, roleId } : row)) });
    toast.undo({
      title: to ? t('host-access.role-set', { name: person, value: name(to), server: props.row.name }) : t('host-access.role-cleared', { name: person, server: props.row.name }),
      undoLabel: t('common.undo'),
      apply: () => seedServerResource(key(), hostMembershipsResource, swap(to), props.person.accountId),
      rollback: () => seedServerResource(key(), hostMembershipsResource, swap(before), props.person.accountId),
      commit: async () => {
        const people = await readServerResource(key(), hostPeopleResource);
        await hostCommand((client) => client.setPersonMembership(props.hostId, props.person.accountId, props.row.serverId, to, people.version, newIntentId()));
        invalidateServerResources(key(), [...HOST_ACCESS_RESOURCES]);
        if (snapshot()) invalidateServerResources(connection(), [...ROLE_RESOURCES]);
      },
      onError: (reason) => {
        invalidateServerResources(key(), [...HOST_ACCESS_RESOURCES]);
        toast.show({ title: failureText(reason), tone: 'danger' });
      },
    });
  };
  /** The list this row came from, as the cache holds it now. */
  const rows = () => peekServerResource(key(), hostMembershipsResource, props.person.accountId);
  return (
    <div data-vesta="host-access-membership" ref={(element) => { rowElement = element; }} onPointerEnter={warmRoleList}>
      <span data-vesta="host-access-membership-name">
        <span>{props.row.name}</span>
        <Show when={off()}><Badge size="sm" variant="soft" tone="neutral">{t('host-access.server-off')}</Badge></Show>
      </span>
      <Show when={!props.row.inherited} fallback={<span data-vesta="host-access-membership-role">{t('host-access.owner')}</span>}>
        <Select size="sm" aria-label={t('host-access.role-on', { server: props.row.name })} value={props.row.roleId ?? NO_ROLE} disabled={!snapshot() || !view.value()}
          onChange={change} options={options()} />
      </Show>
    </div>
  );
}
