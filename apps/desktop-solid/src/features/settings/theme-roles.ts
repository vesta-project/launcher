import type { MotionSpec } from './motion-model';
import { clampContrast, composite, fromOklch, fullHex, mix, onColor, toOklch } from './theme-colors';
import { adaptBackground, backdropColors, backgroundImage, cleanBackground, type ThemeBackground } from './theme-gradient';
import type { ThemePalette } from './theme-palette';

export type Scheme = 'light' | 'dark';
export type ThemeModes = Scheme | 'both';
export type Finish = 'glass' | 'frosted' | 'flat';
export type Pattern = 'none' | 'grain' | 'tiles';
type Bevel = 'flat' | 'soft' | 'classic' | 'pixel' | 'none';
export type Joint = 'blend' | 'clean';

/**
 * Strengths (percent) of the sidebar and titlebar, and how they meet. Unset is the theme's own. A
 * theme's own clean edge shows where the strengths differ; a chosen one shows between equal bars too.
 */
export interface FrameBars {
  sidebar?: number;
  titlebar?: number;
  joint?: Joint;
  /**
   * Background only in the library: the bars are opaque, and `sidebar`/`titlebar` are on (100, the
   * frame colour) or off (0, painted like the page). `joint` applies when both are on.
   */
  library?: boolean;
}

/**
 * The frame choice as stored, in `shape.rail`, the `rail` tweak and the built-in `rail` setting:
 * strengths, or a name. "content" is Library only as it first shipped (sidebar like the page, titlebar
 * on, clean edge); `{ library: true, sidebar, titlebar, joint }` chooses each. "solid" (100 and 100) and "transparent" (0, and
 * 0 for the titlebar unless the theme itself is see-through) are the older names.
 */
export type Rail = 'transparent' | 'solid' | 'content' | FrameBars;

/** The frame as drawn. Library only paints the sidebar like the pages, under an opaque titlebar. */
export interface FrameLook {
  sidebar: number;
  titlebar: number;
  joint: Joint;
  library: boolean;
}

export const solidFrame: FrameLook = { sidebar: 100, titlebar: 100, joint: 'blend', library: false };

/** Equal bars join unless a clean edge between them was chosen. */
const joined = (look: FrameLook): FrameLook =>
  look.sidebar === look.titlebar && look.joint === 'clean' ? { ...look, joint: 'blend' } : look;

/** A stored choice over the theme's own frame. Anything else ("auto") keeps the theme's own. */
export function frameLook(rail: unknown, own: FrameLook = solidFrame): FrameLook {
  // Library only keeps its own joint: the sidebar and titlebar are two colours, never one bar.
  if (rail === 'content') return { ...own, sidebar: 0, titlebar: 100, joint: 'clean', library: true };
  if (rail && typeof rail === 'object' && (rail as FrameBars).library) {
    const bars = rail as FrameBars;
    const on = (value: number | undefined) => (value === 0 ? 0 : 100);
    return { ...own, sidebar: on(bars.sidebar), titlebar: on(bars.titlebar), joint: bars.joint === 'clean' ? 'clean' : 'blend', library: true };
  }
  if (rail === 'solid') return joined({ ...own, sidebar: 100, titlebar: 100, library: false });
  // "titlebar" was a separate choice for one build.
  if (rail === 'transparent' || rail === 'titlebar') {
    return joined({ ...own, sidebar: 0, titlebar: own.sidebar === 0 ? own.titlebar : 0, library: false });
  }
  if (!rail || typeof rail !== 'object') return joined(own);
  const bars = rail as FrameBars;
  const strength = (value: unknown, fallback: number) =>
    typeof value === 'number' && Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : fallback;
  const look: FrameLook = {
    sidebar: strength(bars.sidebar, own.sidebar),
    titlebar: strength(bars.titlebar, own.titlebar),
    joint: own.joint,
    library: false,
  };
  return bars.joint === 'blend' || bars.joint === 'clean' ? { ...look, joint: bars.joint } : joined(look);
}

/** A look written out in full, so a copy or an export keeps it whatever it is based on. */
export function frameChoice(look: FrameLook): Rail {
  if (look.library) {
    const { sidebar, titlebar, joint } = look;
    return sidebar === 0 && titlebar === 100 && joint === 'clean' ? 'content' : { library: true, sidebar, titlebar, joint };
  }
  const { sidebar, titlebar, joint } = look;
  return sidebar === 100 && titlebar === 100 && joint === 'blend' ? 'solid' : { sidebar, titlebar, joint };
}

