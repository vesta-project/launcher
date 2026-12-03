type Channels = readonly [number, number, number];

export function fullHex(hex: string): string {
  return hex.length === 4 ? hex.replace(/[^#]/g, '$&$&') : hex;
}

function rgb(hex: string): Channels {
  const digits = fullHex(hex);
  return [
    Number.parseInt(digits.slice(1, 3), 16),
    Number.parseInt(digits.slice(3, 5), 16),
    Number.parseInt(digits.slice(5, 7), 16),
  ];
}

function linear(hex: string): Channels {
  const channel = (byte: number) => {
    const value = byte / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = rgb(hex);
  return [channel(r), channel(g), channel(b)];
}

// Oklab is the Cartesian form of OKLCH. Mixing here avoids a hue direction
// discontinuity with achromatic colours.
function lab(hex: string): Channels {
  const [r, g, b] = linear(hex);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function hex([lightness, a, b]: Channels): string {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const byte = (linearChannel: number) => {
    const value = Math.min(1, Math.max(0, linearChannel));
    const srgb = value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
    return Math.round(srgb * 255).toString(16).padStart(2, '0');
  };
  return '#' + byte(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s)
    + byte(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s)
    + byte(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
}

function interpolate(from: Channels, to: Channels, amount: number): Channels {
  return [
    from[0] + (to[0] - from[0]) * amount,
    from[1] + (to[1] - from[1]) * amount,
    from[2] + (to[2] - from[2]) * amount,
  ];
}

export function mix(from: string, to: string, amount: number): string {
  return hex(interpolate(lab(from), lab(to), amount));
}

function luminance(color: string): number {
  const [r, g, b] = linear(color);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: number, b: number): number {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export function onColor(background: string): string {
  const lightness = luminance(background);
  return contrast(0, lightness) >= contrast(1, lightness) ? '#000000' : '#ffffff';
}

/** Move as little as possible toward black or white, testing the emitted sRGB value. */
export function clampContrast(color: string, minimum: number, ...backgrounds: string[]): string {
  const levels = backgrounds.map(luminance);
  const score = (candidate: string) => {
    const lightness = luminance(candidate);
    return Math.min(...levels.map((level) => contrast(lightness, level)));
  };
  if (score(color) >= minimum) return color;

  const original = lab(color);
  let bestColor = color;
  let bestAmount = Infinity;
  let bestScore = score(color);
  for (const lightness of [0, 1]) {
    const end: Channels = [lightness, 0, 0];
    // Sampling also finds usable middle tones when the backgrounds straddle the colour.
    for (let step = 1; step <= 32; step++) {
      const amount = step / 32;
      const candidate = hex(interpolate(original, end, amount));
      const ratio = score(candidate);
      if (bestAmount === Infinity && ratio > bestScore) {
        bestColor = candidate;
        bestScore = ratio;
      }
      if (ratio < minimum) continue;
      let low = (step - 1) / 32;
      let high = amount;
      for (let i = 0; i < 10; i++) {
        const middle = (low + high) / 2;
        if (score(hex(interpolate(original, end, middle))) >= minimum) high = middle;
        else low = middle;
      }
      if (high < bestAmount) {
        bestAmount = high;
        bestColor = hex(interpolate(original, end, high));
      }
      break;
    }
  }
  return bestAmount === Infinity && backgrounds.length > 1
    ? clampContrast(color, minimum, backgrounds[0])
    : bestColor;
}

/** CSS alpha uses source-over compositing in the sRGB channels. */
export function composite(foreground: string, background: string, opacity: number): string {
  const back = rgb(background);
  return '#' + rgb(foreground).map((value, i) =>
    Math.round(value * opacity + back[i] * (1 - opacity)).toString(16).padStart(2, '0'),
  ).join('');
}

/** OKLCH lightness (0..1), chroma and hue (degrees) of a hex colour. */
export function toOklch(color: string): [number, number, number] {
  const [lightness, a, b] = lab(color);
  const chroma = Math.hypot(a, b);
  const hue = chroma < 1e-4 ? 0 : ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  return [lightness, chroma, hue];
}

/**
 * The hex colour for an OKLCH value. Out-of-gamut values keep their lightness and hue and lose
 * chroma until they fit, so a hue change never jumps in brightness.
 */
export function fromOklch([lightness, chroma, hue]: readonly [number, number, number]): string {
  const l = Math.min(1, Math.max(0, lightness));
  const radians = (hue * Math.PI) / 180;
  const inGamut = (c: number) => {
    const a = c * Math.cos(radians), b = c * Math.sin(radians);
    const lms = [
      (l + 0.3963377774 * a + 0.2158037573 * b) ** 3,
      (l - 0.1055613458 * a - 0.0638541728 * b) ** 3,
      (l - 0.0894841775 * a - 1.291485548 * b) ** 3,
    ] as const;
    const channels = [
      4.0767416621 * lms[0] - 3.3077115913 * lms[1] + 0.2309699292 * lms[2],
      -1.2684380046 * lms[0] + 2.6097574011 * lms[1] - 0.3413193965 * lms[2],
      -0.0041960863 * lms[0] - 0.7034186147 * lms[1] + 1.707614701 * lms[2],
    ];
    return channels.every((channel) => channel >= -1e-4 && channel <= 1 + 1e-4);
  };
  let low = 0, high = Math.max(0, chroma);
  if (!inGamut(high)) {
    for (let step = 0; step < 24; step++) {
      const middle = (low + high) / 2;
      if (inGamut(middle)) low = middle; else high = middle;
    }
    high = low;
  }
  return hex([l, high * Math.cos(radians), high * Math.sin(radians)]);
}
