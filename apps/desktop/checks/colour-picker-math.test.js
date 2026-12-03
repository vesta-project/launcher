import { describe, expect, test } from 'bun:test';
import {
  clampHsv,
  formatHex,
  hexToHsv,
  hsvToHex,
  hsvToRgb,
  hueToHex,
  isHex,
  normaliseHex,
  parseHex,
  rgbToHsv,
  wrapHue,
} from '../ui/components/colour-picker/colour-math.ts';

const close = (actual, expected, digits = 3) => {
  for (const key of Object.keys(expected)) expect(actual[key]).toBeCloseTo(expected[key], digits);
};

describe('colour picker maths', () => {
  test('hex to HSV for primaries, greys and the Vesta accent', () => {
    close(hexToHsv('#FF0000'), { h: 0, s: 1, v: 1 });
    close(hexToHsv('#00ff00'), { h: 120, s: 1, v: 1 });
    close(hexToHsv('#0000FF'), { h: 240, s: 1, v: 1 });
    close(hexToHsv('#FF00FF'), { h: 300, s: 1, v: 1 });
    close(hexToHsv('#000000'), { h: 0, s: 0, v: 0 });
    close(hexToHsv('#FFFFFF'), { h: 0, s: 0, v: 1 });
    close(hexToHsv('#808080'), { h: 0, s: 0, v: 128 / 255 });
    const accent = hexToHsv('#1AA3B8');
    expect(accent.h).toBeCloseTo(188.0, 0);
    expect(accent.s).toBeCloseTo(0.859, 2);
    expect(accent.v).toBeCloseTo(0.722, 2);
  });

  test('HSV to hex and back round-trips every 6-digit sample', () => {
    const samples = ['#1AA3B8', '#000000', '#FFFFFF', '#0A246A', '#D4D0C8', '#7F00FF', '#123456', '#FEDCBA', '#010101', '#FF8000'];
    for (const hex of samples) expect(hsvToHex(hexToHsv(hex))).toBe(hex);
    // A sweep through the whole space also survives the round trip.
    for (let h = 0; h < 360; h += 15) {
      for (const s of [0, 0.25, 0.5, 1]) {
        for (const v of [0, 0.4, 1]) {
          const hex = hsvToHex({ h, s, v });
          expect(hsvToHex(hexToHsv(hex))).toBe(hex);
        }
      }
    }
  });

  test('greys keep the fallback hue so dragging into black does not lose it', () => {
    expect(hexToHsv('#000000', 200).h).toBe(200);
    expect(hexToHsv('#777777', 45).h).toBe(45);
    expect(hexToHsv('#FF0000', 200).h).toBe(0);
    expect(rgbToHsv({ r: 255, g: 255, b: 255 }, 400).h).toBe(40);
  });

  test('clamping and hue wrapping', () => {
    expect(clampHsv({ h: 360, s: 1.4, v: -0.2 })).toEqual({ h: 0, s: 1, v: 0 });
    expect(clampHsv({ h: -30, s: -1, v: 2 })).toEqual({ h: 330, s: 0, v: 1 });
    expect(clampHsv({ h: Number.NaN, s: Number.NaN, v: Number.NaN })).toEqual({ h: 0, s: 0, v: 0 });
    expect(wrapHue(725)).toBe(5);
    expect(wrapHue(Number.POSITIVE_INFINITY)).toBe(0);
    // Out of range input still produces a valid colour.
    expect(hsvToHex({ h: 480, s: 2, v: 2 })).toBe('#00FF00');
    expect(formatHex({ r: 300, g: -5, b: 127.6 })).toBe('#FF0080');
    const rgb = hsvToRgb({ h: 0, s: 1, v: 1 });
    expect(rgb).toEqual({ r: 255, g: 0, b: 0 });
  });

  test('hex parsing accepts short, unhashed and mixed case input', () => {
    expect(parseHex('#abc')).toEqual({ r: 0xaa, g: 0xbb, b: 0xcc });
    expect(parseHex('1aa3b8')).toEqual({ r: 0x1a, g: 0xa3, b: 0xb8 });
    expect(parseHex('  #1Aa3B8 ')).toEqual({ r: 0x1a, g: 0xa3, b: 0xb8 });
    expect(normaliseHex('fff')).toBe('#FFFFFF');
    expect(hueToHex(120)).toBe('#00FF00');
  });

  test('invalid hex is rejected', () => {
    for (const bad of ['', '#', '#12', '#1234', '#12345', '#1234567', '#GGGGGG', 'red', 'rgb(0,0,0)', '##123456', '#12 34 56', null, undefined, 42]) {
      expect(parseHex(bad)).toBeNull();
      expect(isHex(bad)).toBe(false);
      expect(hexToHsv(bad)).toBeNull();
      expect(normaliseHex(bad)).toBeNull();
    }
  });
});