/** A tweak over a file's own choice: what the tweak leaves out stays the file's (Rail::over in Rust). */
export function mergeRail(own: Rail | undefined, tweak: Rail): Rail {
  return typeof own === 'object' && typeof tweak === 'object' ? { ...own, ...tweak }
    : own === 'transparent' && typeof tweak === 'object' ? { sidebar: 0, titlebar: 0, ...tweak } : tweak;
}

/** Library only's bars are opaque: on or off, never a strength. */
export const frameStrengths = (look: FrameLook) => (look.library ? { sidebar: 100, titlebar: 100 } : look);
/** Whether a bar shows in the frame colour (Library only can paint one like the page instead). */
export const barShown = (look: FrameLook, bar: 'sidebar' | 'titlebar') => !look.library || look[bar] !== 0;

/** The weaker bar, 0 to 1: how far the background shows behind the library and a window effect through the frame. */
const weakest = (look: FrameLook) => Math.min(look.sidebar, look.titlebar) / 100;

/**
 * What the frame's CSS reads (app/frame.css): the two strengths, and the joint. A blend has a ramp
 * where the strengths differ, and equal ones are one bar with the rounded joint. A clean edge has a
 * hairline up its seam and no rounded joint.
 */
export function frameTokens(look: FrameLook, edge: string): Record<string, string> {
  const { sidebar, titlebar } = frameStrengths(look);
  const differ = sidebar !== titlebar;
  // A bar switched off (Library only) meets the other in a straight seam, and draws no hairline:
  // it is gone into the page round it, not a bar of another colour.
  const shown = barShown(look, 'sidebar') && barShown(look, 'titlebar');
  const clean = look.joint === 'clean' || !shown;
  return {
    '--vesta-frame-sidebar': String(sidebar),
    '--vesta-frame-titlebar': String(titlebar),
    ...(differ && !clean ? { '--vesta-frame-ramp': '150px' } : {}),
    ...(clean ? { ...(shown ? { '--vesta-frame-seam': edge } : {}), '--vesta-rail-fillet': 'none' } : { '--vesta-frame-edge': edge }),
  };
}

/** How much of the page tint the library's card field keeps: all of it behind a solid frame. */
export function frameFieldShare(look: FrameLook, share: number): number {
  return look.library ? share : share + (1 - share) * weakest(look);
}


export interface ThemeColors {
  frame: string;
  paper: string;
  ink: string;
  accent: string;
}

export interface ThemeShape {
  corners?: 'square' | 'soft' | 'round';
  bevel?: Bevel;
  border?: number;
  focusWidth?: number;
  frameInset?: number;
  boardEdgeWidth?: number;
  rail?: Rail;
  finish?: Finish;
}

const extraColorRoles = [
  'overlay-ink', 'raised-ink', 'well-line', 'placeholder-ink', 'progress', 'rail-marker',
  'badge', 'badge-ink', 'console', 'console-ink', 'console-error', 'console-warning',
  'console-info', 'console-muted', 'console-selection', 'shadow',
] as const;
const coreColorRoles = [
  'frame', 'frame-ink', 'board', 'sidebar', 'card', 'raised', 'raised-hover', 'well', 'track',
  'thumb', 'selected', 'selected-ink', 'hover', 'placeholder', 'line', 'line-strong', 'ink',
  'ink-muted', 'ink-faint', 'accent', 'accent-hover', 'accent-ink', 'on-accent', 'focus', 'overlay',
  'tooltip', 'danger', 'warning', 'success', 'info', 'on-danger', 'on-warning', 'on-success',
  'on-info', 'danger-ink', 'warning-ink', 'success-ink', 'info-ink', 'art-scrim', 'rail-ink',
  'titlebar', 'rail', 'rail-edge', 'board-edge', 'selected-border',
] as const;
export const colorRoles = [...coreColorRoles, ...extraColorRoles] as const;
type ColorRole = (typeof colorRoles)[number];

export type RoleOverrides = Partial<Record<ColorRole, string>> & {
  'frame-pattern'?: Pattern;
  'art-backdrop'?: 'on' | 'off';
};

export interface ThemeVariant {
  colors?: Partial<ThemeColors>;
  roles?: RoleOverrides;
  background?: ThemeBackground;
}

