import { createEffect, createMemo, onCleanup } from "solid-js";
import { preferredScheme, setThemeSchemeOverride, type SchemePreference } from '../../app/preferences';
import { authorThemePreview, authorThemesAvailable, authorThemesError, authorThemesReady, shownAppearance, startupAppearance, useAuthorThemeSync } from './author-themes';
import { generatedThemeStyles, selectedAuthorTheme } from './author-theme-model';
import { setting, themeConfigSelection } from "./config";
import {
  defaultTheme,
  lockedValues,
  resolveThemeTokens,
  themeDefinition,
  themeFields,
  type ThemeValues,
} from "./theme-model";
import { resolveThemeRecipe, themeModes, type Pattern, type ThemeRecipe } from './theme-roles';
import { applyBaseTweaks, applyTweaks } from './theme-tweaks';
import "./theme-runtime.css";

/**
 * Tiled monochrome noise as a PNG data URL. Generated on a canvas because an SVG feTurbulence
 * background is low-contrast and renders inconsistently in WKWebView; a PNG is identical everywhere.
 */
function createGrainImage(size = 128): string | null {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) return null;
  const image = context.createImageData(size, size);
  for (let i = 0; i < image.data.length; i += 4) {
    const value = Math.floor(Math.random() * 256);
    image.data[i] = image.data[i + 1] = image.data[i + 2] = value;
    image.data[i + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  return canvas.toDataURL("image/png");
}

/** Small generated pixel tiles, seeded so the same pattern appears in every window. */
function createTileImage(): string | null {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const context = canvas.getContext('2d');
  if (!context) return null;
  let seed = 9137;
  for (let y = 0; y < canvas.height; y += 16) {
    for (let x = 0; x < canvas.width; x += 16) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      context.fillStyle = ['#0000', '#0001', '#0002', '#fff1'][seed >>> 30];
      context.fillRect(x, y, 16, 16);
    }
  }
  return canvas.toDataURL('image/png');
}

/**
 * Every token a v2 theme sets, in one scheme. The app root, the Appearance stage and the shelf
 * tiles share this, so a preview is exactly what applying the theme will look like.
 */
export function recipeTokens(recipe: ThemeRecipe, scheme?: 'light' | 'dark'): Record<string, string> {
  const resolved = resolveThemeRecipe(recipe, scheme);
  return {
    ...resolveThemeTokens({ ...defaultTheme, material: recipe.finish ?? 'glass', gradient: false, grain: 0 }),
    ...resolved.tokens,
    ...framePatternTokens(resolved.roles['frame-pattern']),
    '--vesta-theme-overlay-opacity': '100%',
  };
}

/** The live built-in theme settings, in the shape the token resolver takes. */
export function themeFromSettings(): ThemeValues {
  return Object.fromEntries(
    Object.entries(themeFields).map(([key, field]) => [field, setting(key as keyof typeof themeFields)]),
  ) as ThemeValues;
}

const framePatterns: Partial<Record<Exclude<Pattern, 'none'>, string | null>> = {};

/** Patterns come from local canvases. The author controls only the preset name. */
export function framePatternTokens(pattern: Pattern): Record<string, string> {
  if (pattern === 'none' || typeof document === 'undefined') return {};
  if (!(pattern in framePatterns)) {
    framePatterns[pattern] = pattern === 'tiles' ? createTileImage() : createGrainImage();
  }
  const image = framePatterns[pattern];
  return image ? {
    '--vesta-frame-pattern-image': `url("${image}")`,
    '--vesta-frame-pattern-opacity': pattern === 'tiles' ? '1' : '0.08',
  } : {};
}

