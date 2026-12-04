import { afterAll, beforeEach, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The real router, rules and morph runner over a hand-made page: no layout engine, no browser.
const app = fileURLToPath(new URL('../', import.meta.url)).replaceAll('\\', '/');
const listeners = new Map();
const on = (type, handler) => { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(handler); };
const off = (type, handler) => listeners.get(type)?.delete(handler);
const fire = (type, event = {}) => { for (const handler of [...(listeners.get(type) ?? [])]) handler(event); };
let entries = [{ hash: '#/library', state: null }];
let index = 0;
globalThis.location = { get hash() { return entries[index].hash; } };
globalThis.history = {
  get state() { return entries[index].state; },
  pushState(state, _, hash) { entries.splice(++index); entries.push({ state, hash }); },
  replaceState(state, _, hash) { entries[index] = { state, hash }; },
  // Like a browser: the step lands later.
  back() { setTimeout(() => { if (index) { index -= 1; fire('popstate'); fire('hashchange'); } }, 0); },
};
globalThis.window = { addEventListener: on, removeEventListener: off };

class Element {
  constructor(hook, id, box, inside = {}) {
    this.dataset = { vesta: hook, ...(id ? { morphId: id } : {}) };
    this.style = { viewTransitionName: '', setProperty() {}, removeProperty() {} };
    this.box = box;
    this.inside = inside;
  }
  getBoundingClientRect() {
    const { x, y, width, height } = this.box;
    return { x, y, width, height, left: x, top: y, right: x + width, bottom: y + height };
  }
  getClientRects() { return this.box.width ? [this.box] : []; }
  closest() { return field; }
  querySelector(selector) { return this.inside[/data-vesta="([^"]+)"/.exec(selector)?.[1]] ?? null; }
  querySelectorAll() { return []; }
  animate() { const animation = { cancel() { added.delete(animation); } }; added.add(animation); return animation; }
}
globalThis.HTMLElement = Element;
globalThis.getComputedStyle = () => ({ direction: 'ltr', borderTopLeftRadius: '8px', borderTopRightRadius: '8px', borderBottomLeftRadius: '8px', borderBottomRightRadius: '8px', borderTopWidth: '1px', borderBottomWidth: '1px' });

const added = new Set();
const field = new Element('board', undefined, { x: 60, y: 40, width: 1100, height: 700 });
let cards, header, root, runs, reduced, path;

const directory = await mkdtemp(join(tmpdir(), 'vesta-transition-'));
afterAll(() => rm(directory, { recursive: true, force: true }));
const built = await Bun.build({
  entrypoints: ['transition-entry'], target: 'bun', conditions: ['browser', 'development'],
  plugins: [{ name: 'transition-boundaries', setup(build) {
    build.onResolve({ filter: /^transition-entry$/ }, ({ path: name }) => ({ path: name, namespace: 'fixture' }));
    build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ loader: 'js', resolveDir: app, contents: `
      export { flush } from 'solid-js';
      export * as router from '${app}src/app/router.ts';
      export * as transition from '${app}src/app/transition.ts';
      export { boxFrames } from '${app}src/app/page-morph.ts';
      export { swapTheme } from '${app}src/features/settings/theme-swap.ts';
    ` }));
    build.onLoad({ filter: /reduced-motion\.ts$/ }, () => ({ loader: 'js', contents: 'export const reducedMotion = () => globalThis.__reduced();' }));
  } }],
});
if (!built.success) throw new AggregateError(built.logs, 'Transition harness failed');
await Bun.write(join(directory, 'harness.mjs'), built.outputs[0]);
globalThis.__reduced = () => reduced;
const { flush, router, transition, boxFrames, swapTheme } = await import(pathToFileURL(join(directory, 'harness.mjs')).href);

const settle = async () => { for (let turn = 0; turn < 6; turn += 1) { await new Promise((resolve) => setTimeout(resolve, 1)); flush(); } };
const press = (button = 0) => fire('pointerdown', { button });
const names = () => [field, ...cards, header].filter((element) => element.style.viewTransitionName).length;
const go = (to) => { router.navigate(to); flush(); };
/** Everything a finished or abandoned morph must leave behind. */
const expectClean = () => {
  expect(names()).toBe(0);
  expect(root.dataset.vestaPageMorph).toBeUndefined();
  expect(added.size).toBe(0);
};

