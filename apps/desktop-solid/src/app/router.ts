import { createSignal } from 'solid-js';
import { normalizeServerPath } from './routes';

// Hash routing: no server rewrites needed in the packaged app, and the browser's
// own history gives back/forward for free. Guarded so the static prerender can import it.
const hasWindow = typeof window !== 'undefined';

const read = () => {
  const raw = (hasWindow ? location.hash.replace(/^#/, '') : '') || '/library';
  const canonical = normalizeServerPath(raw);
  if (hasWindow && canonical !== raw) history.replaceState(history.state, '', `#${canonical}`);
  return canonical;
};

const [path, setPath] = createSignal(read(), { name: 'route' });
export const currentPath = path;

// Each in-app navigation stamps its history entry with a depth, so back can tell an
// entry we pushed from the window's first page (where back would leave the app).
const depth = () => (hasWindow ? ((history.state as { vesta?: number } | null)?.vesta ?? 0) : 0);
const [historyDepth, setHistoryDepth] = createSignal(depth(), {
  name: 'historyDepth',
});

/**
 * One view at a time may hold unsaved work. Its guard sees every attempt to leave the
 * current path and returns false to stay; it then owns asking the user, and navigates
 * to `to` itself if they choose to leave.
 */
type LeaveGuard = (to: string) => boolean;
let leaveGuard: LeaveGuard | undefined;

/** Installs a leave guard; returns the function that removes it. */
export function setLeaveGuard(guard: LeaveGuard) {
  leaveGuard = guard;
  return () => {
    if (leaveGuard === guard) leaveGuard = undefined;
  };
}

const mayLeave = (to: string) => !leaveGuard || leaveGuard(to);

const sync = () => {
  const next = read();
  // Back/forward and hand-edited hashes have already moved the URL: put it back and ask.
  if (next !== path() && !mayLeave(next)) {
    history.replaceState(history.state, '', `#${path()}`);
    return;
  }
  setPath(next);
  setHistoryDepth(depth());
};
// popstate covers back/forward over entries we pushed; hashchange covers a hand-edited hash.
if (hasWindow) {
  window.addEventListener('popstate', sync);
  window.addEventListener('hashchange', sync);
}

/** True when history.back() returns to an earlier page of the launcher. */
export const canGoBack = () => historyDepth() > 0;
/** The preceding in-app entry, preserved when replacing sibling views. */
export const previousPath = () => hasWindow ? (history.state as { from?: string } | null)?.from : undefined;

export type PageId = 'library' | 'browse' | 'create' | 'servers' | 'settings';

export interface Route {
  page: PageId;
  /** Second path segment: an instance id under library, or a section under settings. */
  section?: string;
  /** Third path segment: the tab of an instance. */
  detail?: string;
  /** A world being managed inside the Worlds section, or a Browse project id. */
  item?: string;
  /** Segments after the fourth: a project's tab, or `version/<id>` under a Browse project. */
  rest: string[];
}

const pages: PageId[] = ['library', 'browse', 'create', 'servers', 'settings'];

export function parseRoute(value: string): Route {
  const [page, section, detail, item, ...rest] = value.split('/').filter(Boolean);
  return {
    page: pages.includes(page as PageId) ? (page as PageId) : 'library',
    section,
    detail,
    item,
    rest,
  };
}

export const route = (): Route => parseRoute(path());

/**
 * Navigates immediately: the route signal updates now, not on a later browser event.
 * `replace` swaps the current entry instead of adding one, for moves between sibling views
 * (settings sections) that back should skip over.
 */
export function navigate(to: string, options?: { replace?: boolean }) {
  const canonical = normalizeServerPath(to);
  const replace = options?.replace || canonical !== to;
  to = canonical;
  if (!hasWindow) return false;
  if (read() === to) return true;
  if (!mayLeave(to)) return false;
  // The History API writes the entry and its depth in one step. Assigning location.hash and
  // then stamping it races WebKit's own entry bookkeeping, which left back with a dead step.
  if (replace) history.replaceState({ ...history.state, vesta: depth() }, '', `#${to}`);
  else {
    const next = depth() + 1;
    history.pushState({ vesta: next, from: read() }, '', `#${to}`);
    setHistoryDepth(next);
  }
  setPath(read());
  return true;
}
