import { fullHex } from './theme-colors';
import { adaptBackground, adaptLight, cleanBackground, LIGHT_SIZE, MAX_LIGHTS, settleLight, settleStop, type ThemeBackground, type ThemeLight } from './theme-gradient';
import { lightColor, mixHues, nearestPalette, paletteColors, type ThemePalette } from './theme-palette';
import { themeModes, type RoleOverrides, type Scheme, type ThemeColors, type ThemeRecipe } from './theme-roles';

/*
 * Edits to a custom theme's recipe (the Appearance page). Every edit returns a new recipe, and
 * changes nothing but what was painted.
 */

export type Paint = keyof ThemeColors;

function variantKey(recipe: ThemeRecipe, scheme: Scheme): Scheme {
  const { modes } = themeModes(recipe);
  return modes === 'both' ? scheme : modes;
}

export function coloursOf(recipe: ThemeRecipe, scheme: Scheme): ThemeColors {
  return { ...recipe.colors, ...recipe[variantKey(recipe, scheme)]?.colors };
}

/** Roles made from each colour. Painting the colour lets them follow it again. */
const madeFrom: Record<Paint, readonly string[]> = {
  frame: ['frame', 'frame-ink', 'titlebar', 'rail', 'rail-ink', 'rail-edge'],
  paper: [
    'board', 'sidebar', 'card', 'raised', 'raised-hover', 'well', 'track', 'thumb', 'selected', 'hover', 'placeholder',
    'line', 'line-strong', 'ink-muted', 'ink-faint', 'overlay', 'tooltip', 'accent-ink',
  ],
  ink: ['ink', 'ink-muted', 'ink-faint', 'frame-ink', 'rail-ink', 'overlay-ink', 'raised-ink', 'placeholder-ink', 'selected-ink'],
  accent: [
    'accent', 'accent-hover', 'accent-ink', 'on-accent', 'focus', 'selected', 'selected-ink', 'selected-border',
    'overlay', 'tooltip', 'progress', 'rail-marker', 'badge', 'badge-ink',
  ],
};
/** What a whole new palette leaves alone: status colours, artwork and texture. */
const keptRoles = /^(on-)?(danger|warning|success)|^art-|^frame-pattern$|^shadow$/;

function keepRoles(roles: RoleOverrides | undefined, keep: (role: string) => boolean): RoleOverrides | undefined {
  const left = Object.entries(roles ?? {}).filter(([role]) => keep(role));
  return left.length ? (Object.fromEntries(left) as RoleOverrides) : undefined;
}

function withRoles(recipe: ThemeRecipe, keep: (role: string) => boolean): ThemeRecipe {
  const next = { ...recipe, roles: keepRoles(recipe.roles, keep) };
  for (const key of ['light', 'dark'] as const) {
    if (recipe[key]) next[key] = { ...recipe[key], roles: keepRoles(recipe[key]!.roles, keep) };
  }
  return next;
}

/** One exact colour. The theme no longer follows its main colour. */
export function withColour(recipe: ThemeRecipe, paint: Paint, hex: string, scheme: Scheme): ThemeRecipe {
  const key = variantKey(recipe, scheme);
  const { palette: _palette, ...rest } = withRoles(recipe, (role) => !madeFrom[paint].includes(role));
  const variant = rest[key];
  const painted: ThemeRecipe = variant?.colors && paint in variant.colors
    ? { ...rest, [key]: { ...variant, colors: { ...variant.colors, [paint]: hex } } }
    : { ...rest, colors: { ...rest.colors, [paint]: hex } };
  if (paint !== 'frame') return painted;
  // A new frame carries its background with it, so the colours stay readable beside it.
  return mapBackgrounds(painted, (background, mode) => {
    if (mode !== key) return background;
    return background.lights
      ? { ...background, lights: background.lights.map((light) => ({ ...light, color: settleLight(light.color, hex) })) }
      : { ...background, stops: background.stops?.map((stop) => settleStop(fullHex(stop), hex)) };
  });
}

/**
 * The background for a colour mode: the mode's own one, else the theme's one background as it
 * adapts to this mode's frame (the same adaptation the theme applies, theme-roles.ts).
 */
export function backgroundOf(recipe: ThemeRecipe, scheme: Scheme): ThemeBackground | undefined {
  const own = cleanBackground(recipe[variantKey(recipe, scheme)]?.background);
  if (own) return own;
  const shared = cleanBackground(recipe.background);
  if (!shared || themeModes(recipe).modes !== 'both') return shared;
  return adaptBackground(shared, { light: fullHex(coloursOf(recipe, 'light').frame), dark: fullHex(coloursOf(recipe, 'dark').frame) }, scheme);
}

/** Both modes' backgrounds, kept apart: each mode's colours are then exactly what is shown. */
function mapBackgrounds(recipe: ThemeRecipe, change: (background: ThemeBackground, scheme: Scheme) => ThemeBackground | undefined): ThemeRecipe {
  return setBackgrounds(recipe, (scheme) => {
    const background = backgroundOf(recipe, scheme);
    return background && change(background, scheme);
  });
}

function setBackgrounds(recipe: ThemeRecipe, of: (scheme: Scheme) => ThemeBackground | undefined): ThemeRecipe {
  const { modes } = themeModes(recipe);
  const { background: _shared, ...rest } = recipe;
  const next: ThemeRecipe = rest;
  for (const key of modes === 'both' ? (['light', 'dark'] as const) : [modes]) {
    const { background: _own, ...variant } = recipe[key] ?? {};
    const background = of(key);
    // A fixed-mode theme keeps its one background at the top, as older files do.
    if (modes !== 'both') {
      if (background) next.background = background;
      if (recipe[key]) next[key] = variant;
    } else if (background || recipe[key]) {
      next[key] = { ...variant, ...(background ? { background } : {}) };
    }
  }
  return modes === 'both' ? { ...next, modes } : next;
}

