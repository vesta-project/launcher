import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { cleanTweaks } from '../src/features/settings/theme-tweaks';
import { resolveThemeTokens, defaultTheme } from '../src/features/settings/theme-model';

const appearance = readFileSync(new URL('../src/pages/settings/sections/appearance.tsx', import.meta.url), 'utf8');

test('the frame controls lead with Library only and end with where the bars meet', () => {
  expect(appearance).toContain("const frameKeys: ControlKey[] = ['library', 'rail', 'sidebar', 'titlebar', 'joint'];");
  // Where they meet stays offered in Library only; the strengths do not.
  // Library only: the bars are switches, and where they meet needs both of them on.
  expect(appearance).toContain("case 'sidebar': case 'titlebar': return frame().library || (shownFrame() === 'custom' && applies('rail'));");
  expect(appearance).toContain("case 'joint': return frame().library ? frame().sidebar !== 0 && frame().titlebar !== 0");
  // The row picks the switch or the slider itself, so a row that stays on screen follows Library only.
  for (const bar of ["sidebar", "titlebar"]) {
    expect(appearance).toContain(`<Show when={frame().library} fallback={<Range name="${bar}"`);
    expect(appearance).toContain(`<BarSwitch name="${bar}" />`);
  }
});

test('a Library only joint is a valid tweak and draws its own gutter', () => {
  expect(cleanTweaks({ rail: { library: true, sidebar: 0, joint: 'blend' } }).rail).toEqual({ library: true, sidebar: 0, joint: 'blend' });
  expect(cleanTweaks({ rail: { library: 'yes' } }).rail).toBeUndefined();
  // The frame as usual with a ring of plain canvas round the page, under the frame's hairlines and
  // never a fill under the page, so the background shows through the library. Blend keeps the
  // rounded corner and the edge hairline, Clean the seam's hairline, as without Library only.
  const blend = resolveThemeTokens({ ...defaultTheme, rail: { library: true, joint: 'blend' } });
  expect(blend['--vesta-frame-gutter']).toBe('initial');
  expect(blend['--vesta-board-ring']).toBe('var(--vesta-color-canvas)');
  expect(blend['--vesta-board-gutter-corners']).toBe('none');
  expect(blend['--vesta-frame-edge']).toContain('var(--vesta-color-text)');
  expect(blend['--vesta-board-fillet-fill']).toContain('var(--vesta-color-titlebar');
  expect(blend['--vesta-frame-seam']).toBe('initial');
  expect(blend['--vesta-color-rail']).toBe('initial');
  const clean = resolveThemeTokens({ ...defaultTheme, rail: { library: true, joint: 'clean' } });
  expect(clean['--vesta-rail-fillet']).toBe('none');
  expect(clean['--vesta-frame-seam']).not.toBe('initial');
  // A bar switched off goes into the plain surround: the gutter's canvas, no fillet and no hairline.
  // The other bar keeps the frame colour.
  const off = resolveThemeTokens({ ...defaultTheme, rail: { library: true, sidebar: 0, joint: 'blend' } });
  expect(off['--vesta-color-rail']).toBe('var(--vesta-color-canvas)');
  expect(off['--vesta-color-titlebar']).toBe('initial');
  expect(off['--vesta-rail-fillet']).toBe('none');
  expect([off['--vesta-frame-seam'], off['--vesta-frame-edge']]).toEqual(['initial', 'initial']);
  const bothOff = resolveThemeTokens({ ...defaultTheme, rail: { library: true, sidebar: 0, titlebar: 0, joint: 'blend' } });
  expect(bothOff['--vesta-color-titlebar']).toBe('var(--vesta-color-canvas)');
});

test('What\'s New draws its frame with the shell\'s own rules', () => {
  const frame = readFileSync(new URL('../src/app/frame.css', import.meta.url), 'utf8');
  for (const part of ['scene-window', 'scene-titlebar', 'scene-rail']) expect(frame).toContain(`[data-vesta='${part}']`);
  expect(readFileSync(new URL('../src/app/rail.css', import.meta.url), 'utf8')).toContain('[data-vesta="scene-rail"])::after');
  const scenes = readFileSync(new URL('../src/app/whats-new/scenes.css', import.meta.url), 'utf8');
  expect(scenes).toContain("var(--vesta-board-ring, transparent)");
  const board = readFileSync(new URL('../src/components/board.css', import.meta.url), 'utf8');
  // The ring is painted under the edge hairlines, in the same background.
  expect(board.indexOf('var(--frame-edge-top) var(--board-fillet) 0')).toBeLessThan(board.indexOf('var(--board-ring-layers),'));
});

test('a theme drawn inside another never inherits its frame parts', () => {
  // What's New paints other built-ins inside the live theme: unset parts must be reset, not left out.
  const vesta = resolveThemeTokens({ ...defaultTheme });
  for (const key of ['--vesta-color-rail', '--vesta-rail-fillet-lift', '--vesta-board-gutter-fill', '--vesta-board-gutter-corners', '--vesta-board-ring']) {
    expect(vesta[key]).toBe('initial');
  }
});
