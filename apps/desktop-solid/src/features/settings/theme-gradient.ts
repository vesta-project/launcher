import { fromOklch, fullHex, mix, toOklch } from './theme-colors';

/**
 * A hand-made theme's background: one to three colour stops across the window. One stop is a
 * solid colour, so there is no separate flat background: on the Appearance page one stop is the
 * frame itself, and two or three make a gradient. Only themes made on the Appearance page carry
 * one. Built-ins keep their own backgrounds (Vesta's glow is its own control).
 */
export type Harmony = 'free' | 'close' | 'opposite' | 'spread';
export const harmonies: readonly Harmony[] = ['free', 'close', 'opposite', 'spread'];

export interface ThemeBackground {
  /** One to three #RRGGBB stops, in order across the window. One is a solid colour. */
  stops: string[];
  /** Degrees, like CSS linear-gradient. Default 135 (top left to bottom right). */
  angle?: number;
  /** How the other stops follow the first one. "free" leaves them alone. */
  harmony?: Harmony;
}

export const MIN_STOPS = 1;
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
  const total = Math.min(MAX_STOPS, Math.max(2, count));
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

/** The CSS gradient for a background. One stop paints a solid colour. */
export function backgroundImage(background: ThemeBackground): string {
  const stops = background.stops.length === 1 ? [background.stops[0], background.stops[0]] : background.stops;
  return `linear-gradient(${background.angle ?? DEFAULT_ANGLE}deg, ${stops.join(', ')})`;
}

/*
 * The colour wheel (Appearance page). A dot sits in the unit disc, centre 0,0 and y growing down.
 * Its angle, clockwise from the top, is the OKLCH hue; its distance from the centre is how
 * colourful it is, up to the most a stop may carry on this frame (settleStop). Lightness never
 * comes from the dot: a stop keeps its own, inside the band beside the frame, and the frame keeps
 * its own. So every position on the wheel stays as readable as the theme already was.
 */
export interface WheelDot {
  x: number;
  y: number;
}

/** Pulls a dot back inside the disc; junk becomes the centre. */
export function clampDot(dot: WheelDot): WheelDot {
  const x = Number.isFinite(dot.x) ? dot.x : 0;
  const y = Number.isFinite(dot.y) ? dot.y : 0;
  const length = Math.hypot(x, y);
  return length > 1 ? { x: x / length, y: y / length } : { x, y };
}

/** Hue in degrees, 0 at the top, clockwise. */
export function dotHue(dot: WheelDot): number {
  const degrees = (Math.atan2(dot.x, -dot.y) * 180) / Math.PI;
  return degrees < 0 ? degrees + 360 : degrees;
}

/** 0 at the centre, 1 at the rim. */
export const dotStrength = (dot: WheelDot) => Math.min(1, Math.hypot(dot.x, dot.y));

export function dotAt(hue: number, strength: number): WheelDot {
  const radians = (hue * Math.PI) / 180;
  const r = Math.min(1, Math.max(0, strength));
  return { x: Math.sin(radians) * r, y: -Math.cos(radians) * r };
}

/** The most chroma a colour may carry on this frame (the rim of the wheel). */
export const wheelChroma = (frame: string) => (side(frame) === 'dark' ? 0.13 : 0.1);

/** Where a colour sits on the wheel drawn for this frame. */
export function wheelDot(color: string, frame: string): WheelDot {
  const [, chroma, hue] = toOklch(fullHex(color));
  return dotAt(hue, chroma / wheelChroma(frame));
}

/**
 * The colour a dot gives. `color` is the colour being moved: it keeps its lightness. A gradient
 * stop is settled against the frame; the frame itself (one stop) is not settled against itself.
 */
export function colourAtDot(color: string, dot: WheelDot, frame: string, isFrame = false): string {
  const [lightness] = toOklch(fullHex(color));
  const next = clampDot(dot);
  const picked = fromOklch([lightness, dotStrength(next) * wheelChroma(frame), dotHue(next)]);
  return isFrame ? picked : settleStop(picked, frame);
}

/**
 * Move one stop on the wheel. Free colours move alone. Under a harmony the dots stay together:
 * the first leads, and moving any other one turns the whole set round by the same amount, at
 * that dot's strength.
 */
export function moveStop(stops: string[], index: number, dot: WheelDot, harmony: Harmony, frame: string): string[] {
  const moved = colourAtDot(stops[index]!, dot, frame);
  if (harmony === 'free' || stops.length < 2) return stops.map((stop, at) => (at === index ? moved : stop));
  if (index === 0) return harmonise(moved, stops.length, harmony, frame);
  const turn = dotHue(clampDot(dot)) - toOklch(fullHex(stops[index]!))[2];
  const [lightness, , hue] = toOklch(fullHex(stops[0]!));
  const lead = fromOklch([lightness, dotStrength(clampDot(dot)) * wheelChroma(frame), (hue + turn + 360) % 360]);
  return harmonise(lead, stops.length, harmony, frame);
}

/**
 * The wheel is a map of hue and strength, drawn bright enough to read on this frame. The colours a
 * theme gets are calmer (they keep the frame's lightness); the dots and the strip show those.
 */
export function wheelSpectrum(frame: string): { spectrum: string; centre: string } {
  const lightness = side(frame) === 'dark' ? 0.62 : 0.74;
  const stops: string[] = [];
  for (let hue = 0; hue <= 360; hue += 15) stops.push(`${fromOklch([lightness, 0.14, hue % 360])} ${hue}deg`);
  return { spectrum: `conic-gradient(${stops.join(', ')})`, centre: fromOklch([lightness, 0, 0]) };
}
