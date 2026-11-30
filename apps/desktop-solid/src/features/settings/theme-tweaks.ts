import { tweakFields, type TweakKey, type ThemeValues } from './theme-model';
import type { Finish, Pattern, ThemeRecipe, ThemeShape } from './theme-roles';

/**
 * Personal tweaks to a v2 theme: the Fine tune choices people make without making a copy. They are
 * kept beside the theme's file (the store's `tweaks`), never written into it, so Reset clears them
 * and an update to the file keeps them. Painting colours or the background makes a "My ..." copy
 * with the tweaks baked in; the copy then starts with none.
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
  rail?: NonNullable<ThemeShape['rail']>;
  texture?: Pattern;
}

/** Tweaks a v2 file can carry and lock. Translucency, grain and weight are built-in settings only. */
export const recipeTweakKeys = ['finish', 'corners', 'bevel', 'border', 'frameInset', 'boardEdgeWidth', 'rail', 'texture'] as const satisfies readonly TweakKey[];
export type RecipeTweakKey = (typeof recipeTweakKeys)[number];

const choices: Partial<Record<RecipeTweakKey, readonly string[]>> = {
  finish: ['glass', 'frosted', 'flat'],
  corners: ['square', 'soft', 'round'],
  bevel: ['flat', 'soft', 'classic', 'pixel', 'none'],
  rail: ['transparent', 'solid', 'content'],
  texture: ['none', 'grain', 'tiles'],
};
const ranges: Partial<Record<RecipeTweakKey, [number, number]>> = {
  border: [0, 3],
  frameInset: [0, 32],
  boardEdgeWidth: [0, 3],
};

/** Valid, unlocked tweaks only; anything else (an older or hand-edited store) is dropped. */
export function cleanTweaks(tweaks: unknown, locks: readonly string[] = []): ThemeTweaks {
  if (!tweaks || typeof tweaks !== 'object') return {};
  const clean: Record<string, unknown> = {};
  for (const key of recipeTweakKeys) {
    const value = (tweaks as Record<string, unknown>)[key];
    if (value === undefined || locks.includes(key)) continue;
    const range = ranges[key];
    if (range ? typeof value === 'number' && Number.isFinite(value) && value >= range[0] && value <= range[1]
      : typeof value === 'string' && choices[key]!.includes(value)) clean[key] = value;
  }
  return clean as ThemeTweaks;
}

export const hasTweaks = (tweaks: ThemeTweaks | undefined) => !!tweaks && Object.keys(tweaks).length > 0;

/** The recipe as it looks with the person's tweaks. Locked tweaks never apply. */
export function applyTweaks(recipe: ThemeRecipe, tweaks: ThemeTweaks | undefined): ThemeRecipe {
  const own = cleanTweaks(tweaks, recipe.locks);
  if (!hasTweaks(own)) return recipe;
  const { finish, texture, ...shape } = own;
  return {
    ...recipe,
    ...(finish ? { finish } : {}),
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
    if (field) next[field] = key === 'border' ? Math.min(Number(value), 6) : value;
  }
  return next as ThemeValues;
}
