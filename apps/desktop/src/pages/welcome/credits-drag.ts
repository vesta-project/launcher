/** Leave ordinary clicks alone and hand a mouse drag over to the window manager. */
export function bindCreditsDrag(stage: HTMLElement, startDragging: () => void, signal: AbortSignal) {
  const view = stage.ownerDocument.defaultView;
  let press: { id: number; x: number; y: number } | undefined;
  let dragged = false;

  stage.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    dragged = false;
    press = event.pointerType === 'mouse'
      ? { id: event.pointerId, x: event.screenX, y: event.screenY }
      : undefined;
  }, { signal });

  view?.addEventListener('pointermove', (event) => {
    if (!press || event.pointerId !== press.id) return;
    if (!(event.buttons & 1)) {
      press = undefined;
      return;
    }
    if (Math.hypot(event.screenX - press.x, event.screenY - press.y) < 5) return;
    press = undefined;
    dragged = true;
    startDragging();
  }, { signal });

  const release = (event: PointerEvent) => {
    if (event.pointerId === press?.id) press = undefined;
  };
  view?.addEventListener('pointerup', release, { signal });
  view?.addEventListener('pointercancel', release, { signal });
  view?.addEventListener('blur', () => { press = undefined; }, { signal });

  return () => dragged;
}
