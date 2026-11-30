import { expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { colorRoles, resolveRoles, resolveThemeRecipe, themeModes } from '../src/features/settings/theme-roles';
import { fullHex, toOklch } from '../src/features/settings/theme-colors';

const dark = { frame: '#111', paper: '#222', ink: '#333', accent: '#777' };
const light = { frame: '#eee', paper: '#ddd', ink: '#ccc', accent: '#777' };

function ratio(a, b) {
  const luminance = (color) => {
    const digits = color.slice(1).replace(/^(.)(.)(.)$/, '$1$1$2$2$3$3');
    const channels = digits.match(/../g).map((v) => parseInt(v, 16) / 255);
    const [r, g, b] = channels.map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [low, high] = [luminance(a), luminance(b)].sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
}

test.each([['dark', dark], ['light', light]])('derives every role and clamps low-contrast %s input', (scheme, base) => {
  const { roles, tokens } = resolveRoles(base, { finish: 'flat' }, {}, scheme);
  for (const role of colorRoles) expect(tokens[`--vesta-color-${role}`]).toBe(roles[role]);
  for (const background of [base.paper, roles.board, roles.well, roles.card, roles.sidebar, roles.raised]) {
    expect(ratio(roles.ink, background)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(roles['ink-muted'], background)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(roles['ink-faint'], background)).toBeGreaterThanOrEqual(3);
  }
  expect(ratio(roles['on-accent'], roles.accent)).toBeGreaterThanOrEqual(4.5);
  expect(ratio(roles['on-accent'], roles['accent-hover'])).toBeGreaterThanOrEqual(4.5);
  expect(ratio(roles['accent-ink'], base.paper)).toBeGreaterThanOrEqual(4.5);
  expect(ratio(roles['selected-ink'], roles.selected)).toBeGreaterThanOrEqual(4.5);
  expect(ratio(roles.track, base.paper)).toBeGreaterThanOrEqual(1.4);
  expect(ratio(roles.track, roles.card)).toBeGreaterThanOrEqual(1.4);
  expect(ratio(roles.line, base.paper)).toBeGreaterThanOrEqual(1.4);
});

test('role overrides win and dependent aliases follow them', () => {
  const { roles, tokens } = resolveRoles(dark, { corners: 'square', frameInset: 0, boardEdgeWidth: 3 }, {
    ink: '#222', well: '#abc', raised: '#def', frame: '#123', board: '#234',
    'on-accent': '#777', 'board-edge': '#000 #fff', 'frame-pattern': 'tiles', 'art-backdrop': 'off',
  }, 'dark');
  expect(roles['on-accent']).toBe('#777');
  expect(roles['frame-pattern']).toBe('tiles');
  expect(tokens).toMatchObject({
    '--vesta-color-surface-sunken': '#abc', '--vesta-color-surface-raised': '#def',
    '--vesta-color-text': '#222', '--vesta-color-chrome': '#123', '--vesta-color-panel': '#234',
    '--vesta-color-board-edge': '#000 #fff', '--vesta-board-edge-width': '3px', '--vesta-frame-inset': '0px',
    '--vesta-radius-factor': '0', '--vesta-radius-control': '0px', '--vesta-art-backdrop-opacity': '0',
  });
  expect(Object.values(tokens).every((value) => !value.includes('var('))).toBe(true);
});

test('finish and rail settings resolve independently of the content edge', () => {
  // A file with no sidebar setting gets Vesta's solid frame; see-through is a choice.
  expect(resolveRoles(dark, {}, {}, 'dark').roles).toMatchObject({ rail: dark.frame, titlebar: dark.frame });
  const transparent = resolveRoles(dark, { rail: 'transparent' }, {}, 'dark');
  expect(transparent.roles).toMatchObject({ rail: 'transparent', titlebar: 'transparent', 'rail-edge': 'transparent', board: '#222222c2' });
  expect(transparent.tokens['--vesta-rail-fillet']).toBe('""');
  // A see-through sidebar marks the titlebar with one tint, mostly solid: it only eases in beside
  // the account tile on Windows and Linux. A hairline runs under it; there is no solid frame edge.
  expect(transparent.tokens['--vesta-theme-titlebar-band']).toMatch(/^linear-gradient\(90deg, #[0-9a-f]{6}8c 0, #[0-9a-f]{6} 96px/);
  expect(transparent.tokens['--vesta-titlebar-edge']).toMatch(/^#[0-9a-f]{6}1f$/);
  expect(transparent.tokens['--vesta-frame-edge']).toBe('transparent');
  expect(transparent.tokens['--vesta-color-canvas-fill']).toBe(dark.frame);
  expect(transparent.tokens['--vesta-theme-titlebar-band-solid']).toMatch(/^#[0-9a-f]{6}$/);
  // A solid sidebar, or a theme that paints its own titlebar, has no band.
  expect(resolveRoles(dark, { rail: 'solid' }, {}, 'dark').tokens['--vesta-theme-titlebar-band']).toBeUndefined();
  expect(resolveRoles(dark, { rail: 'transparent' }, { titlebar: '#123456' }, 'dark').tokens['--vesta-theme-titlebar-band']).toBeUndefined();
  const solid = resolveRoles(dark, { rail: 'solid', finish: 'frosted' }, { 'rail-edge': '#aaa' }, 'dark');
  expect(solid.roles).toMatchObject({ rail: dark.frame, titlebar: dark.frame, 'rail-edge': '#aaa', board: '#222222e0' });
  // A solid frame is one bar with a hairline round its inner edge, and the gutter steps away from
  // it, so it reads even when frame and page are one colour.
  expect(solid.tokens['--vesta-frame-edge']).toMatch(/^#[0-9a-f]{6}1f$/);
  expect(solid.tokens['--vesta-titlebar-edge']).toBe('transparent');
  expect(solid.tokens['--vesta-color-canvas-fill']).not.toBe(fullHex(dark.frame));
  expect(Math.abs(toOklch(solid.tokens['--vesta-color-canvas-fill'])[0] - toOklch(dark.frame)[0])).toBeCloseTo(0.04, 2);
  const same = { frame: '#f6f8fa', paper: '#f6f8fa', ink: '#1a2228', accent: '#2f7de1' };
  const pale = resolveRoles(same, { rail: 'solid' }, {}, 'light').tokens['--vesta-color-canvas-fill'];
  expect(toOklch(pale)[0]).toBeLessThan(toOklch(same.frame)[0]);
  const content = resolveRoles(dark, { rail: 'content', finish: 'flat' }, { titlebar: '#123' }, 'dark');
  expect(content.roles).toMatchObject({ rail: dark.paper, titlebar: '#123', board: dark.paper });
  expect(content.tokens['--vesta-rail-fillet']).toBe('none');
  expect(content.tokens['--vesta-board-gutter-corners']).toBe('""');
  expect(content.tokens['--vesta-frame-edge']).toBe('transparent');
  expect(resolveRoles(dark, {}, { rail: '#ABC', titlebar: '#aabbcc' }, 'dark').tokens['--vesta-rail-fillet']).toBe('""');
  expect(resolveRoles(dark, { rail: 'content' }, { rail: '#abc' }, 'dark').roles.rail).toBe('#abc');
});

test('bevels provide distinct raised and sunken edges and can be disabled', () => {
  const roles = ['flat', 'soft', 'classic', 'pixel', 'none'].map((bevel) => resolveRoles(dark, { bevel }, {}, 'dark').roles);
  expect(new Set(roles.map((role) => role['edge-raised'])).size).toBe(5);
  expect(new Set(roles.map((role) => role['edge-sunken'])).size).toBe(5);
  expect(roles.at(-1)['edge-raised']).toBe('0 0 transparent');
  expect(roles.at(-1)['edge-sunken']).toBe('0 0 transparent');
});

test('every bevel is its own material on surfaces too, and selection is never a hard ring', () => {
  const tokens = ['flat', 'soft', 'classic', 'pixel'].map((bevel) => resolveRoles(dark, { bevel }, {}, 'dark').tokens);
  expect(new Set(tokens.map((token) => token['--vesta-edge-surface'])).size).toBe(4);
  // Flat is drawn with lines and nothing else; soft has no outline at all, only light and shadow.
  expect(tokens[0]['--vesta-edge-raised']).not.toContain('px #0');
  expect(tokens[1]['--vesta-edge-raised']).not.toContain('inset 0 0 0 1px #');
  expect(tokens[1]['--vesta-edge-surface']).toContain('0 14px 30px');
  for (const token of tokens) expect(token['--vesta-edge-selected']).not.toMatch(/0 0 0 \dpx/);
});

test('previews default to the declared mode and fixed-mode recipes ignore other schemes', () => {
  const recipe = { colors: dark, roles: { track: '#aaa' }, light: { colors: { paper: '#eee' }, roles: { track: '#555' } } };
  expect(themeModes({ colors: dark })).toEqual({ modes: 'both', defaultMode: 'dark' });
  expect(themeModes(recipe)).toEqual({ modes: 'light', defaultMode: 'light' });
  expect(resolveThemeRecipe(recipe, 'dark').roles.track).toBe('#555');
  const both = { ...recipe, modes: 'both', defaultMode: 'light' };
  expect(themeModes(both)).toEqual({ modes: 'both', defaultMode: 'light' });
  expect(resolveThemeRecipe(both).roles.track).toBe('#555');
  expect(resolveThemeRecipe(both, 'dark').roles.track).toBe('#aaa');
  expect(resolveThemeRecipe(both, 'light').roles.frame).toBe(dark.frame);
});

test('the author schema lists every overridable resolver role', async () => {
  const schema = JSON.parse(await readFile(new URL('../examples/theme-v2.schema.json', import.meta.url), 'utf8'));
  expect(Object.keys(schema.$defs.roles.properties).sort()).toEqual([...colorRoles, 'frame-pattern', 'art-backdrop'].sort());
});
