import { expect, test } from 'bun:test';
import { motionPresets, motionTokens, normalizeMotionStyle, resolveMotion, SPRING_EASE, SPRING_FALLBACK } from '../src/features/settings/motion-model';
import { resolveRecipe, resolveThemeTokens, themePresets } from '../src/features/settings/theme-model';

const colors = { frame: '#0d171c', paper: '#111d22', ink: '#e6eef0', accent: '#1aa3b8' };
const tokensFor = (template) => motionTokens(motionPresets[template]);

test('unknown or absent personal motion styles follow the theme', () => {
  for (const value of [undefined, null, 'theme', 'future', 'constructor', {}]) {
    expect(normalizeMotionStyle(value)).toBe('theme');
  }
  for (const template of Object.keys(motionPresets)) {
    expect(normalizeMotionStyle(template)).toBe(template);
  }
});

test('Classic is the default and motion overrides accept only supported values', () => {
  expect(resolveMotion()).toEqual(motionPresets.classic);
  expect(resolveMotion({ template: 'brisk' })).toEqual(motionPresets.brisk);
  expect(resolveMotion({ template: 'toString' })).toEqual(motionPresets.classic);
  expect(resolveMotion({ template: { toString: 0 } })).toEqual(motionPresets.classic);
  expect(resolveMotion({
    speed: 4, distance: -4, lift: 5, enterScale: NaN, easing: 'wobble', stagger: '20',
  }, 'drift')).toEqual({
    ...motionPresets.drift, speed: 1.25, distance: 0, lift: 3,
  });
});

test('templates have sized tokens, bounded durations and a spring fallback', () => {
  expect(tokensFor('classic')).toMatchObject({
    '--vesta-motion-distance': '6px',
    '--vesta-motion-stagger': '40ms',
    '--vesta-motion-lift': '3px',
    '--vesta-ease-enter': 'var(--vesta-ease-out)',
  });
  expect(tokensFor('drift')).toMatchObject({
    '--vesta-motion-distance': '12px',
    '--vesta-motion-enter-scale': '1',
    '--vesta-ease-enter': 'cubic-bezier(0.42, 0, 0.4, 1)',
  });
  expect(motionTokens(motionPresets.spring, true)['--vesta-ease-enter']).toBe(SPRING_EASE);
  expect(motionTokens(motionPresets.spring, false)['--vesta-ease-enter']).toBe(SPRING_FALLBACK);
  for (const { speed, enterScale } of Object.values(motionPresets)) {
    expect(180 * speed).toBeLessThanOrEqual(250);
    expect(240 * speed).toBeLessThanOrEqual(300);
    expect(enterScale).toBeGreaterThanOrEqual(0.9);
  }
});

test('each built-in and a recipe based on it emit the same motion template', () => {
  const templates = {
    vesta: 'classic', slate: 'brisk', mono: 'brisk', aurora: 'drift',
    haze: 'drift', sorbet: 'spring', legacy: 'drift', turf: 'brisk',
  };
  expect(themePresets.map(({ id }) => id)).toEqual(Object.keys(templates));
  for (const { id, values } of themePresets) {
    const expected = tokensFor(templates[id]);
    expect(resolveThemeTokens(values)).toMatchObject(expected);
    expect(resolveRecipe({ colors, base: id, modes: 'both' }, 'dark').tokens).toMatchObject(expected);
    expect(resolveRecipe({ colors, base: id, modes: 'both' }, 'light').tokens).toMatchObject(expected);
  }
});

test('unbased and unknown themes use Classic and a recipe override builds on its base', () => {
  expect(resolveRecipe({ colors }).tokens).toMatchObject(tokensFor('classic'));
  expect(resolveRecipe({ colors, base: 'missing' }).tokens).toMatchObject(tokensFor('classic'));
  expect(resolveRecipe({ colors, base: 'slate', motion: { distance: 7 } }).tokens).toMatchObject({
    ...tokensFor('brisk'),
    '--vesta-motion-distance': '7px',
  });
});
