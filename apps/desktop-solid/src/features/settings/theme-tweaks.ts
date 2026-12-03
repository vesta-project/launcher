import { tweakFields, type TweakKey, type ThemeValues } from './theme-model';
import { mergeRail, type Finish, type Pattern, type Rail, type ThemeRecipe, type ThemeShape, type Weight } from './theme-roles';

/**
 * Personal tweaks to a v2 theme: what people change without making a copy. They are kept beside the
 * theme's file (the store's `tweaks`), never written into it, so Reset clears them and an update to
 * the file keeps them.
 *
 * A file may lock tweaks it depends on (`locks`). A locked tweak is ignored here, left out of the
 * Appearance page, and refused natively (author_theme_store.rs).
 */
export interface ThemeTweaks {
  finish?: Finish;
  corners?: NonNullable<ThemeShape['corners']>;
  bevel?: NonNullable<ThemeShape['bevel']>;
  border?: number;
  frameInset?: number;
  boardEdgeWidth?: number;
  rail?: Rail;
  texture?: Pattern;
  translucency?: number;
  grain?: number;
  weight?: Weight;
}

/** Tweaks a v2 file can carry and lock. */
export const recipeTweakKeys = [
  'finish', 'corners', 'bevel', 'border', 'frameInset', 'boardEdgeWidth', 'rail', 'texture', 'translucency', 'grain', 'weight',
] as const satisfies readonly TweakKey[];
export type RecipeTweakKey = (typeof recipeTweakKeys)[number];

const choices: Partial<Record<RecipeTweakKey, readonly string[]>> = {
  finish: ['glass', 'frosted', 'flat'],
  corners: ['square', 'soft', 'round'],
  bevel: ['flat', 'soft', 'classic', 'pixel', 'none'],
  rail: ['transparent', 'solid', 'content'],
  texture: ['none', 'grain', 'tiles'],
  weight: ['light', 'regular', 'heavy'],
};
const ranges: Partial<Record<RecipeTweakKey, [number, number]>> = {
  border: [0, 3],
  frameInset: [0, 32],
  boardEdgeWidth: [0, 3],
  translucency: [0, 100],
  grain: [0, 100],
};

/** Frame strengths are 0 to 100, and nothing else may be beside them. */
function validRail(value: unknown): boolean {
  if (typeof value === 'string') return choices.rail!.includes(value);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.entries(value).every(([key, part]) => (key === 'joint' ? part === 'blend' || part === 'clean'
    : key === 'library' ? typeof part === 'boolean'
    : (key === 'sidebar' || key === 'titlebar') && typeof part === 'number' && part >= 0 && part <= 100));
}

/** Valid, unlocked tweaks only; anything else (an older or hand-edited store) is dropped. */
export function cleanTweaks(tweaks: unknown, locks: readonly string[] = []): ThemeTweaks {
  if (!tweaks || typeof tweaks !== 'object') return {};
  const clean: Record<string, unknown> = {};
  for (const key of recipeTweakKeys) {
    const value = (tweaks as Record<string, unknown>)[key];
    if (value === undefined || locks.includes(key)) continue;
    const range = ranges[key];
    if (key === 'rail' ? validRail(value) : range ? typeof value === 'number' && Number.isFinite(value) && value >= range[0] && value <= range[1]
      : typeof value === 'string' && choices[key]!.includes(value)) clean[key] = value;
  }
  return clean as ThemeTweaks;
}

/**
 * The settings the Appearance page offers for a theme from a file: the list it declares, or a frame
 * and corners where it declares none and sets neither itself (a VS Code theme). Locks always win.
 */
export function offeredSettings(theme: {
  settings?: readonly RecipeTweakKey[];
  locks?: readonly string[];
  shape?: { rail?: unknown; corners?: unknown };
}): RecipeTweakKey[] {
  const offered = theme.settings ?? (['rail', 'corners'] as const).filter((key) => theme.shape?.[key] === undefined);
  return offered.filter((key) => !theme.locks?.includes(key));
}

export const hasTweaks = (tweaks: ThemeTweaks | undefined) => !!tweaks && Object.keys(tweaks).length > 0;

/** The recipe as it looks with the person's tweaks. Locked tweaks never apply. */
export function applyTweaks(recipe: ThemeRecipe, tweaks: ThemeTweaks | undefined): ThemeRecipe {
  const own = cleanTweaks(tweaks, recipe.locks);
  if (!hasTweaks(own)) return recipe;
  const { finish, texture, translucency, grain, weight, ...shape } = own;
  if (shape.rail) shape.rail = mergeRail(recipe.shape?.rail, shape.rail);
  return {
    ...recipe,
    ...(finish ? { finish } : {}),
    ...(translucency === undefined ? {} : { translucency }),
    ...(grain === undefined ? {} : { grain }),
    ...(weight ? { weight } : {}),
    ...(Object.keys(shape).length ? { shape: { ...recipe.shape, ...shape } } : {}),
    ...(texture ? { roles: { ...recipe.roles, 'frame-pattern': texture } } : {}),
  };
}

/**
 * Tweaks on a v1 theme's base values (a CSS theme from a file). The base keeps its own fields, so
 * a tweak is just a value over it. Locks come from the built-in the base starts from.
 */
export function applyBaseTweaks(base: ThemeValues, tweaks: ThemeTweaks | undefined, locks: readonly string[] = []): ThemeValues {
  const own = cleanTweaks(tweaks, locks);
  if (!hasTweaks(own)) return base;
  const next = { ...base } as Record<string, unknown>;
  for (const [key, value] of Object.entries(own)) {
    const field = tweakFields[key as TweakKey];
    if (field) next[field] = key === 'border' ? Math.min(Number(value), 6)
      : key === 'rail' && base.rail !== 'auto' && base.rail !== 'titlebar' ? mergeRail(base.rail, value as Rail) : value;
  }
  return next as ThemeValues;
}