export interface ThemeRecipe {
  colors: ThemeColors;
  shape?: Omit<ThemeShape, 'finish'>;
  finish?: Finish;
  contrast?: 'clamp';
  modes?: ThemeModes;
  defaultMode?: Scheme;
  light?: ThemeVariant;
  dark?: ThemeVariant;
  roles?: RoleOverrides;
  fonts?: { ui: 'system' | 'tahoma' };
  /** A hand-made background behind the frame (theme-gradient.ts). A variant's own one wins. */
  background?: ThemeBackground;
  /** Motion is shared across light and dark. */
  motion?: MotionSpec;
  /** How see-through pages are, 0 to 100. Unset keeps the finish's own share (README). */
  translucency?: number;
  /** Grain on the frame, 0 to 100. */
  grain?: number;
  weight?: Weight;
  /** The built-in this was made from. It keeps its spacing, corners, shadows and frame tint. */
  base?: string;
  /** The main colour the theme's colours were made from (theme-palette.ts). */
  palette?: ThemePalette;
  stylePack?: 'turf';
  /** How the style pack is drawn. "plain" leaves out Turf's grass. */
  variant?: 'plain';
  /** Tweaks the theme does not allow, because its look depends on them (theme-tweaks.ts). */
  locks?: readonly RecipeTweak[];
  /** Tweaks the Appearance page offers under the theme's name (offeredSettings in theme-tweaks.ts). */
  settings?: readonly RecipeTweak[];
}

type RecipeTweak = 'finish' | 'corners' | 'bevel' | 'border' | 'frameInset' | 'boardEdgeWidth' | 'rail' | 'texture' | 'translucency' | 'grain' | 'weight';
export type Weight = 'light' | 'regular' | 'heavy';

/** What a built-in base or a translucency value changes about how a recipe is drawn (theme-model.ts). */
export interface RecipeSurfaces {
  /** Shares, 0 to 1: the page's paint, the card field's least paint, the frame's paint at full strength. */
  panel?: number;
  field?: number;
  frame?: number;
  /** The built-in's own frame. Its pages and frame may be painted apart. */
  own?: FrameLook;
  /** The card field keeps only its least paint, whatever the frame. */
  openField?: boolean;
}

/** Also used by theme lists to choose each theme's initial preview scheme. */
export function themeModes(recipe: ThemeRecipe): { modes: ThemeModes; defaultMode: Scheme } {
  const modes = recipe.modes ?? (recipe.light && !recipe.dark ? 'light' : recipe.dark && !recipe.light ? 'dark' : 'both');
  return { modes, defaultMode: modes === 'both' ? recipe.defaultMode ?? 'dark' : modes };
}

/** A v2 theme's frame. A see-through copy of Turf keeps its full titlebar. */
export function recipeFrame(recipe: Pick<ThemeRecipe, 'shape' | 'stylePack'>): FrameLook {
  const rail = recipe.shape?.rail;
  return frameLook(rail, recipe.stylePack === 'turf' && rail !== undefined ? { ...solidFrame, sidebar: 0 } : solidFrame);
}

/** Copies of Turf keep its frame colour, a tint of the accent. */
function packRoles(recipe: ThemeRecipe, variant: ThemeVariant | undefined): RoleOverrides {
  if (recipe.stylePack !== 'turf' || recipeFrame(recipe).library) return {};
  const colors = { ...recipe.colors, ...variant?.colors };
  const bar = mix(colors.frame, colors.accent, 0.16);
  return { titlebar: bar, rail: bar };
}

export function resolveThemeRecipe(recipe: ThemeRecipe, scheme = themeModes(recipe).defaultMode, surfaces: RecipeSurfaces = {}) {
  const { modes } = themeModes(recipe);
  const mode = modes === 'both' ? scheme : modes;
  const variant = recipe[mode];
  // A mode's own gradient (older files) is used as saved. The theme's one gradient adapts to the
  // frame of each mode (theme-gradient.ts).
  const shared = cleanBackground(recipe.background);
  const frames = {
    light: fullHex(recipe.light?.colors?.frame ?? recipe.colors.frame),
    dark: fullHex(recipe.dark?.colors?.frame ?? recipe.colors.frame),
  };
  const result = resolveRoles(
    { ...recipe.colors, ...variant?.colors },
    { ...recipe.shape, rail: surfaces.own ? recipe.shape?.rail : frameChoice(recipeFrame(recipe)), finish: recipe.finish },
    { ...(surfaces.own ? {} : packRoles(recipe, variant)), ...recipe.roles, ...variant?.roles },
    mode,
    variant?.background ?? (shared && modes === 'both' ? adaptBackground(shared, frames, mode) : shared),
    recipe.contrast === 'clamp',
    surfaces,
  );
  result.tokens['--vesta-pack-edge'] = recipe.variant === 'plain' ? '0' : '1';
  if (recipe.fonts?.ui === 'tahoma') {
    result.tokens['--vesta-font-sans'] = 'Tahoma, "MS Sans Serif", Arial, sans-serif';
  }
  return result;
}

