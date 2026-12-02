import { expect, test } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { classicAuthorTheme, classicStylesheet } from '../scripts/classic-theme.mjs';
import { generatedThemeStyles, isCurrentAppearance, MAX_THEME_FILE_BYTES, withDraft } from '../src/features/settings/author-theme-model';

test('generated theme tokens live in the lower owned sublayer, not inline', () => {
  expect(generatedThemeStyles({ '--vesta-accent-hue': '207', '--vesta-radius-factor': '0' }))
    .toBe('@layer theme.generated { :root { --vesta-accent-hue: 207;\n--vesta-radius-factor: 0; } }');
});

test('late snapshots cannot replace newer authoritative selection', () => {
  expect(isCurrentAppearance(undefined, { revision: 1 })).toBe(true);
  expect(isCurrentAppearance({ revision: 4 }, { revision: 3 })).toBe(false);
  expect(isCurrentAppearance({ revision: 4 }, { revision: 4 })).toBe(true);
  expect(isCurrentAppearance({ revision: 4 }, { revision: 5 })).toBe(true);
});

test('importable classic sample is exactly the trusted fixture at document scope', async () => {
  const fixture = await readFile(new URL('../src/styles/themes/windows-2000.css', import.meta.url), 'utf8');
  const raw = await readFile(new URL('../examples/windows-2000.vestatheme', import.meta.url), 'utf8');
  const sample = JSON.parse(raw);
  expect(sample).toEqual(classicAuthorTheme(fixture));
  expect(sample.css).not.toContain('data-vesta-theme-example');
  expect(sample.css).toContain(':root');
  expect(sample.modes).toBe('light');
  expect(sample.shape.rail).toBe('content');
  expect(Buffer.byteLength(raw)).toBeLessThan(MAX_THEME_FILE_BYTES);
  expect(sample.type).toBe('vesta-theme');
  expect(sample.formatVersion).toBe(2);
});

test('the stylesheet form of the classic sample is derived from the same fixture', async () => {
  const fixture = await readFile(new URL('../src/styles/themes/windows-2000.css', import.meta.url), 'utf8');
  const sheet = await readFile(new URL('../examples/windows-2000.css', import.meta.url), 'utf8');
  expect(sheet).toBe(classicStylesheet(fixture));
  expect(sheet.startsWith('/* @vesta-theme')).toBe(true);
});

test("a change being dragged shows on its own theme only, and saves nothing", () => {
  const recipe = { colors: { frame: "#111111", paper: "#222222", ink: "#eeeeee", accent: "#3aa0c8" } };
  const painted = { colors: { ...recipe.colors, accent: "#e5484d" } };
  const snapshot = {
    revision: 3, selected: "mine", builtIn: {}, themes: [
      { id: "vesta", source: "builtin", fineTune: {} },
      { id: "mine", name: "Mine", source: "remix", css: "", contractVersion: 1, base: { id: "vesta" } },
      { id: "other", name: "Other", source: "file", css: "", contractVersion: 2, recipe },
    ],
  };
  expect(withDraft(snapshot, undefined)).toBe(snapshot);
  const shown = withDraft(snapshot, { id: "mine", recipe: painted });
  expect(shown.themes[1]).toMatchObject({ contractVersion: 2, recipe: painted, base: undefined });
  expect(shown.themes[2]).toBe(snapshot.themes[2]);
  expect(snapshot.themes[1].base).toEqual({ id: "vesta" });
  expect(withDraft(snapshot, { id: "other", tweaks: { border: 2 } }).themes[2]).toMatchObject({ recipe, tweaks: { border: 2 } });
});
