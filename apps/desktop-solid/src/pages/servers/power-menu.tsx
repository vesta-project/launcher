// Turning a whole server off and on. It is a management choice (Vesta Server won't start or
// wake a turned off server), so it lives with the machine's settings, not in the everyday
// header and context menus. A turned off server's own page offers Turn on in its notice.
// Same switch and Undo everywhere.
import { Button } from '@vesta/ui';
import { Show } from 'solid-js';
import { Icon } from '../../components/icon';
import { t } from '../../localization';
import { gate } from '../../features/servers/capabilities';
import { usePower } from '../../features/servers/power';
import type { ServerSnapshot } from '../../features/servers/native';

/** Whether this person may turn the server on and off: the Host's answer once read, else the role's capability. */
export function powerAllowed(power: ReturnType<typeof usePower>, snapshot: ServerSnapshot): boolean {
  if (!power.supported()) return false;
  return power.state.value() ? power.canManage() : gate(snapshot.capabilities, 'lifecycle.enable') === 'allowed';
}

/** Turn off or Turn on for one server, as a small button in a list row. */
export function PowerButton(props: { snapshot: ServerSnapshot }) {
  const power = usePower(() => props.snapshot);
  return (
    <Show when={powerAllowed(power, props.snapshot)}>
      <Button
        size="sm"
        variant="ghost"
        icon={<Icon name="icons/actions/power" />}
        // Waits for the Host's answer: the switch needs its current version.
        disabled={!!power.busy() || !power.state.value()}
        onClick={power.toggle}
      >
        {t(power.actionLabel())}
      </Button>
    </Show>
  );
}
