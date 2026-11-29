/**
 * Colour maths for the colour picker. Pure functions, no DOM, unit tested in
 * checks/colour-picker-math.test.js.
 *
 * HSV is the picker's working space: the square is saturation (x) by value (y),
 * the strip is hue. Values are h in [0, 360), s and v in [0, 1].
 */

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export interface Hsv {
  h: number;
  s: number;
  v: number;
}

export function clamp(n: number, lo: number, hi: number): number {
  if (Number.isNaN(n)) return lo;
  return Math.min(hi, Math.max(lo, n));
}

/** Wraps hue into [0, 360). 360 becomes 0. */
export function wrapHue(h: number): number {
  if (!Number.isFinite(h)) return 0;
  const wrapped = h % 360;
  return wrapped < 0 ? wrapped + 360 : wrapped;
}

export function clampHsv(hsv: Hsv): Hsv {
  return { h: wrapHue(hsv.h), s: clamp(hsv.s, 0, 1), v: clamp(hsv.v, 0, 1) };
}

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** Parses `#rgb` or `#rrggbb` (hash optional, any case, surrounding space ignored). Null when invalid. */
export function parseHex(input: string | null | undefined): Rgb | null {
  if (typeof input !== 'string') return null;
  const match = HEX.exec(input.trim());
  if (!match) return null;
  let digits = match[1]!;
  if (digits.length === 3) digits = [...digits].map((d) => d + d).join('');
  const n = Number.parseInt(digits, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function isHex(input: string | null | undefined): boolean {
  return parseHex(input) != null;
}

/** `#RRGGBB`, upper case. Channels are rounded and clamped to 0 to 255. */
export function formatHex(rgb: Rgb): string {
  const channel = (n: number) => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, '0');
  return `#${channel(rgb.r)}${channel(rgb.g)}${channel(rgb.b)}`.toUpperCase();
}

/** Normalises any valid hex to `#RRGGBB`. Null when invalid. */
export function normaliseHex(input: string | null | undefined): string | null {
  const rgb = parseHex(input);
  return rgb ? formatHex(rgb) : null;
}

/**
 * RGB to HSV. Hue is undefined for greys, so `fallbackHue` keeps the hue the user
 * last chose when they drag into white, grey or black.
 */
export function rgbToHsv(rgb: Rgb, fallbackHue = 0): Hsv {
  const r = clamp(rgb.r, 0, 255) / 255;
  const g = clamp(rgb.g, 0, 255) / 255;
  const b = clamp(rgb.b, 0, 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  let h = wrapHue(fallbackHue);
  if (delta > 0) {
    if (max === r) h = ((g - b) / delta) % 6;
    else if (max === g) h = (b - r) / delta + 2;
    else h = (r - g) / delta + 4;
    h = wrapHue(h * 60);
  }
  const s = max === 0 ? 0 : delta / max;
  return { h, s, v: max };
}

export function hsvToRgb(hsv: Hsv): Rgb {
  const { h, s, v } = clampHsv(hsv);
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  const sector = Math.floor(h / 60);
  const [r, g, b] =
    sector === 0 ? [c, x, 0]
    : sector === 1 ? [x, c, 0]
    : sector === 2 ? [0, c, x]
    : sector === 3 ? [0, x, c]
    : sector === 4 ? [x, 0, c]
    : [c, 0, x];
  return { r: (r + m) * 255, g: (g + m) * 255, b: (b + m) * 255 };
}

export function hexToHsv(input: string | null | undefined, fallbackHue = 0): Hsv | null {
  const rgb = parseHex(input);
  return rgb ? rgbToHsv(rgb, fallbackHue) : null;
}

export function hsvToHex(hsv: Hsv): string {
  return formatHex(hsvToRgb(hsv));
}

/** The fully saturated colour for a hue, for the square's backdrop and the strip handle. */
export function hueToHex(h: number): string {
  return hsvToHex({ h, s: 1, v: 1 });
}
