// DEMO (VES-242): the root of a mod inspector window: the pack viewer's window shell and
// titlebar (theme, motion, language, hidden until painted) around the inspector.
import { ViewerTitlebar, ViewerWindow } from '../pack-viewer-demo/window';
import type { ModViewerTarget } from './entry';
import { ModViewer } from './viewer';

export function ModViewerWindow(props: { target: ModViewerTarget }) {
  return (
    <ViewerWindow>
      <ModViewer instanceId={props.target.instanceId} resourceId={props.target.resourceId}
        titlebar={(title) => <ViewerTitlebar name={title().name} icon={title().icon} fallbackIcon="icons/content/cube" instanceName={props.target.instanceName} kind="Mod" />} />
    </ViewerWindow>
  );
}
