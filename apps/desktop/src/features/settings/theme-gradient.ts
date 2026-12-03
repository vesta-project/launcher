import { fromOklch, fullHex, mix, toOklch } from './theme-colors';

/** A soft light in the window background. */
export interface ThemeLight {
  /** #RGB or #RRGGBB, at its middle. It fades out to the frame colour. */
  color: string;
  /** Percent of the window. A little outside it (-25 to 125) puts the middle off screen. */
  x: number;
  y: number;
  /** How far it reaches, in percent of the window. */
  size?: number;
}

/**
 * A custom theme's background: up to three lights, or one to three colour stops in a straight line
 * (older themes, and copies of built-ins that have one). One stop is a solid colour.
 */
export interface ThemeBackground {
  lights?: ThemeLight[];
  stops?: string[];
  /** Where each stop sits, in percent. Unset spreads them evenly. */
  positions?: number[];
  /** Degrees, like CSS linear-gradient. Default 135 (top left to bottom right). */
  angle?: number;
  /** Kept from older files. Nothing reads it. */
  harmony?: 'free' | 'close' | 'opposite' | 'spread';
}

export const MAX_LIGHTS = 3;
export const LIGHT_SIZE = 48;
const MAX_STOPS = 3;
const DEFAULT_ANGLE = 135;

/** How far a settled stop may sit from the frame, on a dark or a light frame (see settleStop). */
const reach = { dark: 0.16, light: 0.12 } as const;
const side = (frame: string): 'dark' | 'light' => (toOklch(frame)[0] < 0.55 ? 'dark' : 'light');
/** The furthest lightness a light may have from the frame, so text can still read on it. */
const lightEdge = { dark: 0.48, light: 0.76 } as const;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/**
 * Keep a stop readable and decent next to the theme's frame: its lightness stays close to the
 * frame's (a little lighter on a dark frame, a little darker on a light one) and its chroma is
 * capped, so sidebar and titlebar text keeps its contrast on every stop and nothing glares.
 */
export function settleStop(color: string, frame: string): string {
  const [frameLightness] = toOklch(frame);
  const [lightness, chroma, hue] = toOklch(color);
  const dark = frameLightness < 0.55;
  const low = dark ? frameLightness : frameLightness - reach.light;
  const high = dark ? frameLightness + reach.dark : frameLightness;
  return fromOklch([clamp(lightness, low, high), Math.min(chroma, dark ? 0.13 : 0.1), hue]);
}

/** A picked light, kept between the frame and the furthest lightness text reads on. */
export function settleLight(color: string, frame: string): string {
  const [frameLightness] = toOklch(fullHex(frame));
  const [lightness, chroma, hue] = toOklch(fullHex(color));
  const edge = lightEdge[side(fullHex(frame))];
  return fromOklch([clamp(lightness, Math.min(frameLightness, edge), Math.max(frameLightness, edge)), Math.min(chroma, 0.18), hue]);
}

/** A light as it looks on the other mode's frame: its hue, and its place between frame and edge. */
export function adaptLight(color: string, from: string, to: string): string {
  if (side(fullHex(from)) === side(fullHex(to))) return fullHex(color);
  const [lightness, chroma, hue] = toOklch(fullHex(color));
  const source = toOklch(fullHex(from))[0];
  const target = toOklch(fullHex(to))[0];
  const share = clamp(Math.abs(lightness - source) / Math.max(0.01, Math.abs(lightEdge[side(fullHex(from))] - source)), 0, 1);
  return fromOklch([target + (lightEdge[side(fullHex(to))] - target) * share, Math.min(chroma, 0.18), hue]);
}

/**
 * One background for both colour modes, the way the theme's other colours adapt. Colours are kept
 * as seen in the mode they were picked in. For the other mode each keeps its hue and its place in
 * the band beside the frame: a stop a little lighter than a dark frame becomes one a little darker
 * than a light frame. Which mode they belong to is read from the colours themselves (the nearer
 * band), so older files load as they were. A theme with one frame for both modes keeps one look.
 */
