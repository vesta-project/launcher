// DEMO (VES-241): what the Rust side injects into a viewer window (`pack_demo_open_window`).
// Its own module so the viewer page imports nothing from the launcher's menus or catalogs.
export interface PackViewerTarget { instanceId: number; resourceId: number; instanceName: string }

export function packViewerWindowTarget(): PackViewerTarget | undefined {
  if (!import.meta.env.DEV || typeof window === 'undefined') return undefined;
  return (window as Window & { __VESTA_PACK_VIEWER__?: PackViewerTarget }).__VESTA_PACK_VIEWER__;
}