beforeEach(async () => {
  runs = [];
  reduced = false;
  added.clear();
  entries = [{ hash: '#/library', state: null }];
  index = 0;
  fire('popstate');
  flush();
  cards = [new Element('instance-card', 'one', { x: 80, y: 60, width: 200, height: 200 }), new Element('instance-card', 'cut', { x: 80, y: 700, width: 200, height: 200 })];
  header = new Element('instance-header', 'one', { x: 60, y: 40, width: 1100, height: 132 });
  header.parentElement = { lastElementChild: header };
  root = new Element('root', undefined, { x: 0, y: 0, width: 0, height: 0 });
  root.setAttribute = (key) => { root[key] = true; };
  root.removeAttribute = (key) => { delete root[key]; };
  root.hasAttribute = (key) => key === 'data-vesta-reduced-motion' ? reduced : key in root;
  path = () => location.hash.slice(1);
  globalThis.document = {
    documentElement: root,
    getAnimations: () => [{ effect: {
      pseudoElement: '::view-transition-group(vesta-lead)', getKeyframes: () => [{ easing: 'linear' }], setKeyframes() {}, updateTiming() {}, getTiming: () => ({ duration: 340 }),
    } }],
    querySelector: () => null,
    querySelectorAll: (selector) => selector.includes('"board"') ? [field]
      : selector.includes('instance-card') ? (path().split('/').length === 2 ? cards : [])
        : (path().split('/').length > 2 ? [header] : []),
    // Captures first, then asks for the new page a turn later; the test says when it ends.
    startViewTransition(update) {
      let ended;
      const run = { skipped: false, finish: () => ended() };
      const finished = new Promise((resolve) => { ended = resolve; });
      const updateCallbackDone = new Promise((resolve) => setTimeout(resolve, 0)).then(update);
      const view = { updateCallbackDone, finished, ready: updateCallbackDone.then(() => { if (run.skipped) throw Error('skipped'); }), skipTransition() { run.skipped = true; updateCallbackDone.then(ended, ended); } };
      runs.push(run);
      return view;
    },
  };
});

test('a pointer press on a whole card morphs, and leaves nothing behind', async () => {
  press();
  transition.transitionTo('/library/one', { morph: true });
  expect(root.dataset.vestaPageMorph).toBe('open');
  await settle();
  expect(path()).toBe('/library/one');
  expect(header.style.viewTransitionName).toBe('vesta-lead');
  // Two pictures and two held corners.
  expect(added.size).toBe(4);
  runs[0].finish();
  await settle();
  expectClean();
});

test('keyboard, the mouse back button, reduced motion, cut-off cards and plain navigation are instant', async () => {
  const instant = (to, options) => { transition.transitionTo(to, options); flush(); expect(path()).toBe(to); expect(runs).toHaveLength(0); go('/library'); };
  fire('keydown');
  instant('/library/one', { morph: true });
  press(3);
  instant('/library/one', { morph: true });
  press();
  instant('/library/one');
  instant('/library/cut', { morph: true });
  reduced = true;
  instant('/library/one', { morph: true });
  expectClean();
});

test('back reverses for a pointer press and is instant for the mouse back button and keyboard', async () => {
  go('/library/one');
  press();
  transition.goBack('/library');
  expect(root.dataset.vestaPageMorph).toBe('close');
  await settle();
  expect(path()).toBe('/library');
  expect(cards[0].style.viewTransitionName).toBe('vesta-lead');
  runs[0].finish();
  await settle();
  expectClean();
  for (const input of [() => press(3), () => fire('keydown')]) {
    go('/library/one');
    input();
    transition.goBack('/library');
    await settle();
    expect(path()).toBe('/library');
  }
  expect(runs).toHaveLength(1);
});

test('settings fold and unfold with the pointer; sections, tabs and other pages never morph', () => {
  const kind = (from, to) => transition.morphKind(router.parseRoute(from), router.parseRoute(to))?.kind;
  expect(kind('/library/one/worlds', '/library/one/settings')).toBe('settings-open');
  expect(kind('/library/one/settings', '/library/one')).toBe('settings-close');
  expect(kind('/servers/h:s', '/servers/h:s/settings/general')).toBe('settings-open');
  expect(kind('/servers/h:s/settings/general', '/servers/h:s/console')).toBe('settings-close');
  expect(kind('/servers', '/servers/h:s')).toBe('open');
  expect(kind('/servers/h:s/console', '/servers')).toBe('close');
  expect(kind('/servers/h:s/settings/general', '/servers/h:s/settings/software')).toBeUndefined();
  expect(kind('/library/one', '/library/one/worlds')).toBeUndefined();
  expect(kind('/library/one', '/library/two')).toBeUndefined();
  expect(kind('/library/one', '/servers')).toBeUndefined();
  expect(kind('/browse', '/library/one/settings')).toBeUndefined();
});

test('a newer navigation before the page is asked for wins', async () => {
  press();
  transition.transitionTo('/library/one', { morph: true });
  transition.transitionTo('/browse');
  await settle();
  expect(path()).toBe('/browse');
  expect(runs[0].skipped).toBe(true);
  expectClean();
});

test('back before the page is asked for calls the way in off; back mid-morph goes back', async () => {
  press();
  transition.transitionTo('/library/one', { morph: true });
  transition.goBack('/library');
  await settle();
  expect(path()).toBe('/library');
  expectClean();
  transition.transitionTo('/library/one', { morph: true });
  await settle();
  expect(path()).toBe('/library/one');
  press(3);
  transition.goBack('/library');
  expectClean();
  await settle();
  expect(path()).toBe('/library');
});

