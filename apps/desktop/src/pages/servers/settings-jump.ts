// The settings search jumps to a row by its visible label: once the section has rendered (its
// data may still be loading), scroll the row into view and flash it. A label that never shows
// (a row the role or server hides) leaves the section open, which is the best place to look.

const LABELS = [
  '[data-vesta="setting-row-label"]',
  '[data-vesta="field-label"]',
  '[data-vesta="prefs-card-header"] h3',
  '[data-server-group] h3',
  'label',
  'h2',
  'h3',
].join(', ');
const TARGETS = '[data-vesta="setting-row"], [data-vesta="server-setting-block"], [data-vesta="server-identity"], [data-vesta="prefs-card"]';
const FLASH_MS = 1600;
const WAIT_MS = 4000;

const norm = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

/** The row (or panel) whose label reads `text`, inside `root`. */
export function findSetting(root: ParentNode, text: string): HTMLElement | null {
  const wanted = norm(text);
  for (const label of root.querySelectorAll<HTMLElement>(LABELS)) {
    if (norm(label.textContent) !== wanted) continue;
    // A panel title flashes the whole panel; a row label flashes its row.
    const header = label.closest('[data-vesta="prefs-card-header"], [data-server-group]');
    if (header) return header.closest<HTMLElement>('[data-vesta="prefs-card"]') ?? label;
    return label.closest<HTMLElement>(TARGETS) ?? label;
  }
  return null;
}

/** Waits for the row to appear in `root()`, then scrolls to and flashes it. Returns a cancel function. */
export function jumpToSetting(root: () => HTMLElement | undefined, text: string): () => void {
  const deadline = performance.now() + WAIT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let flashed: HTMLElement | null = null;
  const tick = () => {
    const container = root();
    const target = container ? findSetting(container, text) : null;
    if (target) {
      flashed = target;
      target.scrollIntoView({ block: 'center', behavior: 'smooth' });
      target.setAttribute('data-search-flash', '');
      timer = setTimeout(() => target.removeAttribute('data-search-flash'), FLASH_MS);
      return;
    }
    if (performance.now() < deadline) timer = setTimeout(tick, 100);
  };
  timer = setTimeout(tick, 0);
  return () => { clearTimeout(timer); flashed?.removeAttribute('data-search-flash'); };
}
