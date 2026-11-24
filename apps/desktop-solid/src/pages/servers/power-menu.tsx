// Turn on and Turn off as a menu row, for the server context menus (Servers grid, pinned
// servers in the sidebar). The row mounts with its menu, so a server's on and off state is
// read only when someone opens the menu. Same switch and Undo as the header.
import { ContextMenuItem } from '@vesta/ui';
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

export function PowerContextItem(props: { snapshot: ServerSnapshot }) {
  const power = usePower(() => props.snapshot);
  return (
    <Show when={powerAllowed(power, props.snapshot)}>
      <ContextMenuItem
        icon={<Icon name="icons/actions/power" />}
        // Waits for the Host's answer: the switch needs its current version.
        disabled={!!power.busy() || !power.state.value()}
        onSelect={power.toggle}
      >
        {t(power.actionLabel())}
      </ContextMenuItem>
    </Show>
  );
}
