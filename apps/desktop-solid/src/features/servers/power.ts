// Turning a server on and off (management.md "Startup and enablement"). Off keeps the server's
// files, backups, people and startup settings; it stops a running game and closes it to joins.
// Turning off is easy to undo, so it happens at once with Undo instead of asking first.
import { toast } from '@vesta/ui';
import { createSignal, type Accessor } from 'solid-js';
import { t } from '../../localization';
import { serverEnabledResource } from './access-resources';
import { stableConnectionId } from './connection-id';
import { refreshHosts } from './hosts-store';
import { hostListsOff, powerFailure, powerSupported } from './power-model';
import { newIntentId } from './model';
import type { ServerSnapshot } from './native';
import { invalidateServerResources, readServerResource, seedServerResource, useServerResource } from './resources';
import { refreshServers, serverCommand } from './store';

export { hostListsOff, powerFailure, powerSupported, serverOff, turnOffLabel } from './power-model';

/** On and off for one server: its state, who may switch it, and the switches themselves. */
export function usePower(snapshot: Accessor<ServerSnapshot>) {
  const id = stableConnectionId(snapshot);
  const supported = () => powerSupported(snapshot());
  const state = useServerResource(id, serverEnabledResource, { enabled: supported });
  const [busy, setBusy] = createSignal<'on' | 'off' | null>(null, { name: 'server-power:busy' });
  const off = () => { const value = state.value(); return value ? !value.enabled : hostListsOff(snapshot()); };
  const canManage = () => !!state.value()?.canManage;
  /** Everything that reads the server again after it switches. */
  const settle = () => { invalidateServerResources(id()); void refreshServers(); void refreshHosts().catch(() => undefined); };

  const turnOn = async () => {
    const connection = id();
    if (busy()) return;
    setBusy('on');
    try {
      const current = await readServerResource(connection, serverEnabledResource);
      const result = await serverCommand((client) => client.setServerEnabled(connection, true, current.version, newIntentId()));
      seedServerResource(connection, serverEnabledResource, { ...current, ...result });
      toast.show({ title: t('servers.power.turned-on', { name: snapshot().connection.name }), tone: 'success' });
      settle();
    } catch (reason) {
      invalidateServerResources(connection, [serverEnabledResource.name]);
      toast.show({ title: t(powerFailure(reason)), tone: 'danger' });
    } finally { setBusy(null); }
  };

  const turnOff = () => {
    const connection = id();
    const before = state.value();
    if (!before || busy()) return;
    const name = snapshot().connection.name;
    setBusy('off');
    // Shows off at once and switches after the Undo window, like other undoable actions.
    toast.undo({
      title: t('servers.power.turned-off', { name }), undoLabel: t('common.undo'),
      apply: () => seedServerResource(connection, serverEnabledResource, { ...before, enabled: false }),
      rollback: () => { seedServerResource(connection, serverEnabledResource, before); setBusy(null); },
      commit: async () => {
        try {
          const current = await readServerResource(connection, serverEnabledResource).catch(() => before);
          const result = await serverCommand((client) => client.setServerEnabled(connection, false, current.version, newIntentId()));
          seedServerResource(connection, serverEnabledResource, { ...current, ...result });
          settle();
        } finally { setBusy(null); }
      },
      onError: (reason) => {
        invalidateServerResources(connection, [serverEnabledResource.name]);
        toast.show({ title: t(powerFailure(reason)), tone: 'danger' });
      },
    });
  };

  return { supported, state, off, canManage, busy, turnOn, turnOff };
}