/** The recipe with another one's background. Undo for a background edit. */
export const withBackgroundOf = (recipe: ThemeRecipe, other: ThemeRecipe): ThemeRecipe =>
  setBackgrounds(recipe, (scheme) => backgroundOf(other, scheme));

/** Where new lights go, by how many there are. */
const spots = [[8, 8], [94, 92], [62, 10]] as const;

export const paletteOf = (recipe: ThemeRecipe, scheme: Scheme): ThemePalette => recipe.palette ?? nearestPalette(coloursOf(recipe, scheme));

/** Repaint the whole theme from a main colour. Lights and stops keep their places. */
export function withPalette(recipe: ThemeRecipe, palette: ThemePalette): ThemeRecipe {
  const { modes } = themeModes(recipe);
  const plain = withRoles(recipe, (role) => keptRoles.test(role));
  const next: ThemeRecipe = { ...plain, palette, colors: paletteColors(palette, modes === 'light' ? 'light' : 'dark') };
  for (const key of ['light', 'dark'] as const) {
    if (next[key]) next[key] = { ...next[key], colors: undefined };
  }
  if (modes === 'both') next.light = { ...next.light, colors: paletteColors(palette, 'light') };
  const { lights: hues } = mixHues(palette.hue, palette.mix);
  const color = (index: number, scheme: Scheme) => lightColor(hues[index % 3]!, palette.colour, scheme, index);
  if (!backgroundOf(recipe, 'dark') && !backgroundOf(recipe, 'light')) return modes === 'both' ? { ...next, modes } : next;
  return setBackgrounds(next, (scheme) => {
    const background = backgroundOf(recipe, scheme);
    return background?.lights
      ? { lights: background.lights.map((light, index) => ({ ...light, color: color(index, scheme) })) }
      : background && { ...background, stops: background.stops?.map((_, index) => color(index, scheme)) };
  });
}

export const lightsOf = (recipe: ThemeRecipe, scheme: Scheme): ThemeLight[] => backgroundOf(recipe, scheme)?.lights ?? [];

/** Change the lights of both modes together. They keep the same order and places in each. */
function mapLights(recipe: ThemeRecipe, change: (lights: ThemeLight[], scheme: Scheme) => ThemeLight[]): ThemeRecipe {
  return setBackgrounds(recipe, (scheme) => {
    const lights = change(lightsOf(recipe, scheme), scheme);
    return lights.length ? { lights } : undefined;
  });
}

export function moveLight(recipe: ThemeRecipe, index: number, x: number, y: number): ThemeRecipe {
  const tenth = (value: number) => Math.round(Math.min(100, Math.max(0, value)) * 10) / 10;
  return mapLights(recipe, (lights) => lights.map((light, at) => (at === index ? { ...light, x: tenth(x), y: tenth(y) } : light)));
}

/** How far a light reaches, in percent of the window. */
export const resizeLight = (recipe: ThemeRecipe, index: number, size: number): ThemeRecipe =>
  mapLights(recipe, (lights) => lights.map((light, at) => (at === index ? { ...light, size: Math.min(100, Math.max(5, Math.round(size))) } : light)));

/** A picked colour, settled on the frame it was picked on. The other mode takes its own version. */
export function paintLight(recipe: ThemeRecipe, index: number, hex: string, scheme: Scheme): ThemeRecipe {
  const frame = (mode: Scheme) => coloursOf(recipe, mode).frame;
  const color = settleLight(hex, frame(scheme));
  return mapLights(recipe, (lights, mode) => lights.map((light, at) =>
    (at === index ? { ...light, color: mode === variantKey(recipe, scheme) ? color : adaptLight(color, frame(scheme), frame(mode)) } : light)));
}

export function addLight(recipe: ThemeRecipe): ThemeRecipe {
  const palette = paletteOf(recipe, 'dark');
  return mapLights(recipe, (lights, scheme) => {
    if (lights.length >= MAX_LIGHTS) return lights;
    const index = lights.length;
    // The first free place, so a new light never hides under another.
    const [x, y] = spots.find((spot) => lights.every((light) => Math.hypot(light.x - spot[0], light.y - spot[1]) > 20)) ?? spots[index]!;
    const color = lightColor(mixHues(palette.hue, palette.mix).lights[index]!, Math.max(palette.colour, 20), scheme, index);
    return [...lights, { color, x, y, size: LIGHT_SIZE }];
  });
}

export const removeLight = (recipe: ThemeRecipe, index: number): ThemeRecipe =>
  mapLights(recipe, (lights) => lights.filter((_, at) => at !== index));

/** Swap a background of stops for lights in the same colours. Only ever on request. */
export function useLights(recipe: ThemeRecipe): ThemeRecipe {
  return mapBackgrounds(recipe, (background, scheme) => ({
    lights: (background.stops ?? []).map((stop, index) => ({
      color: settleLight(stop, coloursOf(recipe, scheme).frame), x: spots[index]![0], y: spots[index]![1], size: LIGHT_SIZE,
    })),
  }));
}

/** One colour of a background of stops. The other mode takes its own version. */
export function paintStop(recipe: ThemeRecipe, index: number, hex: string, scheme: Scheme): ThemeRecipe {
  const frame = (mode: Scheme) => fullHex(coloursOf(recipe, mode).frame);
  return mapBackgrounds(recipe, (background, mode) => ({
    ...background,
    stops: background.stops?.map((stop, at) => (at !== index ? stop
      : settleStop(mode === variantKey(recipe, scheme) ? fullHex(hex) : adaptLight(hex, frame(scheme), frame(mode)), frame(mode)))),
  }));
}
