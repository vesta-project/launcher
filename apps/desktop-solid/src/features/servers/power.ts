import { toast } from '@vesta/ui';
import { createSignal, type Accessor } from 'solid-js';
import { t } from '../../localization';
import { serverEnabledResource } from './access-resources';
import { stableConnectionId } from './connection-id';
import { refreshHosts } from './hosts-store';
import { createPowerChanges } from './power-changes';
import { hostListsOff, powerFailure, powerSupported, retryWhileBusy, turnOffLabel } from './power-model';
import { newIntentId } from './model';
import type { ServerSnapshot } from './native';
import { invalidateServerResources, peekServerResource, readServerResource, seedServerResource, useServerResource } from './resources';
import { refreshServers, serverCommand } from './store';

export { hostListsOff, powerFailure, powerSupported, serverOff, turnOffLabel } from './power-model';

const [changeVersion, setChangeVersion] = createSignal(0, { name: 'server-power:changes' });
const changes = createPowerChanges(() => setChangeVersion((value) => value + 1));

/** On and off for one server, including changes waiting in the Undo window. */
export function usePower(snapshot: Accessor<ServerSnapshot>) {
  const id = stableConnectionId(snapshot);
  const supported = () => powerSupported(snapshot());
  const state = useServerResource(id, serverEnabledResource, { enabled: supported });
  const pending = () => { changeVersion(); return changes.active(id()); };
  const off = () => {
    const enabled = pending()?.enabled ?? state.value()?.enabled;
    return enabled === undefined ? hostListsOff(snapshot()) : !enabled;
  };
  const canManage = () => !!state.value()?.canManage;
  const busy = () => {
    const change = pending();
    return change?.phase === 'writing' ? (change.enabled ? 'on' : 'off') : null;
  };

  const switchTo = (enabled: boolean) => {
    const connection = id();
    const before = peekServerResource(connection, serverEnabledResource);
    if (!before?.canManage) return;
    const name = snapshot().connection.name;
    changes.switchTo(connection, enabled, before.enabled,
      (callbacks) => toast.undo({
        ...callbacks,
        title: t(enabled ? 'servers.power.turned-on' : 'servers.power.turned-off', { name }),
        undoLabel: t('common.undo'),
      }),
      async () => {
        // A refused attempt changed nothing, so each try reads the version again and sends a new intent.
        const outcome = await retryWhileBusy(async () => {
          const current = await readServerResource(connection, serverEnabledResource).catch(() => before);
          if (current.enabled === enabled) return null;
          const result = await serverCommand((client) => client.setServerEnabled(connection, enabled, current.version, newIntentId()));
          return { ...current, ...result };
        });
        if (!outcome) return;
        seedServerResource(connection, serverEnabledResource, outcome);
        invalidateServerResources(connection);
        void refreshServers();
        void refreshHosts().catch(() => undefined);
      },
      (reason) => {
        invalidateServerResources(connection, [serverEnabledResource.name]);
        toast.show({ title: t(powerFailure(reason)), tone: 'danger' });
      },
    );
  };

  const actionLabel = () => {
    const writing = busy();
    if (writing) return writing === 'on' ? 'servers.power.turning-on' : 'servers.power.turning-off';
    return off() ? 'servers.power.turn-on' : turnOffLabel(snapshot());
  };
  /** The switch the page should already show: set from the click until the Host has it. */
  const target = (): { enabled: boolean; undoable: boolean } | null => {
    const change = pending();
    return change ? { enabled: change.enabled, undoable: change.phase === 'undo' } : null;
  };
  /** Takes back a switch still in its Undo window, from any control (also closes its toast). */
  const undo = () => {
    const change = pending();
    if (change?.phase === 'undo') change.cancel();
  };
  return {
    supported, state, off, canManage, busy, pending, target, undo, actionLabel,
    toggle: () => switchTo(off()),
    turnOff: () => switchTo(false),
  };
}
