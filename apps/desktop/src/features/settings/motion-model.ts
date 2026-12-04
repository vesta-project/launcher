/** Templates set token values. The preferences layer takes precedence for reduced motion. */
export type MotionTemplate = 'classic' | 'brisk' | 'drift' | 'spring';
export type MotionStyle = 'theme' | MotionTemplate;
type MotionEasing = 'out' | 'smooth' | 'spring';

interface MotionValues {
  speed: number;
  distance: number;
  enterScale: number;
  pressScale: number;
  stagger: number;
  lift: number;
  easing: MotionEasing;
}

export type MotionSpec = { template?: MotionTemplate } & Partial<MotionValues>;

export const motionPresets: Record<MotionTemplate, MotionValues> = {
  classic: { speed: 1, distance: 6, enterScale: 0.96, pressScale: 0.97, stagger: 40, lift: 3, easing: 'out' },
  brisk: { speed: 0.75, distance: 0, enterScale: 1, pressScale: 0.99, stagger: 15, lift: 0, easing: 'out' },
  drift: { speed: 1.25, distance: 12, enterScale: 1, pressScale: 0.98, stagger: 60, lift: 3, easing: 'smooth' },
  spring: { speed: 1.1, distance: 8, enterScale: 0.9, pressScale: 0.95, stagger: 45, lift: 3, easing: 'spring' },
};

const motionBounds = {
  speed: [0.75, 1.25],
  distance: [0, 12],
  enterScale: [0.9, 1],
  pressScale: [0.95, 1],
  stagger: [0, 60],
  lift: [0, 3],
} as const;

/** Sampled spring with 2.8% overshoot. Older WebKit uses a cubic curve instead. */
export const SPRING_EASE = 'linear(0, 0.056, 0.185, 0.342, 0.5, 0.643, 0.761, 0.854, 0.923, 0.97, 1.001, 1.018, 1.026, 1.028, 1.027, 1.023, 1.018, 1.014, 1.01, 1.007, 1)';
export const SPRING_FALLBACK = 'cubic-bezier(0.34, 1.36, 0.64, 1)';
const springSupported = globalThis.CSS?.supports?.('transition-timing-function', 'linear(0, 1)') ?? false;

function isMotionTemplate(value: unknown): value is MotionTemplate {
  return typeof value === 'string' && Object.hasOwn(motionPresets, value);
}

export function normalizeMotionStyle(value: unknown): MotionStyle {
  return isMotionTemplate(value) ? value : 'theme';
}

export function resolveMotion(spec?: MotionSpec, fallback: MotionTemplate = 'classic'): MotionValues {
  const template = spec?.template ?? fallback;
  const name = isMotionTemplate(template) ? template : 'classic';
  const values = { ...motionPresets[name] };
  if (!spec) return values;

  for (const key of Object.keys(motionBounds) as (keyof typeof motionBounds)[]) {
    const value = spec[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) continue;
    const [min, max] = motionBounds[key];
    values[key] = Math.min(max, Math.max(min, value));
  }
  if (spec.easing === 'out' || spec.easing === 'smooth' || spec.easing === 'spring') values.easing = spec.easing;
  return values;
}

export function motionTokens(values: MotionValues, supportsSpring = springSupported): Record<string, string> {
  const enter = {
    out: 'var(--vesta-ease-out)',
    // Ease into the movement as well as out of it. Classic starts at full speed.
    smooth: 'cubic-bezier(0.42, 0, 0.4, 1)',
    spring: supportsSpring ? SPRING_EASE : SPRING_FALLBACK,
  };
  return {
    '--vesta-motion-speed': String(values.speed),
    '--vesta-ease-enter': enter[values.easing],
    '--vesta-motion-distance': `${values.distance}px`,
    '--vesta-motion-enter-scale': String(values.enterScale),
    '--vesta-motion-press-scale': String(values.pressScale),
    '--vesta-motion-stagger': `${values.stagger}ms`,
    '--vesta-motion-lift': `${values.lift}px`,
  };
}
