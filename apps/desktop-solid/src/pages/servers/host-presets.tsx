// Role presets on a Host: roles saved from a server, ready to add to another. Owners choose which
// ones new servers get. A preset whose rank or abilities only fit Owner or Administrator is kept
// but can't be added, and says why.
import { Button, Checkbox, Dialog, IconButton, Menu, MenuItem, Select, Skeleton, Switch, TextField, toast } from '@vesta/ui';
import { For, Show, createMemo, createSignal, untrack } from 'solid-js';
import { Icon } from '../../components/icon';
import { SettingRow } from '../../components/setting-row';
import { t } from '../../localization';
import { toServerError } from '../../features/servers/errors';
import { hostIdOf } from '../../features/servers/host-model';
import { hostCommand } from '../../features/servers/hosts-store';
import type { RolePreset } from '../../features/servers/native-hosts';
import type { RoleCapabilityInfo } from '../../features/servers/native-manage';
import type { ServerCommandError } from '../../features/servers/native';
import { newIntentId } from '../../features/servers/model';
import { invalidateServerResources, readServerResource, seedServerResource, useServerResource } from '../../features/servers/resources';
import { ROLE_RESOURCES } from '../../features/servers/server-resources';
import { HOST_ACCESS_RESOURCES, hostCatalogResource, hostKey, hostPresetsResource, rememberResource, rolesViewResource } from '../../features/servers/access-resources';
import { draftGrants, grantSet, groupCatalog, roleFailure, serverCatalog } from '../../features/servers/roles-model';
import { serverSnapshots } from '../../features/servers/store';
import { Card as Panel } from '../settings/parts';
import { ServerErrorNote } from './parts';
import { hostAccessFailure } from '../../features/servers/host-access-model';

const failureText = (reason: unknown) => t(hostAccessFailure(reason));

export function PresetsPanel(props: { hostId: string; owner: boolean }) {
  const key = () => hostKey(props.hostId);
  const presets = useServerResource(key, hostPresetsResource);
  const catalog = useServerResource(key, hostCatalogResource);
  const [editing, setEditing] = createSignal<RolePreset | null>(null, { name: 'host-presets:editing' });
  const [applying, setApplying] = createSignal<RolePreset | null>(null, { name: 'host-presets:applying' });
  const remove = (preset: RolePreset) => {
    const before = presets.value();
    if (!before) return;
    // Acts at once and waits out the Undo window before the Host forgets it.
    toast.undo({
      title: t('host-presets.deleted', { name: preset.name }), undoLabel: t('common.undo'),
      apply: () => seedServerResource(key(), hostPresetsResource, { ...before, presets: before.presets.filter((entry) => entry.id !== preset.id) }),
      rollback: () => invalidateServerResources(key(), [hostPresetsResource.name]),
      commit: async () => {
        const fresh = await readServerResource(key(), hostPresetsResource).catch(() => null);
        await hostCommand((client) => client.deleteRolePreset(props.hostId, preset.id, fresh?.version ?? before.version, newIntentId()));
        invalidateServerResources(key(), [...HOST_ACCESS_RESOURCES]);
      },
      onError: (reason) => { invalidateServerResources(key(), [...HOST_ACCESS_RESOURCES]); toast.show({ title: failureText(reason), tone: 'danger' }); },
    });
  };
  const lockedDefault = (preset: RolePreset) => preset.defaultForNewServers && !props.owner;
  return (
    <Panel title={t('host-presets.title')} description={t('host-presets.help')}>
      <Show when={!presets.value()}><ServerErrorNote error={presets.error()} onRetry={() => void presets.refresh()} /></Show>
      <Show when={presets.value()} fallback={<Show when={!presets.error()}><Skeleton height={80} radius={0} /></Show>}>
        {(value) => (
          <ul data-vesta="host-presets">
            <For each={value().presets} keyed={(preset) => preset.id} fallback={<p data-vesta="server-muted" class="server-panel-note">{t('host-presets.empty')}</p>}>
              {(preset) => (
                <li data-inapplicable={preset().applicable ? undefined : ''}>
                  <div data-vesta="host-access-person">
                    <span data-vesta="setting-row-label">{preset().name}</span>
                    <span data-vesta="server-person-meta">
                      <span>{t('server-roles.abilities', { count: preset().capabilities.length })}</span>
                      <Show when={preset().defaultForNewServers}><span>{t('host-presets.default')}</span></Show>
                    </span>
                    <Show when={!preset().applicable}><span data-vesta="server-muted" data-vesta-note>{t('host-presets.not-applicable')}</span></Show>
                  </div>
                  <Menu placement="bottom-end" trigger={(trigger) =>
                    <IconButton {...trigger} size="sm" variant="ghost" tooltip={false} label={t('host-presets.actions', { name: preset().name })} icon={<Icon name="icons/content/ellipsis-v" />} />
                  }>
                    <MenuItem icon={<Icon name="icons/actions/add" />} disabled={!preset().applicable} onSelect={() => setApplying(preset())}>{t('host-presets.apply')}</MenuItem>
                    <MenuItem icon={<Icon name="icons/actions/edit" />} disabled={lockedDefault(preset()) || !catalog.value()} onSelect={() => setEditing(preset())}>{t('host-presets.edit')}</MenuItem>
                    <MenuItem tone="danger" icon={<Icon name="icons/actions/delete" />} disabled={lockedDefault(preset())} onSelect={() => remove(preset())}>{t('host-presets.delete')}</MenuItem>
                  </Menu>
                </li>
              )}
            </For>
          </ul>
        )}
      </Show>
      <Show when={editing()} keyed>
        {(preset) => <PresetDialog hostId={props.hostId} preset={preset} owner={props.owner} catalog={serverCatalog(catalog.value() ?? [])} onClose={() => setEditing(null)} />}
      </Show>
      <Show when={applying()} keyed>
        {(preset) => <ApplyDialog hostId={props.hostId} preset={preset} onClose={() => setApplying(null)} />}
      </Show>
    </Panel>
  );
}