/**
 * Depth edges for a bevel, as box-shadow lists: raised faces (buttons, segmented thumb), sunken
 * wells (fields, tracks), surfaces (cards, settings panels) and the selected item (sidebar, nav).
 * Each bevel is its own material, not the same line with a tweak:
 *   flat     drawn: a crisp hairline round every part, no shadow
 *   soft     moulded: no outline, a lit top edge, soft shadows under faces and inside wells
 *   classic  two-tone edges, light top left and dark bottom right
 *   pixel    hard 2px outline and a solid drop under faces, no blur anywhere
 * The selected item never gets a hard ring: a fill does that job (rail.css).
 */
export function bevelEdges(bevel: Bevel, raised: string, line: string, border: number, strong = line): [string, string, string, string] {
  const stroke = `inset 0 0 0 ${Math.min(border, 1)}px ${line}`;
  switch (bevel) {
    // Draws nothing, but stays a valid entry in a part's own shadow list (unlike 'none').
    case 'none': return ['0 0 transparent', '0 0 transparent', '0 0 transparent', '0 0 transparent'];
    case 'flat': return [stroke, stroke, stroke, '0 0 transparent'];
    case 'soft': return [
      'inset 0 1px #ffffff29, 0 1px 2px #00000052, 0 4px 10px -2px #00000066',
      'inset 0 2px 5px #000000a6, inset 0 -1px #ffffff33',
      'inset 0 1px #ffffff1f, 0 2px 4px #00000040, 0 14px 30px -10px #00000080',
      'inset 0 2px 4px #00000052',
    ];
    case 'classic': {
      const highlight = mix(raised, '#fff', 0.7);
      const shadow = mix(raised, '#000', 0.4);
      const innerLight = mix(raised, '#fff', 0.25);
      const innerDark = mix(raised, '#000', 0.24);
      const sunken = `inset 1px 1px ${innerDark}, inset -1px -1px ${highlight}, inset 2px 2px ${shadow}, inset -2px -2px ${innerLight}`;
      return [
        `inset 1px 1px ${highlight}, inset -1px -1px ${shadow}, inset 2px 2px ${innerLight}, inset -2px -2px ${innerDark}`,
        sunken,
        `inset 1px 1px ${highlight}, inset -1px -1px ${shadow}`,
        sunken,
      ];
    }
    case 'pixel': return [
      `inset 0 -3px #0005, inset 0 2px #fff3, 0 0 0 2px ${strong}`,
      `inset 0 3px #0006, inset 0 -2px #fff3, 0 0 0 2px ${strong}`,
      `0 0 0 2px ${strong}, 0 4px 0 2px #0004`,
      'inset 0 3px #0005',
    ];
  }
}

/**
 * The gutter round the page: one quiet step of lightness from the frame (lighter, or darker when
 * there is no room), so the titlebar and sidebar read as a bar even when frame and page are painted
 * the same colour. A weaker frame takes a smaller step. Hue and chroma stay the frame's own.
 */
/** Library only's surround: a step darker than the frame in dark, lighter in light. */
function surroundOf(frame: string, scheme: Scheme): string {
  const [lightness, chroma, hue] = toOklch(fullHex(frame));
  return scheme === 'dark' && lightness >= 0.07 ? fromOklch([lightness - 0.04, chroma, hue]) : gutterOf(frame);
}

export function gutterOf(frame: string, strength = 1): string {
  const [lightness, chroma, hue] = toOklch(fullHex(frame));
  const step = 0.04 * strength;
  return fromOklch([lightness + step <= 0.97 ? lightness + step : lightness - step, chroma, hue]);
}

