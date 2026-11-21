// Access > Roles: presets and custom roles, the role editor, deleting a role (moving its
// people first when it is in use), and the exceptions one person has on top of their role.
import { Badge, Button, Checkbox, Dialog, IconButton, Menu, MenuItem, SegmentedControl, Select, Skeleton, TextField, toast } from '@vesta/ui';
import { For, Show, createMemo, createSignal, untrack } from 'solid-js';
import { Icon } from '../../../components/icon';
import { t } from '../../../localization';
import type { MessageId } from '../../../localization/messages';
import { gate, roleKey } from '../../../features/servers/capabilities';
import { stableConnectionId } from '../../../features/servers/connection-id';
import { errorMessage } from '../../../features/servers/errors';
import { newIntentId } from '../../../features/servers/model';
import { invalidateServerResources, readServerResource, seedServerResource, useServerResource } from '../../../features/servers/resources';
import { ROLE_RESOURCES, roleCatalogResource, rolesViewResource, usersResource } from '../../../features/servers/server-resources';
import { serverCommand } from '../../../features/servers/store';
import type { ServerCommandError, ServerSnapshot } from '../../../features/servers/native';
import type { RoleCapabilityInfo, RoleDraft, RoleOverride, RoleSummary, ServerUser } from '../../../features/servers/native-manage';
import {
  draftGrants, duplicateDraft, effectiveGrant, exceptionGroups, grantBlock, grantSet, groupCatalog, groupState, groupToggleTarget, overrideFor,
  rankChoiceFor, rankChoices, roleFailure, rolePatch, roleProblems, roleUsage, setOverride, sortRoles, toggleGroup,
  type GrantBlock, type RankChoice, type RoleProblem,
} from '../../../features/servers/roles-model';
import { ServerErrorNote } from '../parts';
import { SettingsPanel } from '../settings-parts';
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

export const placeLabel = (choice: RankChoice) =>
  choice.above && choice.below ? t('server-roles.place-between', { name: choice.above, value: choice.below })
    : choice.above ? t('server-roles.place-top', { name: choice.above })
      : t('server-roles.place-bottom', { value: choice.below ?? '' });

/** What a failed role write means for the person, in their words. */
const failureText = (error: ServerCommandError) => {
  const kind = roleFailure(error);
  return kind === 'changed' ? t('server-roles.changed') : kind === 'too-high' ? t('server-roles.too-high') : t(errorMessage(error));
};

type Editing = { mode: 'new'; draft: RoleDraft } | { mode: 'edit'; role: RoleSummary };