/** Rename a preset, change what it can do, and (owners) whether new servers get it. */
function PresetDialog(props: { hostId: string; preset: RolePreset; owner: boolean; catalog: RoleCapabilityInfo[]; onClose: () => void }) {
  const key = () => hostKey(props.hostId);
  const [name, setName] = createSignal(untrack(() => props.preset.name), { name: 'host-preset:name' });
  const [selected, setSelected] = createSignal(untrack(() => grantSet(props.preset)), { name: 'host-preset:selected' });
  const [fresh, setFresh] = createSignal(untrack(() => props.preset.defaultForNewServers), { name: 'host-preset:default' });
  const [busy, setBusy] = createSignal(false, { name: 'host-preset:busy' });
  const [error, setError] = createSignal<ServerCommandError | null>(null, { name: 'host-preset:error' });
  const groups = createMemo(() => groupCatalog(props.catalog), { name: 'host-preset:groups' });
  const hidden = () => props.preset.capabilities.map((grant) => grant.capability).filter((id) => !props.catalog.some((item) => item.id === id));
  const patch = () => {
    const next: { name?: string; capabilities?: { capability: string; scope: '*' }[]; defaultForNewServers?: boolean } = {};
    if (name().trim() !== props.preset.name) next.name = name().trim();
    const grants = [...draftGrants(selected(), props.catalog), ...hidden().map((capability) => ({ capability, scope: '*' as const }))];
    if (grants.map((grant) => grant.capability).sort().join() !== [...grantSet(props.preset)].sort().join()) next.capabilities = grants;
    if (fresh() !== props.preset.defaultForNewServers) next.defaultForNewServers = fresh();
    return next;
  };
  const save = async () => {
    const changes = patch();
    if (busy() || !Object.keys(changes).length || !name().trim()) return;
    setBusy(true); setError(null);
    try {
      const people = await readServerResource(key(), hostPresetsResource);
      const result = await hostCommand((client) => client.updateRolePreset(props.hostId, props.preset.id, changes, people.version, newIntentId()));
      seedServerResource(key(), hostPresetsResource, { version: result.version, presets: people.presets.map((entry) => (entry.id === result.preset.id ? result.preset : entry)) });
      invalidateServerResources(key(), HOST_ACCESS_RESOURCES.filter((entry) => entry !== hostPresetsResource.name));
      toast.show({ title: t('host-presets.saved'), tone: 'success' });
      props.onClose();
    } catch (reason) {
      setError(toServerError(reason));
      if (roleFailure(toServerError(reason)) === 'changed') invalidateServerResources(key(), [hostPresetsResource.name]);
    } finally { setBusy(false); }
  };
  return (
    <Dialog closeLabel={t('nav.close')} open size="lg" dismissible={!busy()} onOpenChange={(open) => { if (!open && !busy()) props.onClose(); }}
      title={t('host-presets.edit-title', { name: props.preset.name })}
      footer={<>
        <Button variant="ghost" disabled={busy()} onClick={props.onClose}>{t('common.cancel')}</Button>
        <Button tone="accent" disabled={busy() || !name().trim() || !Object.keys(patch()).length} onClick={() => void save()}>{t('host-presets.save')}</Button>
      </>}>
      <div data-vesta="server-role-editor">
        <Show when={error()}>{(failure) => <p data-vesta="server-callout" data-tone="warning" role="status">{failureText(failure())}</p>}</Show>
        <TextField size="sm" label={t('host-presets.rename')} value={name()} onChange={setName} maxlength={64} autocomplete="off"
          error={name().trim() ? undefined : t('server-roles.name-empty')} />
        <SettingRow label={t('host-presets.default')} description={props.owner ? undefined : t('host-presets.default-owner-only')}>
          <Switch size="sm" aria-label={t('host-presets.default')} checked={fresh()} disabled={!props.owner || busy()} onChange={setFresh} />
        </SettingRow>
        <section data-vesta="server-role-abilities" aria-label={t('server-roles.can')}>
          <h4 data-vesta="backup-form-label">{t('server-roles.can')}</h4>
          <For each={groups()} keyed={(group) => group.name}>
            {(group) => (
              <fieldset data-vesta="server-role-group">
                <legend>{group().name}</legend>
                <div data-vesta="server-role-items">
                  <For each={group().items} keyed={(item) => item.id}>
                    {(item) => (
                      <Checkbox size="sm" label={item().label} description={item().description} checked={selected().has(item().id)} disabled={busy() || !item().delegable}
                        onChange={(on) => { const next = new Set(selected()); if (on) next.add(item().id); else next.delete(item().id); setSelected(next); }} />
                    )}
                  </For>
                </div>
              </fieldset>
            )}
          </For>
        </section>
      </div>
    </Dialog>
  );
}

