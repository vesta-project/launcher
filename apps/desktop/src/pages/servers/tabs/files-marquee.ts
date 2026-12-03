import { createSignal, onCleanup } from 'solid-js';

const fileRow = '[data-vesta="server-file-row"][aria-selected]';
const control = 'button, a, input, label, [role="menuitem"], [data-vesta="server-file-head"]';
const dragThreshold = 5;
const edgeSize = 32;

type Point = { x: number; y: number };
type Gesture = {
  pointer: number;
  pane: HTMLElement;
  start: Point;
  origin: Point;
  point: Point;
  previous: ReadonlySet<string>;
  additive: boolean;
  active: boolean;
  selection: ReadonlySet<string>;
  lastFrame: number;
};

function panePoint(pane: HTMLElement, point: Point): Point {
  const bounds = pane.getBoundingClientRect();
  const x = Math.max(0, Math.min(pane.clientWidth, point.x - bounds.left - pane.clientLeft));
  const y = Math.max(0, Math.min(pane.clientHeight, point.y - bounds.top - pane.clientTop));
  return { x: x + pane.scrollLeft, y: y + pane.scrollTop };
}

export function useFileMarquee(options: {
  enabled: () => boolean;
  picked: () => ReadonlySet<string>;
  onSelect: (names: ReadonlySet<string>) => void;
}) {
  const [box, setBox] = createSignal<{ x: number; y: number; width: number; height: number } | null>(null, { name: 'server-files:marquee' });
  let gesture: Gesture | null = null;
  let frame: number | undefined;

  function finish(restore = false) {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    if (!gesture?.active) { gesture = null; return; }
    if (restore) options.onSelect(gesture.previous);
    gesture = null;
    setBox(null);
  }
  onCleanup(() => { if (frame !== undefined) cancelAnimationFrame(frame); });

  function update(drag: Gesture) {
    const { pane, origin } = drag;
    const end = panePoint(pane, drag.point);
    const x = Math.min(origin.x, end.x), y = Math.min(origin.y, end.y);
    const width = Math.max(1, Math.abs(origin.x - end.x)), height = Math.max(1, Math.abs(origin.y - end.y));
    const bounds = pane.getBoundingClientRect();
    const left = bounds.left + pane.clientLeft - pane.scrollLeft + x;
    const top = bounds.top + pane.clientTop - pane.scrollTop + y;
    const next = new Set(drag.additive ? drag.previous : []);
    for (const row of pane.querySelectorAll<HTMLElement>(fileRow)) {
      const rect = row.getBoundingClientRect();
      const name = row.dataset.fileName;
      if (name && rect.left < left + width && rect.right > left && rect.top < top + height && rect.bottom > top) next.add(name);
    }
    setBox({ x, y, width, height });
    if (next.size !== drag.selection.size || [...next].some((name) => !drag.selection.has(name))) {
      drag.selection = next;
      options.onSelect(next);
    }
  }

  function autoScroll(now: number) {
    frame = undefined;
    const drag = gesture;
    if (!drag?.active) return;
    const { pane, point } = drag;
    const top = pane.getBoundingClientRect().top + pane.clientTop;
    const relative = point.y - top;
    const edge = relative < edgeSize ? relative - edgeSize : Math.max(0, relative - (pane.clientHeight - edgeSize));
    const elapsed = drag.lastFrame ? Math.min(32, now - drag.lastFrame) : 16;
    drag.lastFrame = now;
    const before = pane.scrollTop;
    pane.scrollTop += Math.max(-edgeSize, Math.min(edgeSize, edge)) * elapsed / 32;
    if (pane.scrollTop !== before) frame = requestAnimationFrame(autoScroll);
  }

  const onPointerDown = (event: PointerEvent & { currentTarget: HTMLElement }) => {
    const pane = event.currentTarget;
    const target = event.target;
    if (event.button !== 0 || !event.isPrimary || event.pointerType === 'touch' || event.shiftKey || event.altKey || !options.enabled()) return;
    if (!(target instanceof Element) || !pane.contains(target) || target.closest(control)) return;
    const start = { x: event.clientX, y: event.clientY };
    const previous = options.picked();
    gesture = { pointer: event.pointerId, pane, start, origin: panePoint(pane, start), point: start, previous, additive: event.ctrlKey || event.metaKey, active: false, selection: previous, lastFrame: 0 };
  };
  const onPointerMove = (event: PointerEvent) => {
    const drag = gesture;
    if (!drag || event.pointerId !== drag.pointer) return;
    if (!(event.buttons & 1) || !options.enabled()) { finish(); return; }
    drag.point = { x: event.clientX, y: event.clientY };
    if (!drag.active) {
      if (Math.hypot(drag.point.x - drag.start.x, drag.point.y - drag.start.y) < dragThreshold) return;
      // Capturing only after the threshold keeps ordinary row clicks intact. The drag's
      // eventual click is targeted at the pane instead of opening the file underneath it.
      drag.pane.setPointerCapture(drag.pointer);
      drag.pane.focus({ preventScroll: true });
      drag.active = true;
    }
    update(drag);
    if (frame === undefined) frame = requestAnimationFrame(autoScroll);
  };
  const onPointerUp = (event: PointerEvent) => { if (event.pointerId === gesture?.pointer) finish(); };
  const onPointerCancel = (event: PointerEvent) => { if (event.pointerId === gesture?.pointer) finish(true); };
  const onPointerLeave = () => { if (!gesture?.active) finish(); };
  const onScroll = () => { if (gesture?.active) update(gesture); };
  const escape = () => {
    if (!gesture?.active) return false;
    finish(true);
    return true;
  };

  return { box, finish, escape, onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onPointerLeave, onScroll };
}
