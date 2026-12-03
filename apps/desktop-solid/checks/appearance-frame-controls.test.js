import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { cleanTweaks } from '../src/features/settings/theme-tweaks';
import { resolveThemeTokens, defaultTheme } from '../src/features/settings/theme-model';

const appearance = readFileSync(new URL('../src/pages/settings/sections/appearance.tsx', import.meta.url), 'utf8');

test('the frame controls lead with Library only and end with where the bars meet', () => {
  expect(appearance).toContain("const frameKeys: ControlKey[] = ['library', 'rail', 'sidebar', 'titlebar', 'joint'];");
  // Where they meet stays offered in Library only; the strengths do not.
  expect(appearance).toContain("case 'joint': return frame().library || (shownFrame() === 'custom' && applies('rail'));");
  expect(appearance).toContain("setTweak('rail', joint === 'blend' ? { library: true, joint } : 'content')");
});

test('a Library only joint is a valid tweak and draws its own gutter', () => {
  expect(cleanTweaks({ rail: { library: true, joint: 'blend' } }).rail).toEqual({ library: true, joint: 'blend' });
  expect(cleanTweaks({ rail: { library: 'yes' } }).rail).toBeUndefined();
  const blend = resolveThemeTokens({ ...defaultTheme, rail: { library: true, joint: 'blend' } });
  expect(blend['--vesta-board-gutter-fill']).toBe('var(--vesta-color-rail)');
  expect(blend['--vesta-rail-fillet-lift']).toBe('1');
  const clean = resolveThemeTokens({ ...defaultTheme, rail: 'content' });
  expect(clean['--vesta-board-gutter-fill']).toBe('var(--vesta-color-titlebar)');
  expect(clean['--vesta-rail-fillet']).toBe('none');
});

test('What\'s New draws its frame with the shell\'s own rules', () => {
  const frame = readFileSync(new URL('../src/app/frame.css', import.meta.url), 'utf8');
  for (const part of ['scene-window', 'scene-titlebar', 'scene-rail']) expect(frame).toContain(`[data-vesta='${part}']`);
  expect(readFileSync(new URL('../src/app/rail.css', import.meta.url), 'utf8')).toContain('[data-vesta="scene-rail"])::after');
  const scenes = readFileSync(new URL('../src/app/whats-new/scenes.css', import.meta.url), 'utf8');
  expect(scenes).toContain("var(--vesta-board-gutter-fill, transparent)");
});

test('a theme drawn inside another never inherits its frame parts', () => {
  // What's New paints other built-ins inside the live theme: unset parts must be reset, not left out.
  const vesta = resolveThemeTokens({ ...defaultTheme });
  for (const key of ['--vesta-color-rail', '--vesta-rail-fillet-lift', '--vesta-board-gutter-fill', '--vesta-board-gutter-corners']) {
    expect(vesta[key]).toBe('initial');
  }
});
