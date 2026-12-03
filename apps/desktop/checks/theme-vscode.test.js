import { expect, test } from 'bun:test';
import { resolveThemeRecipe } from '../src/features/settings/theme-roles';
import theme from './fixtures/vscode-dark-v2.json';

function luminance(color) {
  const rgb = color.slice(1).match(/../g).map((byte) => Number.parseInt(byte, 16) / 255);
  const [r, g, b] = rgb.map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

test('the Rust-mapped VS Code fixture clamps supplied text colors', () => {
  const { roles, tokens } = resolveThemeRecipe(theme);
  expect(contrast(theme.colors.ink, theme.colors.paper)).toBeLessThan(4.5);
  expect(contrast(theme.roles['on-accent'], theme.colors.accent)).toBeLessThan(4.5);
  for (const [ink, surface] of [
    [roles.ink, roles.board],
    [roles.ink, roles.card],
    [roles.ink, roles.sidebar],
    [roles['on-accent'], roles.accent],
    [roles['on-accent'], roles['accent-hover']],
    [roles['selected-ink'], roles.selected],
    [tokens['--vesta-color-overlay-text'], roles.overlay],
  ]) {
    expect(contrast(ink, surface), `${ink} on ${surface}`).toBeGreaterThanOrEqual(4.5);
  }
  expect(contrast(roles.track, roles.board)).toBeGreaterThanOrEqual(1.4);
  expect(contrast(roles.line, roles.board)).toBeGreaterThanOrEqual(1.4);
});

test('an imported pair keeps both schemes in one recipe', () => {
  const light = { colors: { paper: '#ffffff' } };
  const dark = { colors: { paper: '#121212' } };
  const paired = { ...theme, modes: 'both', defaultMode: 'dark', light, dark };
  expect(resolveThemeRecipe(paired, 'light').roles.board).toBe('#ffffff');
  expect(resolveThemeRecipe(paired, 'dark').roles.board).toBe('#121212');
  expect(resolveThemeRecipe(paired).roles.board).toBe('#121212');
});

test('loader text stays readable when a mapped track uses the palette ink', () => {
  const ink = '#ffffff';
  const { roles, tokens } = resolveThemeRecipe({
    ...theme, colors: { ...theme.colors, ink }, roles: { ...theme.roles, track: ink },
  });
  expect(roles.track).toBe('#ffffff');
  expect(contrast(tokens['--vesta-color-track-text'], roles.track)).toBeGreaterThanOrEqual(4.5);
});