/** Every role on the server, presets first in rank order, with who has each. */
export function RolesView(props: { snapshot: ServerSnapshot }) {
  const id = stableConnectionId(() => props.snapshot);
  const can = (capability: string) => gate(props.snapshot.capabilities, capability) === 'allowed';
  const view = useServerResource(id, rolesViewResource);
  const catalog = useServerResource(id, roleCatalogResource);
  const users = useServerResource(id, usersResource, { enabled: () => can('principals.view') });
  const roles = () => view.value()?.roles ?? [];
  const sorted = createMemo(() => sortRoles(roles()), { name: 'server-roles:sorted' });
  const ceiling = () => myRank(props.snapshot, roles());
  const canCreate = () => can('roles.create');
  const canEdit = (role: RoleSummary) => !role.builtin && (can('roles.create') || can('roles.manage')) && role.rank < ceiling();
  const grantable = (capability: string) => {
    const item = catalog.value()?.find((entry) => entry.id === capability);
    return !!item && grantBlock(item, can) === null;
  };
  const [editing, setEditing] = createSignal<Editing | null>(null, { name: 'server-roles:editing' });
  const [moving, setMoving] = createSignal<RoleSummary | null>(null, { name: 'server-roles:moving' });
  const usage = (role: RoleSummary) => roleUsage(users.value() ?? [], role.id);
  const duplicate = (role: RoleSummary) =>
    setEditing({ mode: 'new', draft: duplicateDraft(role, roles(), ceiling(), grantable, t('server-roles.copy-word')) });
  const create = () => setEditing({ mode: 'new', draft: { name: '', rank: rankChoices(roles(), null, ceiling())[0]?.rank ?? 1, capabilities: [] } });

  const remove = (role: RoleSummary) => {
    if (usage(role) > 0) { setMoving(role); return; }
    const connection = id();
    const before = view.value();
    if (!before) return;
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

  return (
    <SettingsPanel title={t('server-roles.title')} name="access-roles" description={t('server-roles.help')}
      action={<Show when={canCreate() && view.value()}>
        <Button size="sm" tone="accent" icon={<Icon name="icons/actions/add" />} disabled={!rankChoices(roles(), null, ceiling()).length || !catalog.value()} onClick={create}>
          {t('server-roles.new')}
        </Button>
      </Show>}>
      <Show when={view.error()?.code !== 'unsupported'} fallback={<p data-vesta="server-muted" class="server-panel-note">{t('server-roles.unsupported')}</p>}>
        <ServerErrorNote error={view.error()} onRetry={() => void view.refresh()} />
        <Show when={view.value()} fallback={<Show when={!view.error()}><Skeleton height={160} radius={0} /></Show>}>
          <div data-vesta="server-roles">
            <For each={sorted()} keyed={(role) => role.id} fallback={<p data-vesta="server-muted" class="server-panel-note">{t('server-roles.empty')}</p>}>
              {(role) => (
                <div data-vesta="setting-row" data-server-role={role().id}>
                  <div data-vesta="setting-row-copy">
                    <span data-vesta="setting-row-label">
                      {role().name}
                      <Show when={role().builtin}>
                        <Badge size="sm" variant="soft" tone="neutral" icon={<Icon name="icons/security/lock" size={11} />}>{t('server-roles.preset')}</Badge>
                      </Show>
                    </span>
                    <span data-vesta="server-person-meta">
                      <span>{t('server-roles.abilities', { count: role().capabilities.length })}</span>
                      <Show when={users.value()}><span>{t('server-roles.people', { count: usage(role()) })}</span></Show>
                    </span>
                  </div>
                  <div data-vesta="setting-row-control">
                    <Button size="sm" variant="outline" disabled={!catalog.value()} onClick={() => setEditing({ mode: 'edit', role: role() })}>
                      {t(canEdit(role()) ? 'server-roles.edit' : 'server-roles.view')}
                    </Button>
                    <Show when={canCreate() || canEdit(role())}>
                      <Menu placement="bottom-end" trigger={(trigger) =>
                        <IconButton {...trigger} size="sm" variant="ghost" tooltip={false} label={t('server-roles.actions', { name: role().name })} icon={<Icon name="icons/content/ellipsis-v" />} />
                      }>
                        <Show when={canCreate()}>
                          <MenuItem icon={<Icon name="icons/actions/duplicate" />} disabled={!catalog.value() || !rankChoices(roles(), null, ceiling()).length} onSelect={() => duplicate(role())}>
                            {t('server-roles.duplicate')}
                          </MenuItem>
                        </Show>
                        <Show when={canEdit(role())}>
                          <MenuItem tone="danger" icon={<Icon name="icons/actions/delete" />} onSelect={() => remove(role())}>{t('server-roles.delete')}</MenuItem>
                        </Show>
                      </Menu>
                    </Show>
                  </div>
                </div>
              )}
            </For>
          </div>
        </Show>
      </Show>
      <Show when={editing()} keyed>
        {(target) => (
          <RoleEditor snapshot={props.snapshot} target={target} catalog={catalog.value() ?? []} people={target.mode === 'edit' && users.value() ? usage(target.role) : null}
            readOnly={target.mode === 'edit' && !canEdit(target.role)} canDuplicate={canCreate() && rankChoices(roles(), null, ceiling()).length > 0}
            onDuplicate={(role) => duplicate(role)} onClose={() => setEditing(null)} />
        )}
      </Show>
      <Show when={moving()} keyed>
        {(role) => <ReassignDialog snapshot={props.snapshot} role={role} roles={roles()} users={users.value() ?? []} onClose={() => setMoving(null)} />}
      </Show>
    </SettingsPanel>
  );
}

/**
 * Name, place and abilities of one role. A preset (or a role above your own) opens read-only
 * with Duplicate as the way to start a role like it.
 */
function RoleEditor(props: {
  snapshot: ServerSnapshot; target: Editing; catalog: RoleCapabilityInfo[]; people: number | null; readOnly: boolean; canDuplicate: boolean;
  onDuplicate: (role: RoleSummary) => void; onClose: () => void;
}) {
  const id = stableConnectionId(() => props.snapshot);
  const view = useServerResource(id, rolesViewResource);
  const can = (capability: string) => gate(props.snapshot.capabilities, capability) === 'allowed';
  const start = untrack(() => (props.target.mode === 'new' ? props.target.draft : { name: props.target.role.name, rank: props.target.role.rank, capabilities: props.target.role.capabilities.map((grant) => ({ capability: grant.capability, scope: '*' as const })) }));
  const editingId = untrack(() => (props.target.mode === 'edit' ? props.target.role.id : null));
  const [name, setName] = createSignal(start.name, { name: 'server-role-editor:name' });
  const [rank, setRank] = createSignal(start.rank, { name: 'server-role-editor:rank' });
  const [selected, setSelected] = createSignal<Set<string>>(new Set(start.capabilities.map((grant) => grant.capability)), { name: 'server-role-editor:selected' });
  const [busy, setBusy] = createSignal(false, { name: 'server-role-editor:busy' });
  const [error, setError] = createSignal<ServerCommandError | null>(null, { name: 'server-role-editor:error' });
  const roles = () => view.value()?.roles ?? [];
  const ceiling = () => myRank(props.snapshot, roles());
  const choices = createMemo(() => rankChoices(roles(), editingId, ceiling(), untrack(() => (props.target.mode === 'edit' ? props.target.role.rank : undefined))), { name: 'server-role-editor:choices' });
  const place = () => rankChoiceFor(choices(), rank());
  const groups = createMemo(() => groupCatalog(props.catalog), { name: 'server-role-editor:groups' });
  const original = untrack(() => (props.target.mode === 'edit' ? grantSet(props.target.role) : new Set<string>()));
  const block = (item: RoleCapabilityInfo): GrantBlock => (props.readOnly ? null : grantBlock(item, can));
  // A blocked row can't change: one the role already has stays checked, so editing other
  // rows never asks the server to drop or add something you can't give.
  const editable = (capability: string) => {
    const item = props.catalog.find((entry) => entry.id === capability);
    return !props.readOnly && !!item && grantBlock(item, can) === null;
  };
  const problems = () => roleProblems({ name: name(), rank: place()?.rank ?? 0 }, roles(), editingId);
  const draft = (): RoleDraft => ({ name: name().trim(), rank: place()?.rank ?? rank(), capabilities: draftGrants(selected(), props.catalog) });
  const existing = () => (props.target.mode === 'edit' ? roles().find((role) => role.id === editingId) ?? props.target.role : null);
  const patch = () => { const role = existing(); return role ? rolePatch(role, draft()) : null; };
  const dirty = () => props.target.mode === 'new' || !!patch();
  const shownProblem = () => (name().trim() || props.target.mode === 'edit' ? problems()[0] : problems().find((problem) => problem !== 'name-empty'));

  const save = async () => {
    const value = view.value();
    if (!value || problems().length || busy()) return;
    setBusy(true); setError(null);
    const connection = id();
    try {
      if (props.target.mode === 'new') {
        const result = await serverCommand((client) => client.roleCreate(connection, draft(), value.version, newIntentId()));
        seedServerResource(connection, rolesViewResource, { version: result.version, roles: [...value.roles, result.role] });
        toast.show({ title: t('server-roles.created', { name: result.role.name }), tone: 'success' });
      } else {
        const changes = patch();
        if (changes && editingId) {
          const result = await serverCommand((client) => client.roleUpdate(connection, editingId, changes, value.version, newIntentId()));
          seedServerResource(connection, rolesViewResource, { version: result.version, roles: value.roles.map((role) => (role.id === result.role.id ? result.role : role)) });
          toast.show({ title: t('server-roles.saved'), tone: 'success' });
        }
      }
      invalidateServerResources(connection, ROLE_RESOURCES.filter((entry) => entry !== rolesViewResource.name));
      props.onClose();
    } catch (reason) {
      const failure = reason as ServerCommandError;
      setError(failure);
      // Someone saved first: load theirs. The fields here keep what was typed.
      if (roleFailure(failure) === 'changed') await view.refresh();
    } finally { setBusy(false); }
  };

  const title = () => props.target.mode === 'new' ? t('server-roles.new-title')
    : props.readOnly ? t('server-roles.view-title', { name: props.target.role.name }) : t('server-roles.edit-title', { name: props.target.role.name });
  return (
    <Dialog closeLabel={t('nav.close')} open size="lg" dismissible={!busy()} onOpenChange={(open) => { if (!open && !busy()) props.onClose(); }}
      title={title()}
      description={props.people !== null ? t('server-roles.used-by', { count: props.people }) : undefined}
      footer={
        <Show when={!props.readOnly} fallback={
          <>
            <Button variant="ghost" onClick={props.onClose}>{t('server-roles.close')}</Button>
            <Show when={props.canDuplicate && props.target.mode === 'edit'}>
              <Button tone="accent" icon={<Icon name="icons/actions/duplicate" />} onClick={() => { const target = props.target; if (target.mode === 'edit') props.onDuplicate(target.role); }}>{t('server-roles.duplicate')}</Button>
            </Show>
          </>
        }>
          <Button variant="ghost" disabled={busy()} onClick={props.onClose}>{t('common.cancel')}</Button>
          <Button tone="accent" disabled={busy() || problems().length > 0 || !dirty() || !view.value()} onClick={() => void save()}>
            {t(props.target.mode === 'new' ? 'server-roles.create' : 'server-roles.save')}
          </Button>
        </Show>
      }>
      <div data-vesta="server-role-editor">
        <Show when={props.readOnly && props.target.mode === 'edit' && props.target.role.builtin}>
          <p data-vesta="server-callout" data-tone="neutral">{t('server-roles.preset-note')}</p>
        </Show>
        <Show when={error()}>
          {(failure) => (
            <Show when={roleFailure(failure()) !== 'other'} fallback={<ServerErrorNote error={failure()} />}>
              <p data-vesta="server-callout" data-tone="warning" role="status">{failureText(failure())}</p>
            </Show>
          )}
        </Show>
        <div data-vesta="server-role-fields">
          <TextField size="sm" label={t('server-roles.name')} value={name()} onChange={setName} readOnly={props.readOnly} maxlength={64} autocomplete="off"
            error={shownProblem() && shownProblem() !== 'no-place' ? t(problemText[shownProblem()!]) : undefined} />
          <Show when={!props.readOnly}>
            <Select size="sm" label={t('server-roles.place')} description={t('server-roles.place-help')} value={place() ? String(place()!.rank) : ''}
              onChange={(value) => setRank(Number(value))} disabled={!choices().length}
              error={shownProblem() === 'no-place' ? t(problemText['no-place']) : undefined}
              options={choices().map((choice) => ({ value: String(choice.rank), label: placeLabel(choice) }))} />
          </Show>
        </div>
        <section data-vesta="server-role-abilities" aria-label={t('server-roles.can')}>
          <h4 data-vesta="backup-form-label">{t('server-roles.can')}</h4>
          <For each={groups()} keyed={(group) => group.name}>
            {(group) => {
              const state = () => groupState(group().items, selected());
              const anyEditable = () => group().items.some((item) => editable(item.id));
              return (
                <fieldset data-vesta="server-role-group">
                  <legend>
                    <Checkbox size="sm" label={group().name} aria-label={t('server-roles.select-group', { name: group().name })}
                      checked={state() === 'all'} indeterminate={state() === 'some'} disabled={!anyEditable()}
                      onChange={() => setSelected(toggleGroup(group().items, selected(), groupToggleTarget(group().items, selected(), editable), editable))} />
                  </legend>
                  <div data-vesta="server-role-items">
                    <For each={group().items} keyed={(item) => item.id}>
                      {(item) => (
                        <Checkbox size="sm" label={item().label}
                          description={block(item()) ? <><span>{item().description}</span> <span data-vesta="server-role-block">{t(blockText[block(item())!])}</span></> : item().description}
                          checked={selected().has(item().id)} disabled={!editable(item().id)}
                          onChange={(on) => { const next = new Set(selected()); if (on) next.add(item().id); else next.delete(item().id); setSelected(next); }} />
                      )}
                    </For>
                  </div>
                </fieldset>
              );
            }}
          </For>
          {/* Grants the catalog doesn't list (a newer server) still count and stay as they are. */}
          <Show when={[...original].filter((capability) => !props.catalog.some((item) => item.id === capability)).length}>
            {(count) => <p data-vesta="server-muted">{t('server-roles.abilities', { count: count() })} · {t('server-roles.unknown-ability')}</p>}
          </Show>
        </section>
      </div>
    </Dialog>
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
      toast.show({ title: t('server-roles.deleted', { name: props.role.name }), tone: 'success' });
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
 * same groups and labels as the role editor.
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
