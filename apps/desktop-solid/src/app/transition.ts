import { flush } from 'solid-js';
import { reducedMotion } from '../features/settings/reduced-motion';
import { resolveServerLocation } from '../features/servers/shell-model';
import { startMorph, type Morph, type MorphKind } from './page-morph';
import { canGoBack, currentPath, navigate, parseRoute, previousPath, route, type Route } from './router';

/**
 * Which moves are animated. Everything else is instant.
 *   open            a card to its instance or server page
 *   close           that page back to its list, by the titlebar's Back or breadcrumb
 *   settings-open   the page's Settings, or a link into them
 *   settings-close  out of them, by any Back button or a link
 * Only a primary pointer press morphs. Keyboard, shortcuts and the mouse's back button are instant
 * in both directions, as are the rail, tabs and settings sections: they are used too often to wait
 * for. Ways back are shorter (page-morph.css). Reduced motion, a missing part or a card that is cut
 * off make any of them instant.
 */
export function morphKind(from: Route, to: Route): { kind: MorphKind; id: string } | undefined {
  if (from.page !== to.page || (from.page !== 'library' && from.page !== 'servers')) return undefined;
  if (!from.section && to.section) return { kind: 'open', id: to.section };
  if (from.section && !to.section) return { kind: 'close', id: from.section };
  if (!from.section || from.section !== to.section) return undefined;
  const settings = ({ page, detail, item }: Route) =>
    page === 'library' ? detail === 'settings' : resolveServerLocation(detail, item).mode === 'settings';
  if (settings(from) === settings(to)) return undefined;
  return { kind: settings(to) ? 'settings-open' : 'settings-close', id: from.section };
}

interface Run {
  morph?: Morph;
  /** Where the route went, once it has changed. */
  path?: string;
  /** A history step rather than a new place. */
  back: boolean;
}

/** The morph on screen. */
let active: Run | undefined;

function stopMorph() {
  active?.morph?.stop();
  active = undefined;
}

/** Starts the morph between two places, or returns false: the caller then just goes there. */
function tryMorph(to: string, update: () => boolean | Promise<boolean>, back = false) {
  if (!pointerPress || typeof document === 'undefined' || !document.startViewTransition || reducedMotion()) return false;
  const move = morphKind(route(), parseRoute(to));
  if (!move) return false;
  const run: Run = { back };
  run.morph = startMorph(move.kind, move.id, async () => {
    const changed = await update();
    run.path = currentPath();
    return changed;
  }, () => { if (active === run) active = undefined; });
  if (!run.morph) return false;
  active = run;
  return true;
}

const inScene = (target: EventTarget | null) => target instanceof Element && !!target.closest('[data-vesta="scene"]');

let pointerPress = false;
/** A press that ended a morph. The browser aims it at the sheet, not at the control under it. */
let caught = false;
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', (event) => { pointerPress = event.button === 0; }, { capture: true });
  // The second press of a double click on a card is not meant for the page that is arriving.
  window.addEventListener('mousedown', (event) => {
    caught = event.button === 0 && event.detail < 2 && !!active?.morph?.committed && inScene(event.target);
    if (caught) stopMorph();
  }, { capture: true });
  // The page is live again by now, so the press still does what it was aimed at.
  window.addEventListener('click', (event) => {
    if (!caught || event.detail === 0) return;
    caught = false;
    const aimed = document.elementFromPoint(event.clientX, event.clientY);
    if (!aimed || aimed === event.target || !(event.target as Element).contains(aimed)) return;
    event.stopPropagation();
    aimed.dispatchEvent(new MouseEvent('click', event));
  }, { capture: true });
  window.addEventListener('keydown', () => { pointerPress = false; }, { capture: true });
}

/** A route that changed under a running morph (a shortcut, the system's back) ends it. */
export function endStaleMorph(path: string) {
  if (active?.path !== undefined && active.path !== path) stopMorph();
}

/** Whether the route is somewhere else now: writes to it only show after a flush. */
const moved = (from: string) => {
  flush();
  return currentPath() !== from;
};

/** Ordinary navigation commits immediately; `morph` allows the move its animation (see morphKind). */
export function transitionTo(to: string, options?: { replace?: boolean; morph?: boolean }) {
  stopMorph();
  const from = currentPath();
  // A later navigation wins even if this one has not been made yet.
  const go = () => currentPath() === from && navigate(to, options) && moved(from);
  if (!options?.morph || !tryMorph(to, go)) navigate(to, options);
}

/** One step back through history, resolved once the route has followed it. */
const stepBack = () => new Promise<boolean>((resolve) => {
  const from = currentPath();
  const done = () => {
    window.removeEventListener('popstate', done);
    clearTimeout(timer);
    resolve(moved(from));
  };
  const timer = setTimeout(done, 300);
  window.addEventListener('popstate', done);
  history.back();
});

/** Back follows actual tab/page history, with no transition queue. */
export function goBack(fallback: string) {
  if (active?.morph && !active.morph.committed) {
    // The last move has not happened yet: Back calls off a way in; a way back is already going.
    if (!active.back) stopMorph();
    return;
  }
  stopMorph();
  const current = route();
  // Import Back remains the install-flow parent, rather than a previously selected provider.
  if (current.page === 'create' && current.section === 'import' && previousPath() !== '/create') {
    navigate('/create', { replace: true });
    return;
  }
  if (!canGoBack()) {
    transitionTo(fallback, { replace: true, morph: true });
    return;
  }
  const previous = previousPath();
  if (!previous || !tryMorph(previous, stepBack, true)) history.back();
}