/** One application-level bridge; the independent UI library only consumes its public tokens. */
export function useThemeRuntime() {
  let finishStartup!: () => void;
  const ready = new Promise<void>((resolve) => { finishStartup = resolve; });
  useAuthorThemeSync();
  const grain = createGrainImage();
  // Three sheets with different lifetimes, so frequent edits never reparse the others:
  // the grain image (once), the generated tokens (each theme change, e.g. a hue drag) and
  // the author theme (only when the chosen import or its preview changes).
  const grainSheet = document.createElement('style');
  grainSheet.dataset.vestaThemeStyles = 'grain';
  if (grain) grainSheet.textContent = generatedThemeStyles({ '--vesta-theme-grain-image': `url("${grain}")` });
  const generated = document.createElement('style');
  generated.dataset.vestaThemeStyles = 'generated';
  const author = document.createElement('style');
  author.dataset.vestaThemeStyles = 'author';
  document.head.append(grainSheet, generated, author);
  const appearance = () => shownAppearance() ?? startupAppearance;
  const activeAuthor = createMemo(() => {
    const snapshot = authorThemePreview()?.candidate ?? appearance();
    return selectedAuthorTheme(snapshot);
  }, {
    name: 'activeAuthorTheme',
    // Snapshots are replaced on every refresh; only a different theme is a change.
    equals: (a, b) => a?.id === b?.id && a?.css === b?.css
      && JSON.stringify(a?.recipe ?? a?.base) === JSON.stringify(b?.recipe ?? b?.base)
      && JSON.stringify(a?.tweaks) === JSON.stringify(b?.tweaks),
  });
  // A theme as the person tweaked it (theme-tweaks.ts); the file itself is never changed.
  const recipe = () => {
    const entry = activeAuthor();
    return entry?.recipe && applyTweaks(entry.recipe, entry.tweaks);
  };
  const theme = createMemo<ThemeValues>(() => {
    const v2 = recipe();
    if (v2) return { ...defaultTheme, material: v2.finish ?? 'glass', gradient: false, grain: 0 };
    const entry = activeAuthor();
    if (entry?.css && entry.base) return applyBaseTweaks(entry.base, entry.tweaks, themeDefinition(entry.base.id).locks);
    const trial = authorThemePreview();
    if (trial) return trial.candidate.builtIn;
    const snapshot = appearance();
    if (snapshot && (snapshot.failedTheme || snapshot.selected !== themeConfigSelection())) return snapshot.builtIn;
    if (authorThemesAvailable && !snapshot && authorThemesError()) return defaultTheme;
    return themeFromSettings();
  }, { name: "resolvedThemeSettings" });
  const resolvedRecipe = createMemo(() => {
    const v2 = recipe();
    return v2 && resolveThemeRecipe(v2, preferredScheme());
  }, { name: 'resolvedAuthorRecipe' });
  let clearedInline = false;
  createEffect(
    () => {
      const tokens = { ...resolveThemeTokens(theme()), '--vesta-accent-hue': String(theme().hue) };
      const v2 = resolvedRecipe();
      return generatedThemeStyles(v2 ? {
        ...tokens,
        ...v2.tokens,
        ...framePatternTokens(v2.roles['frame-pattern']),
        '--vesta-theme-overlay-opacity': '100%',
      } : tokens);
    },
    (text) => {
      if (!clearedInline) {
        // Earlier builds (and HMR upgrades) set tokens inline on <html>; inline would win.
        clearedInline = true;
        const style = document.documentElement.style;
        // Copy first: removing properties changes the live declaration while iterating.
        for (const key of Array.from(style)) if (key.startsWith('--vesta-')) style.removeProperty(key);
      }
      if (generated.textContent !== text) generated.textContent = text;
    },
    { name: 'applyGeneratedTheme' },
  );
  createEffect(
    () => [activeAuthor(), theme().mode] as const,
    ([entry, mode]) => {
      const root = document.documentElement;
      // Host-canonical output, already wrapped in the author layer. Never raw file text.
      const css = entry?.css ?? '';
      if (author.textContent !== css) author.textContent = css;
      if (entry) root.dataset.vestaAuthorTheme = entry.id;
      else delete root.dataset.vestaAuthorTheme;
      if (entry?.recipe) {
        const { modes } = themeModes(entry.recipe);
        setThemeSchemeOverride(modes === 'both' ? undefined : modes);
        root.dataset.vestaThemeContract = '2';
      } else {
        setThemeSchemeOverride(entry?.css && mode === 'system' ? undefined : mode as SchemePreference);
        delete root.dataset.vestaThemeContract;
      }
    },
    { name: 'applyAuthorTheme' },
  );
  onCleanup(() => {
    grainSheet.remove();
    generated.remove();
    author.remove();
    delete document.documentElement.dataset.vestaAuthorTheme;
    delete document.documentElement.dataset.vestaThemeContract;
    setThemeSchemeOverride(undefined);
  });
  // Structural hooks for CSS. window-effects.ts coordinates data-vesta-window-effect with
  // the native backdrop so the webview paints solid before switching to None.
  createEffect(
    () => {
      const definition = themeDefinition(theme().id);
      return [
        definition.id,
        // A locked finish is the theme's own, whatever an older save holds (Turf is flat).
        lockedValues(theme(), definition).material,
        definition.accentChroma.dark === 0 ? "neutral" : "hue",
        recipe()?.stylePack ?? definition.stylePack,
      ];
    },
    ([id, material, accent, pack]) => {
      const root = document.documentElement;
      root.dataset.vestaTheme = id;
      // A built-in's own element styles (src/styles/packs); copies of it keep them too.
      if (pack) root.dataset.vestaStylePack = pack;
      else delete root.dataset.vestaStylePack;
      root.dataset.vestaMaterial = material;
      root.dataset.vestaAccent = accent;
    },
  );
  // Presentation also waits for a paint after this promise, so the generated sheet,
  // canonical author sheet, root hooks and scheme have all reached the document.
  // A failed initial read allows the existing fallback UI and theme error to appear.
  createEffect(
    () => !!startupAppearance || !authorThemesAvailable || authorThemesReady() || authorThemesError() !== undefined,
    (settled) => { if (settled) finishStartup(); },
    { name: 'initialThemeReady' },
  );
  return ready;
}
