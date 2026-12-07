// DEMO (VES-241): the only hooks into existing screens. Dev builds only.
// The resources tab renders <PackViewerDemoMenuItem> in a resource pack's row menu (it opens the
// viewer in its own window) and <PackViewerDemoHost> once (now empty). App.tsx renders
// <PackViewerDemoWindow> instead of the launcher when the page is a viewer window.
import { Show, createSignal, untrack } from 'solid-js';
import { invoke } from '@tauri-apps/api/core';
import { MenuItem } from '@vesta/ui';
import { Icon } from '../../components/icon';
import { findInstance } from '../instances/catalog';
import type { PackViewerWindow as WindowRoot } from './window';

export const packViewerDemoEnabled = import.meta.env.DEV;

/** What the Rust side injects into a viewer window (`pack_demo_open_window`). */
export interface PackViewerTarget { instanceId: number; resourceId: number; instanceName: string }

export function packViewerWindowTarget(): PackViewerTarget | undefined {
  if (!packViewerDemoEnabled || typeof window === 'undefined') return undefined;
  return (window as Window & { __VESTA_PACK_VIEWER__?: PackViewerTarget }).__VESTA_PACK_VIEWER__;
}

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

/** The viewer used to be a dialog here; it now has its own window. Kept so the resources tab is untouched. */
export function PackViewerDemoHost() {
  return null;
}

/** The whole page of a viewer window. The viewer loads on demand, so production bundles never pull it in. */
export function PackViewerDemoWindow(props: { target: PackViewerTarget }) {
  const [root, setRoot] = createSignal<typeof WindowRoot>();
  void import('./window').then((m) => setRoot(() => m.PackViewerWindow));
  return (
    <Show when={root()}>
      {(Root) => { const View = untrack(Root); return <View target={props.target} />; }}
    </Show>
  );
}