/**
 * How much of the page tint the library's card field keeps where the background shows through it
 * fully (a clear frame, or Library only). Glass at its usual translucency, for every finish: the
 * finish only changes surfaces, never where the background shows.
 */
export const libraryFieldShare = 0.35;

/** Derive concrete roles and the CSS token aliases used by the current UI. */
export function resolveRoles(base: ThemeColors, shape: ThemeShape, overrides: RoleOverrides, scheme: Scheme, background?: ThemeBackground, readable = false, surfaces: RecipeSurfaces = {}) {
  const color = (key: ColorRole, fallback: string) => overrides[key] ?? fallback;
  const checked = (key: ColorRole, fallback: string, ratio: number, ...surfaces: string[]) =>
    readable ? clampContrast(color(key, fallback), ratio, ...surfaces) : color(key, fallback);
  const deep = scheme === 'dark' ? '#000000' : '#ffffff';
  const finish = shape.finish ?? 'glass';
  const frame = color('frame', base.frame);
  const paper = base.paper;
  const accent = color('accent', base.accent);
  const sourceInk = color('ink', base.ink);
  const board = color('board', paper);
  const boardAlpha = surfaces.panel !== undefined ? Math.round(surfaces.panel * 255)
    : overrides.board || finish === 'flat' ? 255 : finish === 'frosted' ? 224 : 194;
  const boardPaint = boardAlpha === 255 ? board : `${fullHex(board)}${boardAlpha.toString(16)}`;
  const look = { ...frameLook(shape.rail, surfaces.own) };
  // A hand-made background sits behind the frame; text is checked against all its colours as well.
  const gradient = cleanBackground(background);
  // The gutter round the page steps away from the frame (gutterOf), unless the frame sits on a
  // gradient or is painted by the theme itself. Library only keeps the full step, so its bars stand
  // out from the surround as a built-in's do (darker in dark, like their canvas), and a bar switched
  // off goes into it.
  const gutter = gradient || overrides.titlebar || overrides.rail ? frame
    : look.library ? surroundOf(frame, scheme) : gutterOf(frame, Math.max(look.sidebar, look.titlebar) / 100);
  const boardSurface = composite(board, gutter, boardAlpha / 255);
  const stops = gradient ? backdropColors(gradient, frame) : [];
  const boardOverStops = stops.map((stop) => composite(board, stop, boardAlpha / 255));
  // The frame decides where the background shows. Unless it is solid, the library's card field is
  // a window onto it (board.css), so text there is checked against the background showing through.
  const leastField = surfaces.field ?? libraryFieldShare;
  const fieldShare = !stops.length ? 1 : surfaces.openField ? leastField : frameFieldShare(look, leastField);
  const fieldOverStops = fieldShare < 1 ? stops.map((stop) => composite(board, stop, (boardAlpha / 255) * fieldShare)) : [];
  let card = color('card', mix(paper, sourceInk, 0.04));
  let raised = color('raised', mix(paper, sourceInk, 0.09));
  let raisedHover = color('raised-hover', mix(paper, sourceInk, 0.14));
  let well = color('well', mix(paper, deep, 0.28));
  let sidebar = color('sidebar', mix(paper, frame, 0.55));
  const grounds = [paper, card, boardSurface, ...boardOverStops, ...fieldOverStops, sidebar, raised, raisedHover, well];
  const clampedInk = clampContrast(sourceInk, 4.5, ...grounds);
  const ink = readable ? clampedInk : color('ink', clampedInk);
  if (readable) {
    // Shared text appears on several panels. Adjust a panel when the palette has
    // no single readable ink across all of them.
    [card, sidebar, raised, raisedHover, well] = [card, sidebar, raised, raisedHover, well]
      .map((surface) => clampContrast(surface, 4.5, ink)) as [string, string, string, string, string];
  }
  const overlay = color('overlay', mix(raised, accent, 0.08));
  const tooltip = color('tooltip', mix(raised, accent, 0.14));
  const textSurfaces = [paper, card, boardSurface, ...boardOverStops, ...fieldOverStops, sidebar, raised, raisedHover, well];
  const line = checked('line', clampContrast(mix(paper, sourceInk, 0.12), 1.4, paper), 1.4, paper);
  const lineStrong = checked('line-strong', clampContrast(mix(paper, sourceInk, 0.24), 1.4, paper), 1.4, paper);
  const selected = color('selected', mix(paper, accent, 0.22));
  const accentInk = checked('accent-ink', clampContrast(mix(accent, ink, 0.35), 4.5, paper, card, boardSurface), 4.5, paper, card, boardSurface);
  const onAccent = checked('on-accent', onColor(accent), 4.5, accent);
  // A bar switched off (Library only) is the surround, whatever colour the theme gives it.
  const titlebar = barShown(look, 'titlebar') ? color('titlebar', frame) : gutter;
  const rail = barShown(look, 'sidebar') ? color('rail', barShown(look, 'titlebar') ? titlebar : frame) : gutter;
  // Titlebar and sidebar painted apart never blend: they meet in a straight seam.
  const splitFrame = !surfaces.own && fullHex(rail).toLowerCase() !== fullHex(titlebar).toLowerCase();
  const strengths = frameStrengths(look);
  const differ = strengths.sidebar !== strengths.titlebar;
  if (splitFrame && differ) look.joint = 'clean';
  // Text is checked on its bar as it really shows: at its strength over whatever is behind it. A
  // blend runs from one strength to the other under the titlebar's text.
  const behind = stops.length ? stops : [gutter, frame];
  const over = (paint: string, strengths: number[]) => paint === 'transparent' ? [frame, ...stops]
    : strengths.map((strength) => strength * (look.library ? 1 : surfaces.frame ?? 1)).flatMap((strength) => strength === 100 ? [paint] : behind.map((under) => composite(paint, under, strength / 100)));
  const blend = differ && look.joint === 'blend' ? [0, 0.25, 0.5, 0.75].map((at) => strengths.sidebar + (strengths.titlebar - strengths.sidebar) * at) : [];
  const frameSurfaces = !barShown(look, 'titlebar') ? [gutter] : over(titlebar, [strengths.titlebar, ...blend]);
  const frameInk = checked('frame-ink', clampContrast(ink, 4.5, ...frameSurfaces), 4.5, ...frameSurfaces);
  const railSurfaces = !barShown(look, 'sidebar') ? [gutter] : over(rail, [strengths.sidebar]);
  const railInk = checked('rail-ink', clampContrast(frameInk, 4.5, ...railSurfaces), 4.5, ...railSurfaces);
  const muted = checked('ink-muted', clampContrast(mix(ink, paper, 0.32), 4.5, ...textSurfaces), 4.5, ...textSurfaces);
  const pattern = overrides['frame-pattern'] ?? 'none';
  const artBackdrop = overrides['art-backdrop'] ?? (finish === 'flat' ? 'off' : 'on');
  const border = shape.border ?? 1;
  const [raisedEdge, sunkenEdge, surfaceEdge, selectedEdge] = bevelEdges(shape.bevel ?? 'soft', raised, line, border, lineStrong);
  // A quiet hairline where the frame meets the page (frame.css), at each bar's strength. Equal bars
  // painted apart have none.
  const edge = `${fullHex(frameInk)}1f`;
  const frameEdge = splitFrame && !differ && look.joint !== 'clean' && !look.library ? 'transparent' : edge;
  // Keep enough canvas tint for the frame text over a typical native material of this scheme.
  const frameText = [frameInk, ...(barShown(look, 'sidebar') ? [railInk] : [])];
  const materials = scheme === 'dark' ? ['#202020', '#2c2c2c'] : ['#f3f3f3', '#e4e4e4'];
  const readableAt = (alpha: number) => materials.every((material) => {
    const tint = composite(frame, material, alpha);
    return frameText.every((text) => clampContrast(text, 4.5, tint) === text);
  });
  let effectFloor = 0.15;
  while (effectFloor < 1 && !readableAt(effectFloor)) effectFloor = Math.round((effectFloor + 0.05) * 100) / 100;
  const radius = shape.corners === 'square' ? 0 : shape.corners === 'round' ? 1.5 : 1;
  const danger = color('danger', '#c83935');
  const warning = color('warning', '#e5a512');
  const success = color('success', '#258858');
  const info = color('info', accent);
  const roles = {
    danger, warning, success, info,
    'danger-ink': color('danger-ink', clampContrast(danger, 4.5, paper)),
    'warning-ink': color('warning-ink', clampContrast(warning, 4.5, paper)),
    'success-ink': color('success-ink', clampContrast(success, 4.5, paper)),
    'info-ink': color('info-ink', clampContrast(info, 4.5, paper)),
    'on-danger': color('on-danger', onColor(danger)), 'on-warning': color('on-warning', onColor(warning)),
    'on-success': color('on-success', onColor(success)), 'on-info': color('on-info', onColor(info)),
    frame, 'frame-ink': frameInk, board: boardPaint, sidebar, card, raised, 'raised-hover': raisedHover, well,
    track: checked('track', clampContrast(mix(paper, sourceInk, 0.18), 1.4, paper, card), 1.4, paper, card),
    thumb: color('thumb', mix(paper, sourceInk, 0.92)),
    selected, 'selected-ink': checked('selected-ink', clampContrast(ink, 4.5, selected), 4.5, selected),
    hover: readable ? clampContrast(color('hover', mix(paper, sourceInk, 0.06)), 4.5, ink) : color('hover', mix(paper, sourceInk, 0.06)),
    placeholder: color('placeholder', mix(paper, sourceInk, 0.1)),
    line, 'line-strong': lineStrong, ink,
    'ink-muted': muted,
    'ink-faint': checked('ink-faint', clampContrast(mix(ink, paper, 0.52), 3, ...textSurfaces), 3, ...textSurfaces),
    accent, 'accent-hover': checked('accent-hover', clampContrast(mix(accent, onAccent, 0.08), 4.5, onAccent), 4.5, onAccent),
    'accent-ink': accentInk, 'on-accent': onAccent, focus: color('focus', accentInk),
    overlay, tooltip, 'art-scrim': color('art-scrim', '#000000'),
    'frame-pattern': pattern, 'art-backdrop': artBackdrop, 'edge-raised': raisedEdge, 'edge-sunken': sunkenEdge,
    titlebar, rail, 'rail-ink': railInk, 'rail-edge': color('rail-edge', 'transparent'),
    'board-edge': color('board-edge', line), 'selected-border': color('selected-border', line),
  } satisfies Record<typeof coreColorRoles[number] | 'frame-pattern' | 'art-backdrop' | 'edge-raised' | 'edge-sunken', string>;
  const badge = color('badge', accent);
  const console = color('console', well);
  const extras = {
    'overlay-ink': checked('overlay-ink', clampContrast(ink, 4.5, overlay), 4.5, overlay),
    'raised-ink': checked('raised-ink', ink, 4.5, raised, raisedHover),
    'well-line': checked('well-line', line, 1.4, well),
    'placeholder-ink': checked('placeholder-ink', roles['ink-faint'], 4.5, well),
    progress: color('progress', accent),
    'rail-marker': checked('rail-marker', accent, 1.4, selected),
    badge, 'badge-ink': checked('badge-ink', onColor(badge), 4.5, badge),
    console, 'console-ink': checked('console-ink', ink, 4.5, console),
    'console-error': checked('console-error', danger, 4.5, console),
    'console-warning': checked('console-warning', warning, 4.5, console),
    'console-info': checked('console-info', info, 4.5, console),
    'console-muted': checked('console-muted', roles['ink-muted'], 4.5, console),
    'console-selection': color('console-selection', selected),
    shadow: overrides.shadow,
  };
  const tokens: Record<string, string> = {
    ...Object.fromEntries(coreColorRoles.map((key) => [`--vesta-color-${key}`, roles[key]])),
    ...Object.fromEntries(extraColorRoles
      .filter((key) => extras[key] && (readable || overrides[key]))
      .map((key) => [`--vesta-color-${key}`, extras[key]])),
    '--vesta-color-canvas': gutter,
    '--vesta-color-canvas-fill': gutter,
    '--vesta-color-chrome': frame,
    '--vesta-color-panel': boardPaint,
    '--vesta-color-surface': paper,
    '--vesta-color-surface-sunken': well,
    '--vesta-color-surface-raised': raised,
    '--vesta-color-fill': roles.hover,
    '--vesta-color-fill-hover': mix(paper, sourceInk, 0.12),
    '--vesta-color-fill-active': mix(paper, sourceInk, 0.16),
    '--vesta-color-text': ink,
    '--vesta-color-text-muted': roles['ink-muted'],
    '--vesta-color-text-subtle': roles['ink-faint'],
    ...(surfaces.own ? {
      '--vesta-color-frame-ink-muted': clampContrast(muted, 4.5, ...frameSurfaces),
      '--vesta-color-rail-ink-muted': clampContrast(muted, 4.5, ...railSurfaces),
    } : {}),
    '--vesta-color-track-text': readable ? clampContrast(ink, 4.5, roles.track) : ink,
    '--vesta-color-selected-text': roles['selected-ink'],
    '--vesta-color-accent-text': accentInk,
    '--vesta-color-accent-active': clampContrast(mix(accent, onAccent, 0.14), 4.5, onAccent),
    '--vesta-color-accent-border': accentInk,
    '--vesta-color-overlay-text': extras['overlay-ink'],
    '--vesta-color-tooltip-text': clampContrast(ink, 4.5, tooltip),
    '--vesta-color-border': line,
    '--vesta-color-border-strong': lineStrong,
    '--vesta-color-media-shade': roles['art-scrim'],
    '--vesta-board-edge-width': `${shape.boardEdgeWidth ?? 1}px`,
    '--vesta-frame-inset': `${shape.frameInset ?? 16}px`,
    '--vesta-frame-gutter': 'transparent',
    // Library only: a ring of plain canvas round the page (board.css), so the background shows only
    // through the page, behind the library.
    ...(look.library ? {
      '--vesta-board-gutter-fill': 'var(--vesta-color-canvas)',
      ...(!splitFrame && look.joint === 'blend' ? { '--vesta-board-fillet-fill': 'var(--vesta-color-titlebar)' } : {}),
    } : {}),
    '--vesta-rail-fillet': splitFrame || look.joint === 'clean' ? 'none' : '""',
    '--vesta-board-gutter-corners': look.library || splitFrame && strengths.sidebar === 100 && strengths.titlebar === 100 ? '""' : 'none',
    '--vesta-border-width': `${border}px`,
    ...(shape.focusWidth === undefined ? {} : { '--vesta-focus-width': `${shape.focusWidth}px` }),
    ...(extras.shadow ? { '--vesta-shadow-lg': `0 12px 32px ${extras.shadow}` } : {}),
    ...(readable ? { '--vesta-color-console-selection-ink': clampContrast(extras['console-ink'], 4.5, extras['console-selection']) } : {}),
    '--vesta-radius-factor': String(radius),
    '--vesta-radius-sm': `${4 * radius}px`,
    '--vesta-radius-md': `${6 * radius}px`,
    '--vesta-radius-lg': `${8 * radius}px`,
    '--vesta-radius-xl': `${12 * radius}px`,
    '--vesta-radius-control': `${6 * radius}px`,
    '--vesta-radius-container': `${8 * radius}px`,
    '--vesta-radius-full': radius === 0 ? '0px' : '9999px',
    '--vesta-edge-raised': raisedEdge,
    '--vesta-edge-sunken': sunkenEdge,
    '--vesta-edge-selected': selectedEdge,
    '--vesta-edge-surface': surfaceEdge,
    '--vesta-frame-edge': 'transparent',
    ...frameTokens(look, frameEdge),
    '--vesta-theme-field-scale': `${Math.round(fieldShare * 100)}%`,
    '--vesta-theme-canvas-floor': `${Math.round(effectFloor * 100)}%`,
    '--vesta-theme-opaque-panel': boardSurface,
    '--vesta-theme-opaque-titlebar': titlebar === 'transparent' ? gutter : titlebar,
    '--vesta-theme-opaque-rail': rail === 'transparent' ? gutter : rail === boardPaint ? boardSurface : rail,
    '--vesta-control-edge-raised': raisedEdge,
    '--vesta-control-edge-sunken': sunkenEdge,
    '--vesta-control-raised': raised,
    '--vesta-switch-track': roles.track,
    '--vesta-switch-thumb': roles.thumb,
    '--vesta-art-backdrop-opacity': artBackdrop === 'off' ? '0' : '0.55',
    ...(gradient ? { '--vesta-theme-background': backgroundImage(gradient) } : {}),
  };
  for (const tone of ['danger', 'warning', 'success', 'info'] as const) {
    const ink = roles[`${tone}-ink`];
    const on = roles[`on-${tone}`];
    tokens[`--vesta-color-${tone}-text`] = ink;
    tokens[`--vesta-color-${tone}-border`] = ink;
    tokens[`--vesta-color-${tone}-hover`] = clampContrast(mix(roles[tone], on, 0.08), 4.5, on);
    tokens[`--vesta-color-${tone}-active`] = clampContrast(mix(roles[tone], on, 0.14), 4.5, on);
  }
  return { roles, tokens };
}
