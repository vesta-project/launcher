// Turning a whole server off and on. It is a management choice (Vesta Server won't start or
// wake a turned off server), so it lives with the machine's settings, not in the everyday
// header and context menus. A turned off server's own page offers Turn on in its notice.
// The switch is instant. Only turning off a running game asks first, since a stopped game
// can't be taken back.
import { Button } from '@vesta/ui';
import { Show, createSignal } from 'solid-js';
import { ConfirmDialog } from '../../components/confirm-dialog';
import { Icon } from '../../components/icon';
import { t } from '../../localization';
import { gate } from '../../features/servers/capabilities';
import { usePower } from '../../features/servers/power';
import { knownPlayerCount } from '../../features/servers/shell-model';
import type { ServerSnapshot } from '../../features/servers/native';

/** Whether this person may turn the server on and off: the Host's answer once read, else the role's capability. */
export function powerAllowed(power: ReturnType<typeof usePower>, snapshot: ServerSnapshot): boolean {
  if (!power.supported()) return false;
  return power.state.value() ? power.canManage() : gate(snapshot.capabilities, 'lifecycle.enable') === 'allowed';
}

/** The small confirm before turning off a server whose game is running. */
export function TurnOffDialog(props: { snapshot: ServerSnapshot; open: boolean; onCancel: () => void; onConfirm: () => void }) {
  const players = () => knownPlayerCount(props.snapshot);
  const description = () => {
    const name = props.snapshot.connection.name;
    const count = players();
    return count === null ? t('servers.power.stop-warning', { name }) : t('servers.power.stop-warning-players', { name, count });
  };
  return (
    <ConfirmDialog
      open={props.open}
      tone="danger"
      title={t('servers.power.stop-title', { name: props.snapshot.connection.name })}
      description={description()}
      confirmLabel={t('servers.power.turn-off-stop')}
      onCancel={props.onCancel}
      onConfirm={props.onConfirm}
    />
  );
}

/** Turn off or Turn on for one server, as a small button in a list row. */
export function PowerButton(props: { snapshot: ServerSnapshot }) {
  const power = usePower(() => props.snapshot);
  const [confirming, setConfirming] = createSignal(false, { name: 'server-power:confirming' });
  const click = () => {
    // With no game running, turning off happens at once with no prompt.
    if (power.stopsGame()) setConfirming(true);
    else power.toggle();
  };
  return (
    <Show when={powerAllowed(power, props.snapshot)}>
      <Button
        size="sm"
        variant="ghost"
        icon={<Icon name="icons/actions/power" />}
        // Waits for the Host's answer: the switch needs its current version.
        disabled={!!power.busy() || !power.state.value()}
        onClick={click}
      >
        {t(power.actionLabel())}
      </Button>
      <TurnOffDialog snapshot={props.snapshot} open={confirming()} onCancel={() => setConfirming(false)}
        onConfirm={() => { setConfirming(false); power.turnOff(); }} />
    </Show>
  );
}
