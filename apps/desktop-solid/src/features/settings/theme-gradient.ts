import { fromOklch, fullHex, mix, toOklch } from './theme-colors';

/**
 * A hand-made theme's background: two or three colour stops across the window. Only themes made
 * on the Appearance page carry one. Built-ins keep their own backgrounds (Vesta's glow is its
 * own control).
 */
export type Harmony = 'free' | 'close' | 'opposite' | 'spread';
export const harmonies: readonly Harmony[] = ['free', 'close', 'opposite', 'spread'];

export interface ThemeBackground {
  /** Two or three #RRGGBB stops, in order across the window. */
  stops: string[];
  /** Degrees, like CSS linear-gradient. Default 135 (top left to bottom right). */
  angle?: number;
  /** How the other stops follow the first one. "free" leaves them alone. */
  harmony?: Harmony;
}

export const MIN_STOPS = 2;
export const MAX_STOPS = 3;
export const DEFAULT_ANGLE = 135;

/** Hue offsets from the first stop, for the second and third stops. */
const offsets: Record<Exclude<Harmony, 'free'>, [number, number]> = {
  // Neighbours on the colour circle: calm, one family.
  close: [32, 64],
  // Across the circle; with three stops the far side splits so the middle stays the contrast.
  opposite: [180, 150],
  // Evenly round the circle.
  spread: [120, 240],
};

/**
 * Keep a stop readable and decent next to the theme's frame: its lightness stays close to the
 * frame's (a little lighter on a dark frame, a little darker on a light one) and its chroma is
 * capped, so sidebar and titlebar text keeps its contrast on every stop and nothing glares.
 */
export function settleStop(color: string, frame: string): string {
  const [frameLightness] = toOklch(frame);
  const [lightness, chroma, hue] = toOklch(color);
  const dark = frameLightness < 0.55;
  const low = dark ? frameLightness : frameLightness - 0.12;
  const high = dark ? frameLightness + 0.16 : frameLightness;
  return fromOklch([
    Math.min(high, Math.max(low, lightness)),
    Math.min(chroma, dark ? 0.13 : 0.1),
    hue,
  ]);
}

/** How far a settled stop may sit from the frame, on a dark or a light frame (see settleStop). */
const reach = { dark: 0.16, light: 0.12 } as const;
const side = (frame: string): 'dark' | 'light' => (toOklch(frame)[0] < 0.55 ? 'dark' : 'light');

/**
 * One gradient for both colour modes, the way the theme's other colours adapt. The stops are kept
 * as seen in the mode they were picked in. For the other mode each stop keeps its hue and its
 * place in the band beside the frame (how far it sits from the frame), measured against that
 * mode's frame: a stop a little lighter than a dark frame becomes one a little darker than a light
 * frame. Which mode the stops belong to is read from the stops themselves (the nearer band), so
 * files from before this change load as they were. A theme with one frame for both modes keeps
 * one look.
 */
export function adaptBackground(
  background: ThemeBackground,
  frames: { light: string; dark: string },
  scheme: 'light' | 'dark',
): ThemeBackground {
  const lightness = background.stops.map((stop) => toOklch(fullHex(stop))[0]);
  const average = lightness.reduce((sum, value) => sum + value, 0) / Math.max(1, lightness.length);
  const distance = (mode: 'light' | 'dark') => {
    const frame = toOklch(frames[mode])[0];
    const [low, high] = side(frames[mode]) === 'dark' ? [frame, frame + reach.dark] : [frame - reach.light, frame];
    return average < low ? low - average : average > high ? average - high : 0;
  };
  const source = distance(scheme) <= distance(scheme === 'dark' ? 'light' : 'dark') ? scheme : scheme === 'dark' ? 'light' : 'dark';
  const from = side(frames[source]);
  const to = side(frames[scheme]);
  if (from === to) return { ...background, stops: background.stops.map((stop) => settleStop(stop, frames[scheme])) };
  const sourceLightness = toOklch(frames[source])[0];
  const target = toOklch(frames[scheme])[0];
  const stops = background.stops.map((stop, index) => {
    const [, chroma, hue] = toOklch(fullHex(stop));
    const place = Math.min(1, Math.max(0, Math.abs(lightness[index]! - sourceLightness) / reach[from]));
    const moved = to === 'dark' ? target + place * reach.dark : target - place * reach.light;
    return settleStop(fromOklch([moved, chroma, hue]), frames[scheme]);
  });
  return { ...background, stops };
}

/**
 * The stops for a harmony: the first stop leads and the others follow its lightness and chroma
 * at their hue offsets. Every stop is settled against the frame.
 */
export function harmonise(first: string, count: number, harmony: Harmony, frame: string, current: string[] = []): string[] {
  const lead = settleStop(first, frame);
  const total = Math.min(MAX_STOPS, Math.max(MIN_STOPS, count));
  if (harmony === 'free') {
    return Array.from({ length: total }, (_, index) => (index === 0 ? lead : current[index] ?? lead));
  }
  const [lightness, chroma, hue] = toOklch(lead);
  // A grey lead has no hue to follow, so the others borrow a little colour.
  const followChroma = Math.max(chroma, 0.04);
  const [second, third] = offsets[harmony];
  const follow = (offset: number) => settleStop(fromOklch([lightness, followChroma, (hue + offset) % 360]), frame);
  return [lead, follow(second), ...(total === 3 ? [follow(third)] : [])];
}

/** A first background for a theme: its accent's hue, settled against its frame, in close colours. */
export function startingBackground(frame: string, accent: string): ThemeBackground {
  const seed = mix(frame, accent, 0.45);
  return { stops: harmonise(seed, 2, 'close', frame), angle: DEFAULT_ANGLE, harmony: 'close' };
}

/** A valid background, or undefined. Files are checked natively too; this guards drafts. */
export function cleanBackground(background: ThemeBackground | undefined): ThemeBackground | undefined {
  if (!background) return undefined;
  const stops = background.stops.filter((stop) => /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(stop)).map(fullHex).slice(0, MAX_STOPS);
  if (stops.length < MIN_STOPS) return undefined;
  const angle = Number.isFinite(background.angle) ? Math.min(360, Math.max(0, background.angle!)) : DEFAULT_ANGLE;
  return { stops, angle, harmony: background.harmony ?? 'free' };
}

/** The CSS gradient for a background. */
export function backgroundImage(background: ThemeBackground): string {
  return `linear-gradient(${background.angle ?? DEFAULT_ANGLE}deg, ${background.stops.join(', ')})`;
}
