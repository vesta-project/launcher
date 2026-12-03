import { test, expect } from 'bun:test';
import { readFileSync } from 'node:fs';

// Comments name the same hooks the rules do, so they are dropped before anything is matched.
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** The declarations of the first rule whose selector contains `selector`. */
const rule = (source, selector) => {
  const match = source.match(new RegExp(`[^{}]*${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^{}]*\\{([^}]*)\\}`));
  if (!match) throw new Error(`No rule for ${selector}`);
  return match[1];
};

const css = read('ui/components/button/button.css');
test('button variants share border-box height and sizes select control tokens', () => {
  const base = css.match(/:where\(\[data-vesta='button'\]\)\s*\{([^}]*)\}/)[1];
  expect(base).toMatch(/box-sizing:\s*border-box/);
  expect(base).toMatch(/block-size:\s*var\(--button-height\)/);
  expect(base).toMatch(/--button-height:\s*var\(--vesta-size-control-md\)/);
  for (const size of ['sm', 'lg']) {
    expect(css).toMatch(new RegExp(`data-size='${size}'[\\s\\S]*?--button-height:\\s*var\\(--vesta-size-control-${size}\\)`));
  }
  for (const variant of ['outline', 'ghost']) {
    const declarations = css.match(new RegExp(`data-variant='${variant}'[^{}]*\\{([^}]*)\\}`))[1];
    expect(declarations).not.toMatch(/(?:block-size|height|box-sizing)\s*:/);
  }
});

test('press feedback scales enabled controls on pointer press', () => {
  const button = rule(css, ":where([data-vesta='button'])");
  expect(button).toContain('transform var(--vesta-duration-press) var(--vesta-ease-out)');
  expect(rule(css, ":not(:disabled, [data-disabled], :focus-visible):active"))
    .toContain('transform: scale(var(--vesta-motion-press-scale))');
  const rail = read('src/app/rail.css');
  expect(rule(rail, '[data-vesta="rail-pin"]):where(:active:not(:focus-visible))'))
    .toContain('transform: scale(var(--vesta-motion-press-scale))');
});

test('overlays enter on template curves and exit on the fast non-spring curve', () => {
  const overlay = read('ui/components/overlay/overlay.css');
  expect(rule(overlay, "[data-vesta='tooltip'])[data-expanded]"))
    .toContain('var(--vesta-duration-normal) var(--vesta-ease-enter)');
  expect(rule(overlay, "[data-vesta='dialog'])[data-expanded]"))
    .toContain('vesta-dialog-enter var(--vesta-duration-slow) var(--vesta-ease-enter)');
  expect(rule(overlay, "[data-vesta='toast'])[data-closed]"))
    .toContain('var(--vesta-duration-fast) var(--vesta-ease-out)');
  expect(rule(overlay, '@keyframes vesta-dialog-enter'))
    .toContain('translateY(var(--vesta-motion-distance)) scale(var(--vesta-motion-enter-scale))');
});

