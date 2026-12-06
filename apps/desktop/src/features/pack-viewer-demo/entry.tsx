// DEMO (VES-241): the only hooks into existing screens. Dev builds only.
// The resources tab renders <PackViewerDemoMenuItem> in a resource pack's row menu
// and <PackViewerDemoHost> once; both render nothing in production builds.
import { Show, createSignal, untrack } from 'solid-js';
import type { PackViewerDemo as Viewer } from './viewer';
import { MenuItem } from '@vesta/ui';
import { Icon } from '../../components/icon';

// Loaded on first use, so production bundles never pull the viewer in.
const [viewer, setViewer] = createSignal<typeof Viewer>();
const [target, setTarget] = createSignal<{ instanceId: number; resourceId: number }>();

export const packViewerDemoEnabled = import.meta.env.DEV;

export function PackViewerDemoMenuItem(props: { instanceId: string; resourceId: string; kind: string; native: boolean }) {
  return (
    <Show when={packViewerDemoEnabled && props.native && props.kind === 'resourcepack' && /^\d+$/.test(props.resourceId)}>
      <MenuItem icon={<Icon name="icons/content/resource-pack" />}
        onSelect={() => { void import('./viewer').then((m) => setViewer(() => m.PackViewerDemo)); setTarget({ instanceId: Number(props.instanceId), resourceId: Number(props.resourceId) }); }}>
        Preview pack (demo)
      </MenuItem>
    </Show>
  );
}

export function PackViewerDemoHost() {
  return (
    <Show when={packViewerDemoEnabled && viewer() && target()} keyed>
      {(t) => { const View = untrack(viewer)!; return <View instanceId={t.instanceId} resourceId={t.resourceId} onClose={() => setTarget(undefined)} />; }}
    </Show>
  );
}