export function adaptBackground(
  background: ThemeBackground,
  frames: { light: string; dark: string },
  scheme: 'light' | 'dark',
): ThemeBackground {
  const colors = background.lights?.map((light) => light.color) ?? background.stops ?? [];
  const lightness = colors.map((color) => toOklch(fullHex(color))[0]);
  const average = lightness.reduce((sum, value) => sum + value, 0) / Math.max(1, lightness.length);
  const distance = (mode: 'light' | 'dark') => {
    const frame = toOklch(frames[mode])[0];
    const [low, high] = side(frames[mode]) === 'dark' ? [frame, frame + reach.dark] : [frame - reach.light, frame];
    return average < low ? low - average : average > high ? average - high : 0;
  };
  const source = distance(scheme) <= distance(scheme === 'dark' ? 'light' : 'dark') ? scheme : scheme === 'dark' ? 'light' : 'dark';
  if (background.lights) {
    return { ...background, lights: background.lights.map((light) => ({ ...light, color: adaptLight(light.color, frames[source], frames[scheme]) })) };
  }
  const from = side(frames[source]);
  const to = side(frames[scheme]);
  if (from === to) return { ...background, stops: colors.map((stop) => settleStop(stop, frames[scheme])) };
  const sourceLightness = toOklch(frames[source])[0];
  const target = toOklch(frames[scheme])[0];
  const stops = colors.map((stop, index) => {
    const [, chroma, hue] = toOklch(fullHex(stop));
    const place = clamp(Math.abs(lightness[index]! - sourceLightness) / reach[from], 0, 1);
    const moved = to === 'dark' ? target + place * reach.dark : target - place * reach.light;
    return settleStop(fromOklch([moved, chroma, hue]), frames[scheme]);
  });
  return { ...background, stops };
}

const isHex = (color: unknown): color is string => typeof color === 'string' && /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(color);
const within = (value: unknown, low: number, high: number, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? clamp(value, low, high) : fallback;

/** A valid background, or undefined. Files are checked natively too. This guards drafts. */
export function cleanBackground(background: ThemeBackground | undefined): ThemeBackground | undefined {
  if (!background) return undefined;
  const lights = (background.lights ?? []).filter((light) => isHex(light?.color)).slice(0, MAX_LIGHTS).map((light) => ({
    color: fullHex(light.color),
    x: within(light.x, -25, 125, 50),
    y: within(light.y, -25, 125, 50),
    size: within(light.size, 5, 100, LIGHT_SIZE),
  }));
  if (lights.length) return { lights };
  const stops = (background.stops ?? []).filter(isHex).map(fullHex).slice(0, MAX_STOPS);
  if (!stops.length) return undefined;
  const { positions } = background;
  return {
    stops,
    angle: within(background.angle, 0, 360, DEFAULT_ANGLE),
    ...(positions?.length === stops.length ? { positions: positions.map((at) => within(at, 0, 100, 0)) } : {}),
  };
}

/** A light's eased fall-off: hex alpha and how far out. A straight line would leave a visible peak. */
const fade = [['', 0], ['d8', 25], ['80', 50], ['28', 75], ['00', 100]] as const;

/** The CSS image for a background. One stop paints a solid colour. */
export function backgroundImage(background: ThemeBackground): string {
  if (background.lights) {
    return background.lights.map(({ color, x, y, size = LIGHT_SIZE }) =>
      `radial-gradient(${size}% ${size}% at ${x}% ${y}%, ${fade.map(([alpha, at]) => `${color}${alpha}${at ? ` ${at}%` : ''}`).join(', ')})`).join(', ');
  }
  const own = background.stops ?? [];
  const stops = own.length === 1 ? [own[0], own[0]] : own.map((stop, index) => (background.positions ? `${stop} ${background.positions[index]}%` : stop));
  return `linear-gradient(${background.angle ?? DEFAULT_ANGLE}deg, ${stops.join(', ')})`;
}

/** Every colour text over a background may meet: its stops, or the frame, each light and where two cross. */
export function backdropColors(background: ThemeBackground, frame: string): string[] {
  if (!background.lights) return background.stops ?? [];
  const colors = background.lights.map((light) => light.color);
  return [fullHex(frame), ...colors, ...colors.flatMap((color, index) => colors.slice(index + 1).map((other) => mix(color, other, 0.5)))];
}

/** A hue strip for a hue slider's track, drawn bright enough to read on this frame. */
export function hueTrack(frame: string): string {
  const lightness = side(frame) === 'dark' ? 0.62 : 0.76;
  const parts: string[] = [];
  for (let hue = 0; hue <= 360; hue += 30) parts.push(fromOklch([lightness, 0.14, hue % 360]));
  return `linear-gradient(90deg, ${parts.join(', ')})`;
}
