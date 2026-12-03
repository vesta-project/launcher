import { Button, Menu, MenuCheckboxItem, toast } from '@vesta/ui';
import { For, Show, createSignal, untrack } from 'solid-js';
import { Icon } from '../../../components/icon';
import { SettingRow } from '../../../components/setting-row';
import { activeAccount } from '../../../features/accounts/accounts';
import { stableConnectionId } from '../../../features/servers/connection-id';
import { errorMessage, toServerError } from '../../../features/servers/errors';
import { newIntentId, roleLabel } from '../../../features/servers/model';
import type { ServerSnapshot } from '../../../features/servers/native';
import type { AccessSources, RoleSummary } from '../../../features/servers/native-manage';
import { seedServerResource, useServerResource } from '../../../features/servers/resources';
import { accessSourcesResource, rolesResource } from '../../../features/servers/server-resources';
import { serverCommand } from '../../../features/servers/store';
import { autoWhitelistChoices, autoWhitelistSummary, sameRoleSet } from '../../../features/servers/auto-whitelist-model';
import { t } from '../../../localization';

/**
 * Join rules: the roles whose members Vesta Server adds to the Minecraft whitelist. Ticks stay
 * in the menu while it is open and save as one change when it closes, with an Undo toast.
 */
export function AutoWhitelistRoles(props: { snapshot: ServerSnapshot; sources: AccessSources }) {
  const id = stableConnectionId(() => props.snapshot);
  const roles = useServerResource(id, rolesResource);
  const saved = () => props.sources.autoWhitelistRoles ?? [];
  const [draft, setDraft] = createSignal<string[] | null>(null, { name: 'auto-whitelist:draft' });
  const [busy, setBusy] = createSignal(false, { name: 'auto-whitelist:busy' });
  const chosen = () => draft() ?? saved();
  const choices = () => autoWhitelistChoices(roles.value() ?? [], saved());
  const nameOf = (role: string) => (roles.value() ?? []).find((entry: RoleSummary) => entry.id === role)?.name ?? roleLabel(role);

  const write = async (next: string[], before: AccessSources, undo = false) => {
    const connection = id();
    const account = untrack(activeAccount)?.uuid;
    setBusy(true);
    try {
      const result = await serverCommand((client) => client.updateAutoWhitelistRoles(connection, next, before.version, newIntentId()));
      seedServerResource(connection, accessSourcesResource, result);
      toast.show({
        title: t('servers.access.auto-whitelist-saved'),
        tone: 'success',
        actions: undo ? undefined : [{
          label: t('common.undo'),
          onClick: () => { if (untrack(activeAccount)?.uuid === account) void write(before.autoWhitelistRoles ?? [], result, true); },
        }],
      });
    } catch (reason) {
      const error = toServerError(reason);
      toast.show({ title: t(error.code === 'stale_target' ? 'servers.access.default-changed' : errorMessage(error)), tone: error.code === 'stale_target' ? 'neutral' : 'danger' });
      if (error.code === 'stale_target') void untrack(() => roles.refresh());
    } finally { setBusy(false); }
  };

  const toggle = (role: string, on: boolean) => {
    const current = chosen();
    setDraft(on ? [...current.filter((entry) => entry !== role), role] : current.filter((entry) => entry !== role));
  };
  const close = () => {
    const next = draft();
    setDraft(null);
    if (next && !sameRoleSet(next, saved())) void write(next, props.sources);
  };

  return (
    <SettingRow label={t('servers.access.auto-whitelist')} description={t('servers.access.auto-whitelist-help')}>
      <Menu placement="bottom-end" onOpenChange={(open) => { if (!open) close(); }} trigger={(triggerProps) => (
        <Button {...triggerProps} size="sm" variant="outline" disabled={busy()} data-auto-whitelist
          aria-label={t('servers.access.auto-whitelist')} iconEnd={<Icon name="icons/controls/chevron-down" size={14} />}>
          {autoWhitelistSummary(chosen().map(nameOf)) ?? t('servers.access.auto-whitelist-none')}
        </Button>
      )}>
        <Show when={choices().length} fallback={<p data-vesta="server-muted" class="server-panel-note">{t('servers.loading')}</p>}>
          <For each={choices()}>
            {(role) => (
              <MenuCheckboxItem checked={chosen().includes(role.id)} onChange={(on) => toggle(role.id, on)}>
                {role.name}
              </MenuCheckboxItem>
            )}
          </For>
        </Show>
      </Menu>
    </SettingRow>
  );
}
