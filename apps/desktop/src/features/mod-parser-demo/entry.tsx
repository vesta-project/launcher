// DEMO (VES-242): the only hooks into existing screens. Dev builds only.
// The resources tab renders <ModParserDemoMenuItem> in a mod's row menu and
// <ModParserDemoHost> once; both render nothing in production builds.
import { Show, createSignal, untrack } from 'solid-js';
import type { ModParserDemo as Viewer } from './viewer';
import { MenuItem } from '@vesta/ui';
import { Icon } from '../../components/icon';

// Loaded on first use, so production bundles never pull the viewer in.
const [viewer, setViewer] = createSignal<typeof Viewer>();
const [target, setTarget] = createSignal<{ instanceId: number; resourceId: number }>();

export const modParserDemoEnabled = import.meta.env.DEV;

export function ModParserDemoMenuItem(props: { instanceId: string; resourceId: string; kind: string; native: boolean }) {
  return (
    <Show when={modParserDemoEnabled && props.native && props.kind === 'mod' && /^\d+$/.test(props.resourceId)}>
      <MenuItem icon={<Icon name="icons/content/search" />}
        onSelect={() => { void import('./viewer').then((m) => setViewer(() => m.ModParserDemo)); setTarget({ instanceId: Number(props.instanceId), resourceId: Number(props.resourceId) }); }}>
        Inspect mod (demo)
      </MenuItem>
    </Show>
  );
}

export function ModParserDemoHost() {
  return (
    <Show when={modParserDemoEnabled && viewer() && target()} keyed>
      {(t) => { const View = untrack(viewer)!; return <View instanceId={t.instanceId} resourceId={t.resourceId} onClose={() => setTarget(undefined)} />; }}
    </Show>
  );
}