test('activity and inbox rows animate only when marked at insertion', () => {
  const activity = read('src/app/status/activity-panel.css');
  const inbox = read('src/app/status/titlebar-status.css');
  for (const [source, row] of [
    [activity, ":where([data-vesta='activity-row'])"],
    [activity, ":where([data-vesta='activity-recent-row'])"],
    [inbox, ':where([data-vesta="inbox-row"])'],
  ]) {
    expect(rule(source, row)).not.toContain('animation:');
    expect(source).toMatch(/\[data-enter\]\s*\{\s*animation: activity-row-in/);
  }
});

// Trimmed labels used to lose their descenders: `overflow: hidden` clips both axes, and a
// fixed block-size leaves no room for the line box. Clip across, grow down.
const trimmed = {
  'breadcrumb label': ["ui/components/breadcrumb/breadcrumb.css", "[data-vesta='breadcrumb-label']"],
  'browse tag': ['src/pages/browse/browse.css', "[data-vesta='browse-tag'] > span"],
  'browse chip': ['src/pages/browse/search-field.css', ":where([data-vesta='browse-chip-body'])"],
  'server files trail': ['src/pages/servers/tabs/files-tab.css', '.server-files-crumbs'],
};
for (const [name, [path, selector]] of Object.entries(trimmed)) {
  test(`${name} is clipped across without cutting the line off`, () => {
    const declarations = rule(read(path), selector);
    expect(declarations).toMatch(/overflow:\s*clip visible/);
    expect(declarations).not.toMatch(/overflow:\s*hidden/);
  });
}

// Segmented labels wrap onto a second line in tight spots instead of clipping or scrolling.
test('segmented text wraps instead of clipping', () => {
  const declarations = rule(read('ui/components/segmented-control/segmented-control.css'), "[data-vesta='segmented-text']");
  expect(declarations).toMatch(/overflow-wrap:\s*anywhere/);
  expect(declarations).not.toMatch(/overflow:\s*(hidden|clip)/);
});

test('the breadcrumb trail puts every label in the same centred box', () => {
  const markup = read('ui/components/breadcrumb/breadcrumb.tsx');
  // Both the link and the current-page branch, so a trail of mixed items shares one baseline.
  expect(markup.match(/data-vesta="breadcrumb-label"/g)).toHaveLength(2);
  const link = rule(read('ui/components/breadcrumb/breadcrumb.css'), "[data-vesta='breadcrumb-link']");
  expect(link).toMatch(/display:\s*inline-flex/);
  expect(link).toMatch(/align-items:\s*center/);
  // The ellipsis belongs to the inner label now; leaving it here would clip the icon too.
  expect(link).not.toMatch(/text-overflow|overflow\s*:/);
});

test('browse pills and chips grow with their text instead of a pinned height', () => {
  for (const [path, selector] of [
    ['src/pages/browse/browse.css', "[data-vesta='browse-tag']"],
    ['src/pages/browse/search-field.css', "[data-vesta='browse-chip']"],
  ]) {
    const declarations = rule(read(path), selector);
    expect(declarations).toMatch(/min-block-size:\s*20px/);
    expect(declarations).not.toMatch(/^\s*block-size:/m);
    expect(declarations).toMatch(/line-height:\s*var\(--vesta-leading-normal\)/);
  }
});

test('browse source icons sit at the sm control size the rest of the toolbar uses', () => {
  const sources = rule(read('src/pages/browse/browse.css'), '.browse-sources');
  // An override here made the group taller than the sort and layout controls beside it.
  expect(sources).not.toMatch(/--segmented-height/);
  expect(read('ui/components/segmented-control/segmented-control.css'))
    .toMatch(/data-size='sm'[\s\S]*?--segmented-height:\s*var\(--vesta-size-control-sm\)/);
});

test('rich text keeps an authored image height and only scales the ones without one', () => {
  const richText = read('src/pages/browse/project/rich-text.css');
  expect(rule(richText, "[data-vesta='rich-text']) :where(img)")).not.toMatch(/block-size/);
  // height alone is the provider's own sizing; width+height only states the ratio.
  expect(richText).toMatch(/img:not\(\[height\]\),\s*img\[width\]\[height\]\)\s*\{\s*block-size:\s*auto/);
});

test('changelog notes read at their own size and the columns get a real row to fill', () => {
  const changelog = read('src/pages/settings/sections/changelog-dialog.css');
  expect(rule(changelog, ".changelog-dialog :where([data-vesta='changelog-notes'])"))
    .toMatch(/--rich-text-size:\s*var\(--vesta-text-lg\)/);
  const grid = rule(changelog, "[data-vesta='changelog']");
  expect(grid).toMatch(/grid-template-columns:\s*minmax\(150px, 21%\) minmax\(0, 1fr\)/);
  expect(grid).toMatch(/grid-template-rows:\s*minmax\(0, 1fr\)/);
});

test('the instance version notes do not borrow the changelog dialog hook', () => {
  const versions = read('src/pages/library/instance/versions-tab.css');
  expect(versions).not.toMatch(/data-vesta='changelog'/);
  expect(read('src/pages/library/instance/versions-tab.tsx')).not.toMatch(/data-vesta="changelog"/);
});

test('the status pill has the free titlebar column to widen into, and the breadcrumb measures its items', () => {
  const titlebar = read('src/app/titlebar.css');
  expect(titlebar).toMatch(/titlebar-end'\]\) \{\s*grid-column: 2 \/ 4;/);
  const source = read('src/app/titlebar.tsx');
  expect(source).toContain('const right = visibleExtent(end, rtl);');
  expect(source).toContain('[data-vesta="status-pill"]');
});

test('a narrow activity bar shows the progress ring alone, not over the instance icon', () => {
  // Equal specificity: the icon's base rule must come before the container rules that hide it.
  const pill = read('src/app/status/status-pill.css');
  const base = pill.indexOf(':where([data-vesta="activity-icon"]) {');
  const narrow = pill.indexOf('@container status-pill (max-width: 104px)');
  expect(base).toBeGreaterThan(-1);
  expect(base).toBeLessThan(narrow);
});

test('a narrow window halves the frame gutter, and toasts follow it clear of the sidebar', () => {
  // A fixed cap hid the theme's frame setting in narrow windows.
  const shell = read('src/app/shell.css');
  expect(shell).toContain('--shell-sheet-inset: calc(clamp(0px, var(--vesta-frame-inset, 16px), 32px) / 2);');
  expect(shell).not.toMatch(/--shell-sheet-inset: min\(/);
  // The toast region lives outside the shell's container, so it follows the window instead.
  const runtime = read('src/features/settings/theme-runtime.css');
  const narrow = runtime.slice(runtime.indexOf('@media (max-width: 640px)'));
  expect(narrow).toContain('var(--vesta-frame-inset, 16px), 32px) / 2');
  expect(narrow).toContain('max-inline-size: calc(100% - 52px - var(--toast-margin) * 2)');
});

test('a narrow ready pill drops its extra icons, then the Play button, instead of clipping them', () => {
  const pill = read('src/app/status/status-pill.css');
  const at = (width) => pill.slice(pill.indexOf(`@container status-pill (max-width: ${width}px)`));
  expect(at(104)).toMatch(/data-face="ready"\]\)\s*:where\(\[data-vesta="status-pill-stack"\]\) > :where\(\[data-vesta="activity-icon"\]:nth-child\(n \+ 2\)/);
  expect(rule(at(56), ':where([data-vesta="status-pill-play"])')).toContain('display: none');
});
