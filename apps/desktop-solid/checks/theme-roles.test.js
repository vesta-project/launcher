import { expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { colorRoles, frameChoice, frameLook, mergeRail, resolveRoles, resolveThemeRecipe, solidFrame, themeModes } from '../src/features/settings/theme-roles';
import { clampContrast, composite, fullHex, toOklch } from '../src/features/settings/theme-colors';
import { settleStop } from '../src/features/settings/theme-gradient';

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
  // A file with no sidebar setting gets Vesta's solid frame; see-through is a choice: both bars at
  // no strength, over the frame colour or the background.
  expect(resolveRoles(dark, {}, {}, 'dark').roles).toMatchObject({ rail: dark.frame, titlebar: dark.frame });
  const open = resolveRoles(dark, { rail: 'transparent' }, {}, 'dark');
  expect(open.roles).toMatchObject({ rail: dark.frame, titlebar: dark.frame, 'rail-edge': 'transparent', board: '#222222c2' });
  expect(open.tokens['--vesta-frame-sidebar']).toBe('0');
  expect(open.tokens['--vesta-frame-titlebar']).toBe('0');
  expect(open.tokens['--vesta-frame-ramp']).toBeUndefined();
  expect(open.tokens['--vesta-color-canvas-fill']).toBe(fullHex(dark.frame));
  const solid = resolveRoles(dark, { rail: 'solid', finish: 'frosted' }, { 'rail-edge': '#aaa' }, 'dark');
  expect(solid.roles).toMatchObject({ rail: dark.frame, titlebar: dark.frame, 'rail-edge': '#aaa', board: '#222222e0' });
  // A solid frame is one bar with a hairline round its inner edge, and the gutter steps away from
  // it, so it reads even when frame and page are one colour.
  expect(solid.tokens['--vesta-frame-edge']).toMatch(/^#[0-9a-f]{6}1f$/);
  expect(solid.tokens['--vesta-color-canvas-fill']).not.toBe(fullHex(dark.frame));
  expect(Math.abs(toOklch(solid.tokens['--vesta-color-canvas-fill'])[0] - toOklch(dark.frame)[0])).toBeCloseTo(0.04, 2);
  const same = { frame: '#f6f8fa', paper: '#f6f8fa', ink: '#1a2228', accent: '#2f7de1' };
  const pale = resolveRoles(same, { rail: 'solid' }, {}, 'light').tokens['--vesta-color-canvas-fill'];
  expect(toOklch(pale)[0]).toBeLessThan(toOklch(same.frame)[0]);
  const content = resolveRoles(dark, { rail: 'content', finish: 'flat' }, { titlebar: '#123' }, 'dark');
  // Library only: a bar that is on is painted like the page, one switched off is the frame round it.
  expect(content.roles).toMatchObject({ rail: content.tokens['--vesta-color-canvas'], titlebar: '#123', board: dark.paper });
  const own = resolveRoles(dark, { rail: 'content' }, {}, 'dark');
  expect(own.roles.rail).toBe(dark.frame);
  expect(own.roles.titlebar).toBe(composite(dark.paper, dark.frame, 194 / 255));
  // A sidebar left on keeps the page colour whether the titlebar is on or off.
  const titleOff = resolveRoles(dark, { rail: { library: true, titlebar: 0 } }, {}, 'dark');
  expect([titleOff.roles.rail, titleOff.roles.titlebar]).toEqual([own.roles.titlebar, dark.frame]);
  expect(content.tokens['--vesta-rail-fillet']).toBe('none');
  expect(content.tokens['--vesta-board-gutter-corners']).toBe('none');
  // Library only: a ring of plain canvas round the page under the frame's hairlines, never a fill
  // under it, so the background shows through the library.
  expect(content.tokens['--vesta-frame-gutter']).toBe('transparent');
  expect(content.tokens['--vesta-board-ring']).toBe('var(--vesta-color-canvas)');
  expect(resolveRoles(dark, {}, { rail: '#ABC', titlebar: '#aabbcc' }, 'dark').tokens['--vesta-rail-fillet']).toBe('""');
  // Switched off, a sidebar is the surround even where the theme colours it; switched on, its colour shows.
  expect(resolveRoles(dark, { rail: 'content' }, { rail: '#abc' }, 'dark').roles.rail).toBe(dark.frame);
  expect(resolveRoles(dark, { rail: 'solid' }, { rail: '#abc' }, 'dark').roles.rail).toBe('#abc');
  // A sidebar switched off meets the titlebar in a straight seam with no hairline.
  expect(content.tokens['--vesta-frame-seam']).toBeUndefined();
  expect(resolveRoles(dark, { rail: { library: true, joint: 'clean' } }, {}, 'dark').tokens['--vesta-frame-seam']).toMatch(/^#[0-9a-f]{6}1f$/);
});

test('two strengths, and a blend or a clean edge where they differ', () => {
  const bars = { sidebar: 0, titlebar: 60 };
  const blend = resolveRoles(dark, { rail: bars }, {}, 'dark').tokens;
  expect(blend).toMatchObject({ '--vesta-frame-sidebar': '0', '--vesta-frame-titlebar': '60', '--vesta-frame-ramp': '150px', '--vesta-rail-fillet': '""' });
  expect(blend['--vesta-frame-seam']).toBeUndefined();
  const clean = resolveRoles(dark, { rail: { ...bars, joint: 'clean' } }, {}, 'dark').tokens;
  expect(clean).toMatchObject({ '--vesta-rail-fillet': 'none', '--vesta-frame-edge': 'transparent' });
  expect(clean['--vesta-frame-seam']).toMatch(/^#[0-9a-f]{6}1f$/);
  expect(clean['--vesta-frame-ramp']).toBeUndefined();
  // Equal strengths are one bar with the rounded joint, unless a clean edge is chosen between them.
  const even = resolveRoles(dark, { rail: { sidebar: 55, titlebar: 55 } }, {}, 'dark').tokens;
  expect(even['--vesta-frame-seam'] ?? even['--vesta-frame-ramp']).toBeUndefined();
  expect(even['--vesta-rail-fillet']).toBe('""');
  const apart = resolveRoles(dark, { rail: { sidebar: 100, titlebar: 100, joint: 'clean' } }, {}, 'dark').tokens;
  expect(apart['--vesta-frame-seam']).toMatch(/^#[0-9a-f]{6}1f$/);
  expect(apart['--vesta-rail-fillet']).toBe('none');
  // A theme's own clean edge (Mono) waits for strengths that differ.
  const ruled = { ...solidFrame, joint: 'clean' };
  expect(frameLook('auto', ruled).joint).toBe('blend');
  expect(frameLook({ sidebar: 20 }, ruled).joint).toBe('clean');
  expect(frameLook({ sidebar: 100, joint: 'clean' }, ruled).joint).toBe('clean');
  expect(frameChoice(frameLook({ joint: 'clean' }))).toEqual({ sidebar: 100, titlebar: 100, joint: 'clean' });
  // The old names still read, and parts left out or out of range come from the theme's own.
  const own = { sidebar: 0, titlebar: 30, joint: 'blend', library: false };
  expect(frameLook('auto', own)).toBe(own);
  expect(frameLook('solid', own)).toMatchObject({ sidebar: 100, titlebar: 100, library: false });
  expect(frameLook('transparent', own)).toMatchObject({ sidebar: 0, titlebar: 30 });
  expect(frameLook('transparent')).toMatchObject({ sidebar: 0, titlebar: 0 });
  expect(frameLook('titlebar', own)).toEqual(frameLook('transparent', own));
  expect(frameLook('content', own)).toMatchObject({ sidebar: 0, titlebar: 100, library: true });
  expect(frameLook({ titlebar: 140, joint: 'round' }, own)).toEqual({ ...own, titlebar: 100 });
  // A written-out choice reads back as the same look.
  for (const look of [solidFrame, own, { ...own, joint: 'clean' }, frameLook('content', own)]) {
    expect(frameLook(frameChoice(look), own)).toMatchObject(look);
  }
  expect(mergeRail({ sidebar: 20, joint: 'clean' }, { titlebar: 10 })).toEqual({ sidebar: 20, titlebar: 10, joint: 'clean' });
  expect(mergeRail({ sidebar: 20 }, 'content')).toBe('content');
  expect(mergeRail('transparent', { titlebar: 10 })).toEqual({ sidebar: 0, titlebar: 10 });
});

test('the sidebar and titlebar text reads on the frame at every strength over the background', () => {
  const pale = { frame: '#d8dde2', paper: '#f6f8fa', ink: '#1a2228', accent: '#2f7de1' };
  const picked = ['#ff0000', '#00ffcc'];
  for (const [colours, scheme] of [[dark, 'dark'], [pale, 'light']]) {
    const background = { angle: 135, stops: picked.map((stop) => settleStop(stop, colours.frame)) };
    for (const strength of [0, 15, 55, 100]) {
      for (const titlebar of [0, 100]) {
        const { roles } = resolveRoles(colours, { rail: { sidebar: strength, titlebar, joint: 'clean' } }, {}, scheme, background);
        for (const stop of background.stops) {
          const under = composite(roles.frame, stop, strength / 100);
          expect(clampContrast(roles['rail-ink'], 4.5, under)).toBe(roles['rail-ink']);
        }
      }
    }
  }
});

test('the sidebar style, not the finish, decides where the background shows', () => {
  const background = { kind: 'linear', angle: 135, stops: ['#203040', '#402030'] };
  const field = (rail, finish) => resolveRoles(dark, { rail, finish }, {}, 'dark', background).tokens['--vesta-theme-field-scale'];
  for (const finish of ['glass', 'frosted', 'flat']) {
    expect(field('solid', finish)).toBe('100%');
    expect(field('transparent', finish)).toBe('35%');
    expect(field('content', finish)).toBe('35%');
  }
  // With no background there is nothing to show through.
  expect(resolveRoles(dark, { rail: 'content' }, {}, 'dark').tokens['--vesta-theme-field-scale']).toBe('100%');
});

test('v2 frames take the window effect, and the tint never thins past readable frame text', () => {
  const solid = resolveRoles(dark, { rail: 'solid', finish: 'flat' }, {}, 'dark');
  expect(solid.tokens['--vesta-theme-opaque-panel']).toBe(fullHex(solid.roles.board));
  const content = resolveRoles(dark, { rail: 'content', finish: 'glass' }, {}, 'dark');
  expect(content.tokens['--vesta-theme-opaque-rail']).toBe(content.tokens['--vesta-color-canvas']);
  // The page sits over the surround.
  expect(content.tokens['--vesta-theme-opaque-panel']).toBe(composite(dark.paper, content.tokens['--vesta-color-canvas'], 194 / 255));
  const clear = resolveRoles(dark, { rail: 'solid' }, { titlebar: 'transparent', rail: 'transparent' }, 'dark');
  expect(clear.roles.titlebar).toBe('transparent');
  expect(clear.roles.rail).toBe('transparent');
  expect(clear.tokens['--vesta-theme-opaque-titlebar']).toBe(dark.frame);
  expect(clear.tokens['--vesta-theme-opaque-rail']).toBe(dark.frame);
  // A pale frame with dark text over a dark material needs more tint than a dark frame does.
  const pale = { frame: '#d8dde2', paper: '#f6f8fa', ink: '#1a2228', accent: '#2f7de1' };
  const floor = (colours, scheme) => Number.parseFloat(resolveRoles(colours, {}, {}, scheme, undefined, true).tokens['--vesta-theme-canvas-floor']);
  expect(floor(dark, 'dark')).toBeLessThanOrEqual(30);
  expect(floor(pale, 'dark')).toBeGreaterThan(floor(dark, 'dark'));
  for (const [colours, scheme] of [[dark, 'dark'], [pale, 'dark'], [pale, 'light']]) {
    const { roles, tokens } = resolveRoles(colours, {}, {}, scheme, undefined, true);
    const alpha = Number.parseFloat(tokens['--vesta-theme-canvas-floor']) / 100;
    for (const material of scheme === 'dark' ? ['#202020', '#2c2c2c'] : ['#f3f3f3', '#e4e4e4']) {
      const tint = composite(roles.frame, material, alpha);
      expect(clampContrast(roles['frame-ink'], 4.5, tint)).toBe(roles['frame-ink']);
    }
  }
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

test('Library only switches each bar and keeps a choice of where they meet', () => {
  // "content" stays the look it always was: sidebar like the page, titlebar on, a straight seam.
  expect(frameLook('content')).toMatchObject({ library: true, joint: 'clean', sidebar: 0, titlebar: 100 });
  const both = frameLook({ library: true, joint: 'blend' });
  expect(both).toMatchObject({ library: true, joint: 'blend', sidebar: 100, titlebar: 100 });
  expect(frameChoice(both)).toEqual({ library: true, sidebar: 100, titlebar: 100, joint: 'blend' });
  // A bar is on or off, never a strength.
  expect(frameLook({ library: true, titlebar: 40 }).titlebar).toBe(100);
  expect(frameLook({ library: true, titlebar: 0 }).titlebar).toBe(0);
  expect(frameChoice(frameLook('content'))).toBe('content');
  // Strengths written over a Library only file leave it.
  expect(frameLook(mergeRail({ library: true, joint: 'blend' }, { sidebar: 40, titlebar: 40, library: false })).library).toBe(false);
});
