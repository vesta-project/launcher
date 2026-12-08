import { Select, Switch, toast } from '@vesta/ui';
import { Show, createSignal, onCleanup, untrack } from 'solid-js';
import { SettingRow } from '../../../components/setting-row';
import { activeAccount } from '../../../features/accounts/accounts';
import {
  defaultAccessResource, HOST_ACCESS_RESOURCES, hostKey, serverEnabledResource,
} from '../../../features/servers/access-resources';
import { canClearDefaultRole, defaultAccessChange, NO_DEFAULT_ROLE, SUGGESTED_DEFAULT_ROLE } from '../../../features/servers/default-access-model';
import { errorMessage, toServerError } from '../../../features/servers/errors';
import { newIntentId } from '../../../features/servers/model';
import type { ConnectionId } from '../../../features/servers/native';
import type { DefaultAccess, DefaultAccessSettings } from '../../../features/servers/native-manage';
import { invalidateServerResources, seedServerResource, useServerResource } from '../../../features/servers/resources';
import { roleFailure } from '../../../features/servers/roles-model';
import { accessSourcesResource, ROLE_RESOURCES, startupResource } from '../../../features/servers/server-resources';
import { serverCommand } from '../../../features/servers/store';
import { t } from '../../../localization';
import { ServerErrorNote } from '../parts';

/**
 * Default access, as the first rows of the Join rules panel: the role everyone linked to the Host
 * gets here, and whether the server is public. Changes save at once with an Undo toast.
 */
export function DefaultAccessRows(props: { connectionId: ConnectionId; hostId: string }) {
  const id = () => props.connectionId;
  const access = useServerResource(id, defaultAccessResource);
  const [pending, setPending] = createSignal(0, { name: 'default-access:pending' });
  const disabled = () => pending() > 0 || access.refreshing();
  let mounted = true;
  onCleanup(() => { mounted = false; });

  const save = async (connection: ConnectionId, host: string, settings: DefaultAccessSettings, before: DefaultAccess, undo = false) => {
    const account = untrack(activeAccount)?.uuid;
    if (mounted) setPending((count) => count + 1);
    try {
      const saved = await serverCommand((client) => client.setDefaultAccess(connection, settings, before.version, newIntentId()));
      seedServerResource(connection, defaultAccessResource, saved);
      // Settings share one revision on newer Hosts: the other settings read it again.
      invalidateServerResources(connection, [...ROLE_RESOURCES.filter((name) => name !== defaultAccessResource.name), accessSourcesResource.name, startupResource.name, serverEnabledResource.name]);
      invalidateServerResources(hostKey(host), HOST_ACCESS_RESOURCES);
      toast.show({
        title: t('servers.access.default-saved'),
        tone: 'success',
        actions: undo ? undefined : [{
          label: t('common.undo'),
          onClick: () => {
            if (untrack(activeAccount)?.uuid === account) {
              void save(connection, host, { defaultRoleId: before.defaultRoleId, visibility: before.visibility }, saved, true);
            }
          },
        }],
      });
    } catch (reason) {
      const error = toServerError(reason);
      const stale = roleFailure(error) === 'changed';
      if (untrack(activeAccount)?.uuid === account) invalidateServerResources(connection, [defaultAccessResource.name], true);
      toast.show({
        title: t(stale ? 'servers.access.default-changed' : errorMessage(error)),
        tone: stale ? 'neutral' : 'danger',
      });
    } finally {
      if (mounted) setPending((count) => count - 1);
    }
  };

  const update = (change: Partial<DefaultAccessSettings>) => {
    const current = access.value();
    if (!current || disabled() || access.error()) return;
    const next = defaultAccessChange(current, change);
    if (next) void save(id(), props.hostId, next, current);
  };

  return (
    <div data-server-panel="default-access">
      <ServerErrorNote error={access.error()} onRetry={() => void access.refresh()} />
      <Show when={!access.error() && access.loading()}>
        <p role="status" data-vesta="server-muted" class="server-panel-note">{t('servers.loading')}</p>
      </Show>
      <Show when={!access.error() && access.value()}>
        {(current) => (
          <div data-vesta="settings-panel-body">
            <SettingRow label={t('servers.access.default-role')} description={t('servers.access.default-role-help')}>
              <Select size="sm" aria-label={t('servers.access.default-role')} value={current().defaultRoleId ?? NO_DEFAULT_ROLE} disabled={disabled()}
                onChange={(value) => update({ defaultRoleId: value === NO_DEFAULT_ROLE ? null : value })}
                options={[
                  {
                    value: NO_DEFAULT_ROLE,
                    label: t('servers.access.default-none'),
                    disabled: !canClearDefaultRole(current()),
                    description: canClearDefaultRole(current()) ? undefined : t('servers.access.default-none-public'),
                  },
                  ...current().eligibleRoles.map((role) => ({
                    value: role.id,
                    label: role.name,
                    description: role.id === SUGGESTED_DEFAULT_ROLE ? t('servers.access.default-suggested') : undefined,
                  })),
                ]} />
            </SettingRow>
            <Show when={current().canManageVisibility}>
              <SettingRow label={t('servers.access.default-public')} description={t(current().defaultRoleId === null ? 'servers.access.default-public-needs-role' : 'servers.access.default-public-help')}>
                <Switch size="sm" aria-label={t('servers.access.default-public')} checked={current().visibility === 'public'}
                  disabled={disabled() || current().defaultRoleId === null} onChange={(value) => update({ visibility: value ? 'public' : 'private' })} />
              </SettingRow>
            </Show>
          </div>
        )}
      </Show>
    </div>
  );
}
