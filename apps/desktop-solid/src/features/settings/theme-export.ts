import type { ThemeBackground } from './theme-gradient';
import { builtinArt, cornerRadius, lockedValues, resolveThemeTokens, themeDefinition, themeFrame, type ThemeValues } from './theme-model';
import { recipeTweakKeys, type RecipeTweakKey } from './theme-tweaks';
import {
  frameChoice, type Finish, type RoleOverrides, type Scheme, type ThemeColors, type ThemeRecipe, type ThemeShape, type ThemeVariant, type Weight,
} from './theme-roles';

export type PortableTheme = ThemeRecipe & { type: 'vesta-theme'; formatVersion: 2; name: string };

const colors = { frame: 'canvas', paper: 'surface', ink: 'text', accent: 'accent' } as const;
/** A built-in's other colours, kept as roles until a colour they are made from is painted. */
const pins = {
  titlebar: 'chrome-solid', board: 'panel', raised: 'surface-raised', well: 'surface-sunken', hover: 'fill', ink: 'text',
  'ink-muted': 'text-muted', 'ink-faint': 'text-subtle', line: 'border', 'line-strong': 'border-strong',
  'accent-ink': 'accent-text', 'on-accent': 'on-accent', focus: 'focus', overlay: 'overlay', tooltip: 'tooltip',
} as const;

let probe: HTMLSpanElement | undefined;

/**
 * One hidden probe, kept in the document. Re-styling it only restyles itself; adding and removing
 * a fresh element under <body> on every read invalidated far more of the page.
 */
function themeProbe(): HTMLSpanElement {
  if (!probe?.isConnected) {
    probe = document.createElement('span');
    probe.hidden = true;
    probe.dataset.vestaThemeProbe = '';
    document.body.append(probe);
  }
  return probe;
}

/** A built-in's background over a canvas, as the colours and places a file holds. */
function portableBackground(values: ThemeValues, paint: (color: string) => string, scheme: Scheme): ThemeBackground | undefined {
  const art = builtinArt(values);
  if (!art) return undefined;
  const tenth = (value: number) => Math.round(value * 10) / 10;
  // Light mode draws them a quarter stronger (--vesta-bg-strength).
  const over = (color: string, strength: number) =>
    paint(`color-mix(in srgb, ${color} ${Math.min(100, strength * (scheme === 'light' ? 1.25 : 1))}%, var(--vesta-color-canvas))`);
  if (art.kind === 'spots') {
    return {
      lights: art.spots.map(({ color, strength, x, y, width, height, reach }) => ({
        color: over(color, strength), x: tenth(x), y: tenth(y), size: tenth(((width + height) / 2) * (reach / 100)),
      })),
    };
  }
  return {
    stops: art.stops.map(({ color, strength }) => over(color, strength)),
    angle: ((art.angle % 360) + 360) % 360,
    ...(art.stops.every((stop) => stop.at !== undefined) ? { positions: art.stops.map((stop) => stop.at!) } : {}),
  };
}

/**
 * A built-in, or a theme with v1 values, as a v2 file. A built-in keeps its whole look: its
 * colours, background, translucency, grain and weight, over its own construction (`base`). A CSS
 * theme's file holds the colours under its CSS.
 */
export function portableTheme(source: ThemeValues, name: string, css: boolean): PortableTheme {
  const base = css ? source : lockedValues(source);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Theme colors could not be exported.');
  const sample = themeProbe();
  sample.removeAttribute('style');
  sample.dataset.vestaAccent = themeDefinition(base.id).accentChroma.dark === 0 ? 'neutral' : 'hue';
  for (const [key, value] of Object.entries(resolveThemeTokens(base))) sample.style.setProperty(key, value);

  const paint = (color: string): string => {
    sample.style.color = color;
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = getComputedStyle(sample).color;
    context.fillRect(0, 0, 1, 1);
    const rgb = context.getImageData(0, 0, 1, 1).data.slice(0, 3);
    return '#' + Array.from(rgb, (channel) => channel.toString(16).padStart(2, '0')).join('');
  };
  const read = <Role extends string>(mode: Scheme, tokens: Readonly<Record<Role, string>>) => {
    sample.dataset.vestaScheme = mode;
    return Object.fromEntries(Object.entries<string>(tokens).map(([role, property]) =>
      [role, paint(`color(from var(--vesta-color-${property}) srgb r g b / 1)`)])) as Record<Role, string>;
  };
  const definition = themeDefinition(base.id);
  const full = (mode: Scheme): ThemeVariant => {
    const roles: RoleOverrides = read(mode, pins);
    const background = portableBackground(base, paint, mode);
    return { roles, ...(background ? { background } : {}) };
  };

  const defaultMode = base.mode === 'light' ? 'light' : 'dark';
  const modes = css && base.mode !== 'system' ? defaultMode : 'both';
  const own: ThemeColors = read(modes === 'light' ? 'light' : 'dark', colors);
  return {
    type: 'vesta-theme', formatVersion: 2, name, modes, defaultMode,
    colors: own,
    ...(css ? {} : { dark: full('dark') }),
    ...(modes === 'both' ? { light: { colors: read('light', colors), ...(css ? {} : full('light')) } } : {}),
    finish: base.material as Finish,
    ...(css ? {} : {
      base: definition.id, translucency: base.translucency, grain: base.grain, weight: base.weight as Weight,
      ...(base.variant === 'plain' ? { variant: 'plain' as const } : {}),
      ...(definition.locks ? { locks: definition.locks as readonly RecipeTweakKey[] } : {}),
    }),
    ...(definition.stylePack ? { stylePack: definition.stylePack } : {}),
    // What the built-in offers and a file can carry. A CSS theme declares nothing of its own.
    ...(css ? {} : { settings: definition.settings.filter((key): key is RecipeTweakKey => recipeTweakKeys.includes(key as RecipeTweakKey)) }),
    shape: {
      border: Math.min(base.borderWidth, 3),
      ...(base.corners in cornerRadius ? { corners: base.corners as ThemeShape['corners'] }
        : css ? { corners: definition.radius < 0.5 ? 'square' : definition.radius > 1 ? 'round' : 'soft' } : {}),
      ...(base.bevel !== 'auto' ? { bevel: base.bevel as ThemeShape['bevel'] }
        : css ? { bevel: definition.bevel ?? (definition.shadows === 'crisp' ? 'flat' : 'soft') } : {}),
      frameInset: base.frameInset,
      boardEdgeWidth: base.boardEdgeWidth,
      // Written out in full: "auto" is the theme's own frame, which the file would not know.
      rail: frameChoice(themeFrame(base, definition)),
    },
    ...(css && base.material === 'frosted' && base.grain > 0 ? { roles: { 'frame-pattern': 'grain' } } : {}),
  };
}
