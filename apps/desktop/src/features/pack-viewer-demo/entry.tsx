// DEMO (VES-241): the only hooks into existing screens. Dev builds only.
// The resources tab renders <PackViewerDemoMenuItem> in a resource pack's row menu (it opens the
// viewer in its own window). The window loads its own page (window.html, served by vite.config.ts
// in dev), whose entry window-main.tsx renders <PackViewerWindow>.
import { Show } from 'solid-js';
import { invoke } from '@tauri-apps/api/core';
import { MenuItem } from '@vesta/ui';
import { Icon } from '../../components/icon';
import { findInstance } from '../instances/catalog';

export const packViewerDemoEnabled = import.meta.env.DEV;


export function PackViewerDemoMenuItem(props: { instanceId: string; resourceId: string; kind: string; native: boolean }) {
  return (
    <Show when={packViewerDemoEnabled && props.native && props.kind === 'resourcepack' && /^\d+$/.test(props.resourceId)}>
      <MenuItem icon={<Icon name="icons/content/resource-pack" />}
        onSelect={() => {
          void invoke('pack_demo_open_window', {
            instanceId: Number(props.instanceId),
            resourceId: Number(props.resourceId),
            instanceName: findInstance(props.instanceId)?.instance.name ?? 'Instance',
          }).catch((error: unknown) => console.error('Could not open the pack viewer window', error));
        }}>
        Preview pack (demo)
      </MenuItem>
    </Show>
  );
}