/** Add a preset to one of the Host's servers. A server that has it gets this version. */
function ApplyDialog(props: { hostId: string; preset: RolePreset; onClose: () => void }) {
  const key = () => hostKey(props.hostId);
  const servers = createMemo(() => serverSnapshots().filter((snapshot) => hostIdOf(snapshot) === props.hostId), { name: 'host-preset:servers' });
  const [target, setTarget] = createSignal(untrack(() => servers()[0]?.connection.id ?? ''), { name: 'host-preset:target' });
  const [busy, setBusy] = createSignal(false, { name: 'host-preset:apply-busy' });
  const [error, setError] = createSignal<ServerCommandError | null>(null, { name: 'host-preset:apply-error' });
  const apply = async () => {
    const snapshot = servers().find((entry) => entry.connection.id === target());
    if (!snapshot || busy()) return;
    setBusy(true); setError(null);
    try {
      const presets = await readServerResource(key(), hostPresetsResource);
      const result = await hostCommand((client) => client.applyRolePreset(props.hostId, props.preset.id, snapshot.connection.serverId, presets.version, newIntentId()));
      invalidateServerResources(key(), [...HOST_ACCESS_RESOURCES]);
      // The server's own role list now has it; show it there without a stale copy.
      const roles = await readServerResource(snapshot.connection.id, rolesViewResource).catch(() => null);
      if (roles) {
        const next = { ...roles, roles: [...roles.roles.filter((role) => role.id !== result.role.id), result.role] };
        seedServerResource(snapshot.connection.id, rolesViewResource, next);
        rememberResource(snapshot.connection.id, rolesViewResource, snapshot.info?.agentVersion ?? '', next);
      }
      invalidateServerResources(snapshot.connection.id, [...ROLE_RESOURCES]);
      toast.show({ title: t('host-presets.applied', { name: props.preset.name, server: snapshot.connection.name }), tone: 'success' });
      props.onClose();
    } catch (reason) { setError(toServerError(reason)); }
    finally { setBusy(false); }
  };
  return (
    <Dialog closeLabel={t('nav.close')} open size="sm" dismissible={!busy()} onOpenChange={(open) => { if (!open && !busy()) props.onClose(); }}
      title={t('host-presets.apply-title', { name: props.preset.name })} description={t('host-presets.apply-note')}
      footer={<>
        <Button variant="ghost" disabled={busy()} onClick={props.onClose}>{t('common.cancel')}</Button>
        <Button tone="accent" disabled={busy() || !target()} onClick={() => void apply()}>{t('host-presets.apply')}</Button>
      </>}>
      <Show when={servers().length} fallback={<p data-vesta="server-muted">{t('host-presets.apply-none')}</p>}>
        <Select size="sm" label={t('host-presets.apply-server')} value={target()} onChange={setTarget} disabled={busy()}
          options={servers().map((snapshot) => ({ value: snapshot.connection.id, label: snapshot.connection.name }))} />
      </Show>
      <Show when={error()}>{(failure) => <p data-vesta="server-callout" data-tone="warning" role="status">{failureText(failure())}</p>}</Show>
    </Dialog>
  );
}
