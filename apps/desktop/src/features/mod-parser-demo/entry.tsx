// DEMO (VES-242): the only hooks into existing screens. Dev builds only.
// The resources tab renders <ModParserDemoMenuItem> in a mod's row menu (it opens the inspector
// in its own window, like the pack viewer) and <ModParserDemoHost> once (now empty). App.tsx
// renders <ModViewerDemoWindow> instead of the launcher when the page is an inspector window.
import { Show, createSignal, untrack } from 'solid-js';
import { invoke } from '@tauri-apps/api/core';
import { MenuItem } from '@vesta/ui';
import { Icon } from '../../components/icon';
import { findInstance } from '../instances/catalog';
import type { ModViewerWindow as WindowRoot } from './window';

export const modParserDemoEnabled = import.meta.env.DEV;

/** What the Rust side injects into an inspector window (`mod_demo_open_window`). */
export interface ModViewerTarget { instanceId: number; resourceId: number; instanceName: string }

export function modViewerWindowTarget(): ModViewerTarget | undefined {
  if (!modParserDemoEnabled || typeof window === 'undefined') return undefined;
  return (window as Window & { __VESTA_MOD_VIEWER__?: ModViewerTarget }).__VESTA_MOD_VIEWER__;
}

export function ModParserDemoMenuItem(props: { instanceId: string; resourceId: string; kind: string; native: boolean }) {
  return (
    <Show when={modParserDemoEnabled && props.native && props.kind === 'mod' && /^\d+$/.test(props.resourceId)}>
      <MenuItem icon={<Icon name="icons/content/search" />}
        onSelect={() => {
          void invoke('mod_demo_open_window', {
            instanceId: Number(props.instanceId),
            resourceId: Number(props.resourceId),
            instanceName: findInstance(props.instanceId)?.instance.name ?? 'Instance',
          }).catch((error: unknown) => console.error('Could not open the mod inspector window', error));
        }}>
        Inspect mod (demo)
      </MenuItem>
    </Show>
  );
}

/** The inspector used to be a dialog here; it now has its own window. Kept so the resources tab is untouched. */
export function ModParserDemoHost() {
  return null;
}

/** The whole page of an inspector window. Loaded on demand, so production bundles never pull it in. */
export function ModViewerDemoWindow(props: { target: ModViewerTarget }) {
  const [root, setRoot] = createSignal<typeof WindowRoot>();
  void import('./window').then((m) => setRoot(() => m.ModViewerWindow));
  return (
    <Show when={root()}>
      {(Root) => { const View = untrack(Root); return <View target={props.target} />; }}
    </Show>
  );
}