test('a second back while the first is on its way does not skip a page', async () => {
  go('/browse');
  go('/library');
  go('/library/one');
  press();
  transition.goBack('/library');
  transition.goBack('/library');
  await settle();
  expect(path()).toBe('/library');
});

test('a route changed by something else ends the morph', async () => {
  press();
  transition.transitionTo('/library/one', { morph: true });
  await settle();
  transition.endStaleMorph('/library/one');
  expect(runs[0].skipped).toBe(false);
  go('/browse');
  transition.endStaleMorph('/browse');
  expect(runs[0].skipped).toBe(true);
  expectClean();
});

test('a page still loading has nothing to land on: it just shows', async () => {
  header.dataset.morphId = 'other';
  press();
  transition.transitionTo('/library/one', { morph: true });
  await settle();
  expect(path()).toBe('/library/one');
  expect(runs[0].skipped).toBe(true);
  expectClean();
});

const afterPaint = () => new Promise((resolve) => setTimeout(resolve, 50));
const themeHeld = () => root['data-vesta-theme-swap'];

test('a newer theme skips a pending capture, applies last and owns transition suppression', async () => {
  const painted = [];
  const apply = (id) => () => { expect(themeHeld()).toBe(true); painted.push(id); return id; };
  const first = swapTheme(apply('slate'));
  const second = swapTheme(apply('sorbet'));
  expect(await first).toBe('slate');
  expect(await second).toBe('sorbet');
  expect(runs[0].skipped).toBe(true);
  await afterPaint();
  expect(themeHeld()).toBe(true);
  expect(painted).toEqual(['slate', 'sorbet']);
  runs[1].finish();
  await afterPaint();
  expect(themeHeld()).toBeUndefined();
});

test('reduced motion and a failed capture apply immediately and release suppression', async () => {
  const apply = () => { expect(themeHeld()).toBe(true); return true; };
  reduced = true;
  const instant = swapTheme(apply);
  expect(themeHeld()).toBe(true);
  expect(await instant).toBe(true);
  expect(runs).toHaveLength(0);
  reduced = false;
  document.startViewTransition = () => { throw Error('capture failed'); };
  expect(await swapTheme(apply)).toBe(true);
  await expect(swapTheme(() => { throw Error('apply failed'); })).rejects.toThrow('apply failed');
  await afterPaint();
  expect(themeHeld()).toBeUndefined();
});

test('macOS theme changes apply synchronously even when view transitions are available', async () => {
  const wasTauri = globalThis.isTauri;
  globalThis.isTauri = true;
  window.__VESTA_OS__ = 'macos';
  try {
    let painted = false;
    const applied = swapTheme(() => { painted = true; });
    expect(painted).toBe(true);
    expect(runs).toHaveLength(0);
    await applied;
    await afterPaint();
    expect(themeHeld()).toBeUndefined();
  } finally {
    globalThis.isTauri = wasTauri;
    delete window.__VESTA_OS__;
  }
});

test('theme and page captures stop each other and restore names before the next capture', async () => {
  const first = swapTheme(() => 'slate');
  press();
  transition.transitionTo('/library/one', { morph: true });
  expect(await first).toBe('slate');
  expect(runs[0].skipped).toBe(true);
  await settle();
  expect(header.style.viewTransitionName).toBe('vesta-lead');
  const second = swapTheme(() => 'sorbet');
  expectClean();
  expect(runs[1].skipped).toBe(true);
  expect(await second).toBe('sorbet');
  runs[2].finish();
  await afterPaint();
  expect(themeHeld()).toBeUndefined();
  expectClean();
});

test('the lead box lands exactly, and its pictures never stretch', () => {
  const first = { x: 10, y: 20, width: 200, height: 200 };
  const last = { x: 60, y: 40, width: 1100, height: 132 };
  const { box, pictures } = boxFrames(first, last, [{ ...first, focus: 0.5 }, { ...last, focus: 0.35 }]);
  expect(box[0].transform).toBe(`translate(10px, 20px) scale(${200 / 1100}, ${200 / 132})`);
  expect(box.at(-1).transform).toBe('translate(60px, 40px) scale(1, 1)');
  expect(pictures[1].at(-1).transform).toBe('scale(1, 1) translate(0px, 0px) scale(1)');
  for (const [step, frame] of box.entries()) {
    const [, x, y] = /scale\(([^,]+), ([^)]+)\)$/.exec(frame.transform).map(Number);
    for (const picture of pictures) {
      const [, undoX, undoY, scale] = /^scale\(([^,]+), ([^)]+)\).* scale\(([^)]+)\)$/.exec(picture[step].transform).map(Number);
      expect(x * undoX).toBeCloseTo(1);
      expect(y * undoY).toBeCloseTo(1);
      expect(scale).toBeGreaterThan(0);
    }
  }
});
