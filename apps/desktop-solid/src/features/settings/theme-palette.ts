import { fromOklch, fullHex, toOklch } from './theme-colors';
import type { Scheme, ThemeColors } from './theme-roles';

/**
 * A whole theme from one colour. The main colour (an OKLCH hue) and how colourful it is give the
 * frame, paper, ink, accent and lights in both colour modes, and a mix says which hues the accent
 * and the lights take. Lightness is never the person's: it belongs to the role and the hue, so every
 * position stays readable (theme-roles.ts checks the results again).
 */
export interface ThemePalette {
  /** Main colour, 0 to 360. */
  hue: number;
  /** How colourful, 0 to 100. 0 is neutral. */
  colour: number;
  mix: Mix;
}

export const mixes = ['own', 'close', 'warm', 'cool', 'opposite', 'three'] as const;
export type Mix = (typeof mixes)[number];

const wrap = (hue: number) => ((hue % 360) + 360) % 360;
const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
/** 1 at a hue, falling to 0 `width` degrees away. */
const near = (hue: number, centre: number, width: number) => Math.max(0, 1 - Math.abs(((hue - centre + 540) % 360) - 180) / width);
/** A fixed hue leaning towards the main one. Smooth all the way round, so a hue drag never jumps. */
const lean = (target: number, hue: number, by: number) => wrap(target + by * Math.sin(((hue - target) * Math.PI) / 180));

/** The hues a mix gives the accent and up to three lights. */
export function mixHues(hue: number, mix: Mix): { accent: number; lights: [number, number, number] } {
  switch (mix) {
    case 'own': return { accent: wrap(hue), lights: [wrap(hue), wrap(hue), wrap(hue)] };
    case 'close': return { accent: wrap(hue + 30), lights: [wrap(hue - 30), wrap(hue + 30), wrap(hue)] };
    case 'warm': return { accent: lean(50, hue, 20), lights: [wrap(hue), lean(25, hue, 15), lean(65, hue, 12)] };
    case 'cool': return { accent: lean(235, hue, 25), lights: [wrap(hue), lean(265, hue, 20), lean(205, hue, 15)] };
    case 'opposite': return { accent: wrap(hue + 180), lights: [wrap(hue), wrap(hue + 180), wrap(hue + 20)] };
    case 'three': return { accent: wrap(hue + 120), lights: [wrap(hue), wrap(hue + 120), wrap(hue + 240)] };
  }
}

/**
 * Accent lightness and chroma by hue, every 30 degrees from 0 (dark mode, light mode). Yellow and
 * lime need light to look like themselves. Blue and violet hold their colour when deep.
 */
const accents = [
  [0.62, 0.55, 0.2], [0.63, 0.56, 0.19], [0.72, 0.62, 0.16], [0.8, 0.72, 0.15], [0.78, 0.66, 0.17], [0.7, 0.57, 0.17],
  [0.69, 0.55, 0.12], [0.69, 0.54, 0.12], [0.65, 0.53, 0.15], [0.62, 0.52, 0.19], [0.63, 0.53, 0.2], [0.63, 0.55, 0.2],
] as const;

function accentColor(hue: number, strength: number, scheme: Scheme): string {
  const place = wrap(hue) / 30;
  const from = accents[Math.floor(place) % 12]!;
  const to = accents[(Math.floor(place) + 1) % 12]!;
  const at = (index: 0 | 1 | 2) => from[index] + (to[index] - from[index]) * (place - Math.floor(place));
  // With no colour at all the accent is the far end of the greys, never a drab middle one.
  const grey = clamp01(1 - strength / 0.3);
  const plain = scheme === 'dark' ? 0.9 : 0.24;
  const lightness = at(scheme === 'dark' ? 0 : 1);
  return fromOklch([lightness + (plain - lightness) * grey * grey, at(2) * strength ** 0.8, hue]);
}

/** A dark yellow is olive mud, so dark colours lean away from it: yellows to amber, limes to green. */
const deep = (hue: number) => {
  const from = (wrap(hue) - 105) / 45;
  return Math.abs(from) < 1 ? wrap(hue + (24 * from * (1 - Math.abs(from))) / (Math.abs(from) + 0.12)) : wrap(hue);
};

/** A light's middle colour. The three differ a little in depth, so one hue still has some shape. */
export function lightColor(hue: number, colour: number, scheme: Scheme, index: number): string {
  const strength = clamp01(colour / 100);
  const depth = [0.6, 1, 0.3][index % 3]!;
  const yellow = near(hue, 100, 60);
  const blue = near(hue, 270, 60);
  return scheme === 'dark'
    ? fromOklch([0.27 + 0.09 * depth + 0.03 * yellow - 0.01 * blue, (0.1 + 0.04 * blue) * strength * (1 - 0.3 * yellow), deep(hue)])
    : fromOklch([0.9 - 0.05 * depth + 0.03 * yellow, (0.085 + 0.02 * yellow) * strength * (1 - 0.15 * blue), hue]);
}

/** The four colours of a palette in one colour mode. */
export function paletteColors({ hue, colour, mix }: ThemePalette, scheme: Scheme): ThemeColors {
  const strength = clamp01(colour / 100);
  const yellow = near(hue, 100, 60);
  const blue = near(hue, 270, 60);
  const accent = accentColor(mixHues(hue, mix).accent, strength, scheme);
  if (scheme === 'dark') {
    const h = deep(hue);
    const calm = 1 - 0.25 * yellow + 0.25 * blue;
    return {
      frame: fromOklch([0.16 + 0.03 * strength, 0.04 * strength * calm, h]),
      paper: fromOklch([0.195 + 0.025 * strength, 0.028 * strength * calm, h]),
      ink: fromOklch([0.95, 0.012 * strength, h]),
      accent,
    };
  }
  return {
    frame: fromOklch([0.945 - 0.03 * strength + 0.02 * yellow * strength, 0.04 * strength * (1 + 0.4 * yellow - 0.2 * blue), hue]),
    paper: fromOklch([0.99 - 0.006 * strength, 0.012 * strength, hue]),
    ink: fromOklch([0.23, 0.025 * strength, hue]),
    accent,
  };
}

/** The palette a theme that names none is closest to: its accent's hue, or its frame's. */
export function nearestPalette(colors: ThemeColors): ThemePalette {
  const [, accentChroma, accentHue] = toOklch(fullHex(colors.accent));
  const [, frameChroma, frameHue] = toOklch(fullHex(colors.frame));
  const hue = accentChroma > 0.03 ? accentHue : frameChroma > 0.008 ? frameHue : 250;
  const place = accents[Math.round(wrap(hue) / 30) % 12]![2];
  return { hue: Math.round(hue) % 360, colour: Math.round(clamp01((accentChroma / place) ** 1.25) * 20) * 5, mix: 'own' };
}
