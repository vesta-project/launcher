import { motionTokens, resolveMotion, type MotionTemplate } from './motion-model';
import { clampContrast, fromOklch, fullHex, toOklch } from './theme-colors';
import {
  barShown, frameFieldShare, frameLook, frameTokens, resolveThemeRecipe, solidFrame, themeModes,
  type FrameLook, type Joint, type Rail, type Scheme, type ThemeModes, type ThemeRecipe, type Weight,
} from './theme-roles';

/** New rewrite contract. No legacy theme IDs, CSS selectors, or theme_data conversion. */
export const themeFields = {
  theme_id: "id",
  theme: "mode",
  theme_primary_hue: "hue",
  theme_style: "material",
  theme_translucency: "translucency",
  theme_grain: "grain",
  theme_gradient_enabled: "gradient",
  theme_gradient_type: "gradientType",
  theme_gradient_angle: "gradientAngle",
  theme_gradient_harmony: "gradientHarmony",
  theme_border_width: "borderWidth",
  theme_weight: "weight",
  theme_corners: "corners",
  theme_bevel: "bevel",
  theme_rail: "rail",
  theme_frame_inset: "frameInset",
  theme_board_edge: "boardEdgeWidth",
  theme_variant: "variant",
} as const;
export const defaultTheme = {
  id: "vesta",
  mode: "system",
  hue: 207,
  material: "glass",
  translucency: 60,
  grain: 20,
  gradient: true,
  gradientType: "radial",
  gradientAngle: 135,
  gradientHarmony: "analogous",
  borderWidth: 1,
  weight: "regular",
  /** "auto" keeps the preset's own corners, bevel and frame (rail). */
  corners: "auto",
  bevel: "auto",
  rail: "auto" as "auto" | "titlebar" | Rail,
  frameInset: 16,
  boardEdgeWidth: 0,
  /** One of the theme's own variants. "auto", or one it does not declare, is its own look. */
  variant: "auto",
} as const;

export function themeSettings(theme: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(themeFields).map(([key, field]) => [key, theme[field] ?? defaultTheme[field]]),
  );
}

export function splitThemeUpdates(updates: Record<string, unknown>) {
  const theme: Record<string, unknown> = {};
  const config: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(updates)) {
    if (Object.hasOwn(themeFields, key))
      theme[themeFields[key as keyof typeof themeFields]] = value;
    else config[key] = value;
  }
  return { theme, config };
}

export const THEME_MIRROR_KEY = "vesta:rewrite-theme:v1";

export type ThemeValues = {
  [K in keyof typeof defaultTheme]: (typeof defaultTheme)[K] extends number
    ? number
    : (typeof defaultTheme)[K] extends boolean
      ? boolean
      : (typeof defaultTheme)[K] extends string
        ? string
        : (typeof defaultTheme)[K];
};

/** Declarative theme: capabilities decide which controls exist and how tokens resolve. */
export interface ThemeDefinition {
  id: string;
  name: string;
  /** Unset uses Classic. */
  motion?: MotionTemplate;
  /** null = the theme has no accent hue (Mono); a number is the default hue. */
  hue: number | null;
  /** Show the hue slider. */
  hueAdjustable: boolean;
  neutral: {
    hue: "accent" | number;
    chroma: { dark: number; light: number };
    /** Lightness shift of the neutral scale per scheme: positive lifts dark surfaces, negative deepens light ones. */
    lift?: { dark: number; light: number };
    /** 0..1: how much of the full chroma the lightest light-mode surfaces carry (default: nearly white). */
    tint?: number;
  };
  /** 0 = achromatic accent (Mono). */
  accentChroma: { dark: number; light: number };
  /** Radius factor and density unit. */
  radius: number;
  spaceUnit: string;
  /** spots = the Vesta signature glow only. */
  background: "spots" | "gradient" | "none";
  gradientAngle?: number;
  /** Default material. */
  material: "glass" | "frosted" | "flat";
  shadows: "soft" | "crisp" | "none";
  /** A fixed palette that ignores colour harmony (Aurora). */
  fixedHues?: [number, number, number];
  /** Background accent strengths (percent) when the default is too quiet. */
  backgroundStrengths?: [number, number, number];
  /**
   * Exact background colours, drawn at full strength instead of a tint of the canvas (Legacy
   * copies the old launcher's deep teal-to-magenta wash). Use light-dark() for both schemes.
   */
  gradientColors?: [string, string, string];
  /** Positions (percent) of the three colours along a linear gradient. */
  gradientStops?: [number, number, number];
  /** The weight the preset starts with (Legacy is heavy); people can change it in Appearance. */
  weight?: Weight;
  /**
   * The theme's own frame (the L of sidebar and titlebar), which Reset returns to: how strongly each
   * bar is drawn over the background (0 to 100, unset is a solid 100) and how they meet when they
   * differ. `library` paints the sidebar like the pages and shows the background only behind the
   * library cards. `paint` is the frame's colour when it is not the chrome.
   */
  frame?: { sidebar?: number; titlebar?: number; joint?: Joint; library?: true; paint?: string };
  /** The background shows behind the library cards whatever the frame. */
  openField?: true;
  /** The theme's own bevel, which the Default choice keeps. Unset draws no edges (Vesta). */
  bevel?: "flat" | "soft" | "classic" | "pixel" | "none";
  /** Frame thickness round the page (px, 0 to 32) the preset starts with. Default 16. */
  frameInset?: number;
  /** Page edge width (px, 0 to 3) the preset starts with. Default 0. */
  boardEdge?: number;
  /** Line weight (px) the preset starts with. Default 1. */
  borderWidth?: number;
  /** Grain and translucency the preset starts with. Defaults 20 and 60. */
  grain?: number;
  translucency?: number;
  /** The colour mode its shelf tile shows. Applying a theme never changes the colour mode. */
  defaultMode?: Scheme;
  /** Most a page panel may cover (percent); Legacy lets the wash tint its panels, as the old launcher did. */
  panelOpacity?: number;
  /**
   * Element styles only this theme ships (src/styles/packs/<name>.css). The runtime writes the name
   * to <html data-vesta-style-pack>; the pack's rules are keyed on it inside @layer theme.pack, so
   * no other theme changes, and author CSS still loads after it. Turf is the first.
   */
  stylePack?: "turf";
  /**
   * Personal tweaks the theme does not allow, because its look depends on them (Turf's finish and
   * bevel). A locked control is left out of the Appearance page and a stored value for it is
   * ignored: the theme's own value always applies. See theme-tweaks.ts.
   */
  locks?: readonly TweakKey[];
  /** The few settings the Appearance page offers under the theme's name, in order. May be empty. */
  settings: readonly SettingKey[];
  /** The theme's own word for a setting (Haze's mist), as a localisation id. */
  labels?: Partial<Record<SettingKey, string>>;
  /** A handful of hues to choose from, instead of the hue slider. */
  hues?: readonly { hue: number; label: string }[];
  /** The looks the `variant` setting chooses between. The first is the theme's own ("auto"). */
  variants?: readonly { id: string; label: string; look?: Partial<Pick<ThemeDefinition, "hue" | "neutral" | "fixedHues" | "packEdge">> }[];
  /** Whether the style pack draws its edge (Turf's grass). */
  packEdge?: boolean;
}

/** A setting a theme can offer: a personal tweak, or a built-in's own colour, glow or variant. */
export type SettingKey = TweakKey | "hue" | "gradient" | "variant";

export const themeDefinitions: readonly ThemeDefinition[] = [
  {
    id: "vesta",
    name: "Vesta",
    hue: 207,
    hueAdjustable: true,
    neutral: { hue: "accent", chroma: { dark: 0.01, light: 0.025 } },
    accentChroma: { dark: 0.12, light: 0.16 },
    radius: 1,
    spaceUnit: "4px",
    background: "spots",
    material: "glass",
    shadows: "soft",
    openField: true,
    settings: ["hue", "gradient", "rail"],
  },
  {
    // A tidy workbench: one flat sheet from edge to edge, every part drawn in a fine hairline.
    // The sidebar is painted like the page under a solid titlebar, with no frame round the page.
    id: "slate",
    motion: "brisk",
    name: "Slate",
    hue: 220,
    hueAdjustable: true,
    neutral: { hue: 255, chroma: { dark: 0.004, light: 0.006 } },
    accentChroma: { dark: 0.1, light: 0.13 },
    radius: 0.4,
    spaceUnit: "3.5px",
    background: "none",
    material: "flat",
    shadows: "crisp",
    frame: { library: true, joint: "clean" },
    bevel: "flat",
    frameInset: 0,
    boardEdge: 1,
    settings: [],
  },
  {
    // Ink on paper: no colour, square corners and bold ruled lines round a light page.
    id: "mono",
    motion: "brisk",
    name: "Mono",
    hue: null,
    hueAdjustable: false,
    neutral: { hue: 0, chroma: { dark: 0, light: 0 } },
    accentChroma: { dark: 0, light: 0 },
    radius: 0,
    spaceUnit: "4px",
    background: "none",
    material: "flat",
    shadows: "none",
    frame: { joint: "clean" },
    bevel: "none",
    frameInset: 12,
    boardEdge: 2,
    borderWidth: 2,
    defaultMode: "light",
    settings: ["border", "weight"],
  },
  {
    // Northern lights behind clear glass: a vivid sky fills a wide see-through frame and shows
    // through a faint titlebar, with a light, airy page floating in it.
    id: "aurora",
    motion: "drift",
    name: "Aurora",
    hue: 285,
    hueAdjustable: false,
    neutral: { hue: 285, chroma: { dark: 0.02, light: 0.03 } },
    accentChroma: { dark: 0.17, light: 0.2 },
    radius: 1.25,
    spaceUnit: "4px",
    background: "gradient",
    material: "glass",
    shadows: "soft",
    fixedHues: [165, 285, 330],
    backgroundStrengths: [34, 30, 30],
    weight: "light",
    frame: { sidebar: 0, titlebar: 30 },
    frameInset: 28,
    translucency: 75,
    grain: 10,
    settings: ["variant", "translucency"],
    labels: { variant: "prefs.appearance.sky" },
    variants: [
      { id: "auto", label: "prefs.appearance.sky-north" },
      { id: "dusk", label: "prefs.appearance.sky-dusk", look: { hue: 350, fixedHues: [50, 350, 300], neutral: { hue: 345, chroma: { dark: 0.02, light: 0.03 } } } },
      { id: "ice", label: "prefs.appearance.sky-ice", look: { hue: 225, fixedHues: [190, 235, 265], neutral: { hue: 235, chroma: { dark: 0.02, light: 0.03 } } } },
    ],
  },
  {
    // Soft and pillowy: milky frosted panels with moulded edges in a wide misty frame, on
    // mid-tone surfaces rather than near black.
    id: "haze",
    motion: "drift",
    name: "Haze",
    hue: 235,
    hueAdjustable: true,
    neutral: {
      hue: "accent",
      chroma: { dark: 0.012, light: 0.012 },
      lift: { dark: 0.12, light: 0 },
    },
    accentChroma: { dark: 0.09, light: 0.12 },
    radius: 1.5,
    spaceUnit: "4px",
    // A quiet mist from the top, not Vesta's glow.
    background: "gradient",
    gradientAngle: 180,
    backgroundStrengths: [14, 10, 12],
    material: "frosted",
    shadows: "soft",
    bevel: "soft",
    frameInset: 24,
    translucency: 40,
    grain: 45,
    settings: ["hue", "gradient", "rail"],
    labels: { gradient: "prefs.appearance.mist" },
  },
  {
    // Candy-bright and chunky: thick outlines, hard drop shadows and round corners on a
    // tinted light page.
    id: "sorbet",
    motion: "spring",
    name: "Sorbet",
    hue: 330,
    hueAdjustable: true,
    neutral: {
      hue: "accent",
      chroma: { dark: 0.03, light: 0.055 },
      lift: { dark: 0, light: -0.07 },
      tint: 0.9,
    },
    accentChroma: { dark: 0.15, light: 0.21 },
    radius: 1.25,
    spaceUnit: "4px",
    background: "gradient",
    material: "flat",
    shadows: "crisp",
    weight: "heavy",
    bevel: "pixel",
    frameInset: 20,
    boardEdge: 2,
    borderWidth: 2,
    defaultMode: "light",
    settings: ["hue", "border"],
    labels: { hue: "prefs.appearance.flavour" },
    hues: [
      { hue: 330, label: "prefs.appearance.flavour-raspberry" },
      { hue: 40, label: "prefs.appearance.flavour-peach" },
      { hue: 115, label: "prefs.appearance.flavour-lime" },
      { hue: 170, label: "prefs.appearance.flavour-mint" },
      { hue: 255, label: "prefs.appearance.flavour-blueberry" },
      { hue: 300, label: "prefs.appearance.flavour-grape" },
    ],
  },
  {
    id: "legacy",
    motion: "drift",
    name: "Legacy Vesta",
    hue: 187,
    hueAdjustable: false,
    // The old launcher, sampled from its screenshots: a deep teal corner (#1f5e5b) through slate
    // blue (#263e4c) to deep magenta-purple (#4f2159), under dark slate panels that let it tint
    // through. Light mode keeps the same path in pale tints.
    neutral: {
      hue: 225,
      chroma: { dark: 0.014, light: 0.012 },
      lift: { dark: 0.04, light: 0 },
      tint: 0.6,
    },
    accentChroma: { dark: 0.105, light: 0.12 },
    radius: 1,
    spaceUnit: "4px",
    background: "gradient",
    gradientAngle: 135,
    material: "glass",
    shadows: "soft",
    gradientColors: [
      "light-dark(oklch(0.88 0.05 185), #1f5e5b)",
      "light-dark(oklch(0.9 0.025 245), #263e4c)",
      "light-dark(oklch(0.86 0.06 320), #4f2159)",
    ],
    // Teal only owns the top-left corner; purple has the far half, as in the old launcher.
    gradientStops: [0, 25, 55],
    weight: "heavy",
    frame: { sidebar: 0, titlebar: 30 },
    panelOpacity: 80,
    settings: [],
  },
  {
    // A game launcher's workroom: flat charcoal sheets packed close, bold titles, raised
    // buttons and a grass-green play action. No gutter: the page runs to the window edge beside
    // a clear sidebar, and a green titlebar ending in grass fades in at the account tile.
    id: "turf",
    motion: "brisk",
    name: "Turf",
    hue: 142,
    hueAdjustable: false,
    neutral: {
      hue: 140,
      chroma: { dark: 0.003, light: 0.004 },
      lift: { dark: 0.08, light: -0.02 },
    },
    accentChroma: { dark: 0.15, light: 0.16 },
    radius: 0.25,
    spaceUnit: "3.25px",
    background: "none",
    material: "flat",
    shadows: "crisp",
    weight: "heavy",
    frame: { sidebar: 0, titlebar: 100, paint: "color-mix(in oklab, var(--vesta-color-canvas), var(--vesta-color-accent) min(100%, calc(30% * var(--vesta-bg-strength, 1))))" },
    bevel: "classic",
    frameInset: 0,
    stylePack: "turf",
    // Flat sheets and raised stone edges are the look; the other tweaks stay personal.
    locks: ["finish", "bevel"],
    settings: ["variant", "weight"],
    labels: { variant: "prefs.appearance.grass" },
    variants: [
      { id: "auto", label: "prefs.appearance.grass-on" },
      { id: "plain", label: "prefs.appearance.grass-off", look: { packEdge: false } },
    ],
  },
];

/**
 * Personal tweaks: what people change about a theme without making a copy of it. A
 * theme can lock any of them (ThemeDefinition.locks, or `locks` in a v2 file). Built-ins keep
 * them in their own stored values; v2 themes keep them beside the file (theme-tweaks.ts).
 */
export const tweakKeys = [
  "finish", "corners", "bevel", "border", "frameInset", "boardEdgeWidth", "rail", "texture",
  "translucency", "grain", "weight",
] as const;
export type TweakKey = (typeof tweakKeys)[number];

/** The built-in setting each tweak is stored in. Texture is a v2 file role only. */
export const tweakFields: Partial<Record<TweakKey, keyof ThemeValues>> = {
  finish: "material",
  corners: "corners",
  bevel: "bevel",
  border: "borderWidth",
  frameInset: "frameInset",
  boardEdgeWidth: "boardEdgeWidth",
  rail: "rail",
  translucency: "translucency",
  grain: "grain",
  weight: "weight",
};

/** Whether a theme lets people change this tweak. */
export const tweakable = (definition: Pick<ThemeDefinition, "locks">, key: TweakKey) => !definition.locks?.includes(key);

/**
 * Built-in values with the theme's locks applied: a locked field takes the theme's own value,
 * whatever was stored for it (an older save, or a value from before the lock existed).
 */
export function lockedValues(theme: ThemeValues, definition = themeDefinition(theme.id)): ThemeValues {
  if (!definition.locks?.length) return theme;
  const own = presetValues(definition);
  const next = { ...theme } as Record<string, unknown>;
  for (const key of definition.locks) {
    const field = tweakFields[key];
    if (field) next[field] = own[field];
  }
  return next as ThemeValues;
}

/**
 * Whether a built-in differs from its own look, so Reset has something to clear. That includes
 * values saved when the theme still offered them. The colour mode is not the theme's.
 */
export function themeChanged(values: ThemeValues): boolean {
  const definition = themeDefinition(values.id);
  const { theme_id: _id, ...own } = presetUpdates(definition);
  const now = themeSettings(lockedValues(values, definition));
  return Object.entries(own).some(([key, value]) => JSON.stringify(now[key]) !== JSON.stringify(value));
}

/** The definition as its chosen variant draws it. A variant it does not declare changes nothing. */
function variantLook(definition: ThemeDefinition, variant: string): ThemeDefinition {
  return { ...definition, ...definition.variants?.find((choice) => choice.id === variant)?.look };
}

/** Unknown stored ids fall back to Vesta. */
export function themeDefinition(id: string): ThemeDefinition {
  return themeDefinitions.find((definition) => definition.id === id) ?? themeDefinitions[0]!;
}

/** Settings written when a preset is chosen. Colour mode and window effect are never touched. */
export function presetUpdates(definition: ThemeDefinition): Record<string, unknown> {
  const values = presetValues(definition);
  const updates = themeSettings(values);
  delete updates.theme; // Colour mode belongs to the launcher, not the preset.
  return updates;
}

/** Complete defaults, including every advanced setting; never inherit another theme's edits. */
function presetValues(definition: ThemeDefinition): ThemeValues {
  return {
    ...defaultTheme,
    id: definition.id,
    hue: definition.hue ?? defaultTheme.hue,
    material: definition.material,
    gradient: definition.background !== "none",
    gradientType: definition.background === "gradient" ? "linear" : "radial",
    gradientAngle: definition.gradientAngle ?? defaultTheme.gradientAngle,
    weight: definition.weight ?? defaultTheme.weight,
    frameInset: definition.frameInset ?? defaultTheme.frameInset,
    boardEdgeWidth: definition.boardEdge ?? defaultTheme.boardEdgeWidth,
    borderWidth: definition.borderWidth ?? defaultTheme.borderWidth,
    grain: definition.grain ?? defaultTheme.grain,
    translucency: definition.translucency ?? defaultTheme.translucency,
  };
}

export const weights: readonly Weight[] = ["light", "regular", "heavy"];

/** How much room things take at each weight: spacing and control heights scale by this. */
export const densities: Record<Weight, number> = { light: 0.875, regular: 1, heavy: 1.15 };

/**
 * Weight is how heavy the launcher feels: spacing, control heights and text weight together.
 * Spacing follows the preset's own unit, scaled. Text steps are body, medium, semibold, bold and
 * heavy; Segoe UI Variable and SF Pro are variable, so in-between steps draw as asked (a static
 * font rounds to its nearest face).
 */
export function weightTokens(weight: string, spaceUnit: string): Record<string, string> {
  const key: Weight = weight === "light" || weight === "heavy" ? weight : "regular";
  const steps = key === "light" ? [370, 460, 560, 660, 760] : key === "heavy" ? [450, 560, 680, 760, 860] : [400, 500, 600, 700, 800];
  const names = ["regular", "medium", "semibold", "bold", "heavy"];
  const unit = Number.parseFloat(spaceUnit) || 4;
  return {
    "--vesta-density": String(densities[key]),
    "--vesta-space-unit": `${+(unit * densities[key]).toFixed(3)}px`,
    ...Object.fromEntries(names.map((name, index) => [`--vesta-weight-${name}`, String(steps[index])])),
  };
}

export const themePresets: {
  id: string;
  name: string;
  modes: ThemeModes;
  defaultMode: Scheme;
  definition: ThemeDefinition;
  values: ThemeValues;
}[] = themeDefinitions.map((definition) => ({
  modes: 'both',
  defaultMode: definition.defaultMode ?? 'dark',
  id: definition.id,
  name: definition.name,
  definition,
  values: presetValues(definition),
}));

const wrap = (hue: number) => ((hue % 360) + 360) % 360;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const pct = (value: number) => `${Math.round(value * 10) / 10}%`;

/** Hue the accent palette really uses: adjustable themes follow the setting, others are fixed. */
export function effectiveHue(definition: ThemeDefinition, hue: number): number {
  if (definition.hueAdjustable && Number.isFinite(hue)) return wrap(hue);
  return definition.hue ?? 0;
}

export interface MaterialOpacities {
  /** Shell canvas: the single frame tint over an applied native effect (dark scheme). */
  canvas: number;
  /** Light Mica is brighter, so the light frame tint is a little denser. */
  canvasLight: number;
  chrome: number;
  panel: number;
  overlay: number;
  /** The card field’s minimum share of the panel paint. */
  libraryScale: number;
}

/** Layer alphas (percent) from material and translucency. Pure; shared by tokens and checks. */
export function materialOpacities(theme: Pick<ThemeValues, "material" | "translucency">): MaterialOpacities {
  const flat = theme.material === "flat";
  const frosted = theme.material === "frosted";
  const t = clamp(Number.isFinite(theme.translucency) ? theme.translucency : 0, 0, 100);
  // Structure: canvas (most transparent) < chrome < panels < overlays; dense surfaces are opaque in CSS.
  const canvas = flat ? 100 : frosted ? 80 - 0.2 * t : 70 - 0.3 * t;
  const chrome = flat ? 100 : frosted ? 94 - 0.15 * t : 90 - 0.3 * t;
  const panel = flat ? 100 : frosted ? 97 - 0.1 * t : 96 - 0.15 * t;
  const overlay = flat ? 100 : frosted ? 94 - 0.2 * t : 92 - 0.37 * t;
  const canvasLight = Math.min(100, canvas + 8);
  const libraryScale = flat ? 100 : ((panel - 57) / panel) * 100;
  return { canvas, canvasLight, chrome, panel, overlay, libraryScale };
}

/** Effective coverage (0..100) of translucent layers stacked over the native backdrop. */
export function effectiveCoverage(...alphas: number[]): number {
  return (1 - alphas.reduce((rest, alpha) => rest * (1 - clamp(alpha, 0, 100) / 100), 1)) * 100;
}

/** A built-in's own background: colours at a share (percent) of the canvas, and where each sits. */
export type BuiltinArt =
  | { kind: "spots"; spots: { color: string; strength: number; x: number; y: number; width: number; height: number; reach: number }[] }
  | { kind: "linear" | "ellipse"; angle: number; stops: { color: string; strength: number; at?: number }[] };

export function builtinArt(values: ThemeValues): BuiltinArt | undefined {
  const def = variantLook(themeDefinition(values.id), values.variant);
  if (def.background === "none" || !values.gradient) return undefined;
  const hue = effectiveHue(def, values.hue);
  const harmony = values.gradientHarmony;
  const secondary =
    harmony === "complementary"
      ? hue + 180
      : harmony === "triadic"
        ? hue + 120
        : harmony === "analogous"
          ? hue + 30
          : hue;
  const end = harmony === "triadic" ? hue + 240 : harmony === "analogous" ? hue - 30 : hue;
  const vestaSignature = def.id === "vesta" && harmony === "analogous";
  const colors: [string, string, string] = def.gradientColors ?? (def.fixedHues
    ? [
        `oklch(0.74 0.14 ${def.fixedHues[0]})`,
        `oklch(0.62 0.2 ${def.fixedHues[1]})`,
        `oklch(0.76 0.16 ${def.fixedHues[2]})`,
      ]
    : [
        `oklch(0.74 0.13 ${hue})`,
        vestaSignature ? "oklch(0.6 0.2 285)" : `oklch(0.6 0.12 ${wrap(secondary)})`,
        vestaSignature ? "oklch(0.76 0.15 60)" : `oklch(0.76 0.12 ${wrap(end)})`,
      ]);
  const strengths: [number, number, number] =
    def.backgroundStrengths ?? (def.gradientColors ? [100, 100, 100] : def.background === "gradient" ? [20, 18, 20] : [13, 13, 12]);
  if (values.gradientType === "radial" && def.background === "spots") {
    const turn = ((values.gradientAngle - 135) * Math.PI) / 180;
    const spot = (index: number, x: number, y: number, width: number, height: number, reach: number) => ({
      color: colors[index]!, strength: strengths[index]!, width, height, reach,
      x: 50 + (x - 50) * Math.cos(turn) - (y - 50) * Math.sin(turn),
      y: 50 + (x - 50) * Math.sin(turn) + (y - 50) * Math.cos(turn),
    });
    return { kind: "spots", spots: [spot(0, 0, 0, 55, 50, 72), spot(1, 100, 100, 50, 55, 72), spot(2, 62, 108, 30, 30, 75)] };
  }
  return {
    kind: values.gradientType === "radial" ? "ellipse" : "linear",
    angle: values.gradientAngle,
    stops: colors.map((color, index) => ({ color, strength: strengths[index]!, at: def.gradientStops?.[index] })),
  };
}

function artImage(art: BuiltinArt): string {
  // Strength scales with --vesta-bg-strength (stronger in light mode); see theme-runtime.css.
  // Capped at 100%: exact colours (strength 100) stay valid when light mode raises the strength.
  const mix = (color: string, strength: number) =>
    `color-mix(in oklab, ${color} min(100%, calc(${strength}% * var(--vesta-bg-strength, 1))), transparent)`;
  if (art.kind === "spots") {
    return art.spots
      .map((spot) => `radial-gradient(${spot.width}% ${spot.height}% at ${spot.x}% ${spot.y}%, ${mix(spot.color, spot.strength)}, transparent ${spot.reach}%)`)
      .join(", ");
  }
  if (art.kind === "ellipse") {
    const radians = (art.angle * Math.PI) / 180;
    const share = [["", 1], [" 55%", 0.6], [" 100%", 0.4]] as const;
    const stops = art.stops.map((stop, index) => `${mix(stop.color, stop.strength * share[index]![1])}${share[index]![0]}`);
    return `radial-gradient(ellipse at ${50 + 40 * Math.cos(radians)}% ${50 + 40 * Math.sin(radians)}%, ${stops.join(", ")})`;
  }
  return `linear-gradient(${art.angle}deg, ${art.stops.map((stop) => `${mix(stop.color, stop.strength)}${stop.at === undefined ? "" : ` ${stop.at}%`}`).join(", ")})`;
}

/**
 * Pure application token resolver. No UI library, DOM, native API or persistence dependency.
 * `background` is the CSS image of a theme made from this built-in, instead of the built-in's own.
 */
export function resolveThemeTokens(values: ThemeValues, background?: string): Record<string, string> {
  const own = themeDefinition(values.id);
  const theme = lockedValues(values, own);
  const def = variantLook(own, theme.variant);
  const hue = effectiveHue(def, theme.hue);
  const material = theme.material;
  const flat = material === "flat";
  const frosted = material === "frosted";
  const { panel, overlay, chrome: surfaceChrome } = materialOpacities(theme);
  // The frame (titlebar, sidebar, the gutter round the page) is not a surface, so neither the finish
  // nor translucency changes it: its tint is the theme's own, scaled by the frame's strengths. Over a
  // window effect a flat theme's frame tints like glass, so the effect shows for every theme, and the
  // effect's own strength is the only control over how much (theme-runtime.css).
  const translucency = def.translucency ?? defaultTheme.translucency;
  const { chrome } = materialOpacities({ material: def.material, translucency });
  const glassy = def.material === "flat" ? "glass" : def.material;
  const { canvas, canvasLight } = materialOpacities({ material: glassy, translucency });
  const { libraryScale: fieldShare } = materialOpacities({ material: glassy, translucency: theme.translucency });
  const look = themeFrame(theme, def);
  const ownArt = builtinArt(theme);
  const image = background ?? (ownArt ? artImage(ownArt) : "none");
  // Library only: a bar that is on is painted like the page (opaque), or in the theme's own frame
  // paint (Turf's tinted canvas); one switched off is the canvas.
  const framePaint = look.library
    ? def.frame?.paint ?? "var(--vesta-theme-opaque-panel)"
    : def.frame?.paint ?? `color-mix(in oklab, var(--vesta-color-chrome-solid) ${pct(chrome)}, transparent)`;
  const frost = def.material === "frosted" && !look.library;
  const opaqueFramePaint = look.library || def.frame?.paint
    ? framePaint
    : `color-mix(in srgb, var(--vesta-color-chrome-solid) ${pct(chrome)}, var(--vesta-color-canvas))`;

  const neutralHue = def.neutral.hue === "accent" ? hue : def.neutral.hue;
  const shadows =
    def.shadows === "soft"
      ? [
          "0 1px 2px oklch(0 0 0 / 0.12)",
          "0 4px 12px oklch(0 0 0 / 0.16)",
          "0 12px 32px oklch(0 0 0 / 0.24)",
        ]
      : def.shadows === "crisp"
        ? [
            "0 1px 1px oklch(0 0 0 / 0.2)",
            "0 2px 6px oklch(0 0 0 / 0.22)",
            "0 6px 16px oklch(0 0 0 / 0.3)",
          ]
        : ["none", "none", "0 4px 12px oklch(0 0 0 / 0.18)"];

  return {
    "--vesta-theme-accent-hue": String(hue),
    "--vesta-neutral-hue": String(neutralHue),
    "--vesta-theme-neutral-chroma-dark": String(def.neutral.chroma.dark),
    "--vesta-theme-neutral-chroma-light": String(def.neutral.chroma.light),
    "--vesta-theme-neutral-lift-dark": String(def.neutral.lift?.dark ?? 0),
    "--vesta-theme-neutral-lift-light": String(def.neutral.lift?.light ?? 0),
    "--vesta-theme-neutral-tint-1": String(def.neutral.tint ?? 0.3),
    "--vesta-theme-neutral-tint-2": String(def.neutral.tint ?? 0.4),
    "--vesta-theme-accent-chroma-dark": String(def.accentChroma.dark),
    "--vesta-theme-accent-chroma-light": String(def.accentChroma.light),
    ...weightTokens(theme.weight, def.spaceUnit),
    "--vesta-border-width": `${theme.borderWidth}px`,
    "--vesta-theme-canvas-opacity": pct(canvas),
    "--vesta-theme-canvas-opacity-light": pct(canvasLight),
    "--vesta-theme-chrome-opacity": pct(surfaceChrome),
    // The frame decides where the background shows. Unless it is solid, the library and server card
    // fields keep only a share of the page tint (board.css). Whatever the finish, and only when there
    // is a background.
    "--vesta-theme-field-scale": pct(image === "none" ? 100 : def.openField ? fieldShare : frameFieldShare(look, fieldShare / 100) * 100),
    ...(frost ? {
      "--vesta-frame-veil": "light-dark(color-mix(in oklab, white 34%, transparent), color-mix(in oklab, white 5%, transparent))",
    } : {}),
    "--vesta-theme-frame-fill": framePaint,
    // Precompose the original tint and frost over the canvas before applying the bar strength.
    "--vesta-theme-opaque-frame": frost
      ? `light-dark(color-mix(in srgb, white 34%, ${opaqueFramePaint}), color-mix(in srgb, white 5%, ${opaqueFramePaint}))`
      : opaqueFramePaint,
    "--vesta-theme-opaque-panel": "color-mix(in srgb, color(from var(--vesta-color-panel) srgb r g b / 1) var(--vesta-theme-panel-opacity), var(--vesta-color-canvas))",
    "--vesta-theme-panel-opacity": pct(def.panelOpacity !== undefined && !flat ? Math.min(panel, def.panelOpacity) : panel),
    "--vesta-theme-overlay-opacity": pct(overlay),
    "--vesta-theme-overlay-blur": flat
      ? "none"
      : frosted
        ? "blur(28px) saturate(1.1)"
        : "blur(12px) saturate(1.4)",
    // Keep the full slider range subtle: 0..100 maps to 0..0.08 opacity.
    // Texture belongs behind content; flat material has none.
    "--vesta-theme-grain-opacity": flat
      ? "0"
      : String(Math.round(clamp(theme.grain, 0, 100) * 8) / 10000),
    "--vesta-theme-background": image,
    "--vesta-theme-shadow-sm": shadows[0]!,
    "--vesta-theme-shadow-md": shadows[1]!,
    "--vesta-theme-shadow-lg": shadows[2]!,
    "--vesta-pack-edge": def.packEdge === false ? "0" : "1",
    ...motionTokens(resolveMotion(undefined, own.motion)),
    ...fineTuneTokens(theme, def),
    // Every frame part a look can set, unset ("initial") unless this look sets it below, so a copy
    // of a theme drawn inside another (What's New, Appearance) never inherits the live one's.
    ...Object.fromEntries([
      "--vesta-color-rail", "--vesta-color-rail-edge", "--vesta-theme-opaque-rail", "--vesta-rail-fillet",
      "--vesta-color-titlebar", "--vesta-theme-opaque-titlebar", "--vesta-frame-gutter", "--vesta-board-fillet-fill", "--vesta-board-ring",
      "--vesta-rail-fillet-lift", "--vesta-board-gutter-fill", "--vesta-board-gutter-corners",
      "--vesta-frame-seam", "--vesta-frame-edge", "--vesta-frame-ramp",
    ].map((key) => [key, "initial"])),
    ...frameTokens(look, frameEdge),
    ...(look.library ? {
      // The frame as usual, opaque, with a ring round the page in the plain canvas colour under the
      // frame's hairlines (board.css), so the background shows only through the page, behind the
      // library. A bar switched off takes the canvas, so it goes into the plain surround.
      "--vesta-frame-veil": "transparent",
      "--vesta-board-ring": "var(--vesta-color-canvas)",
      "--vesta-board-gutter-corners": "none",
      // Blend: the frame's rounded corner in the ring's junction corner (board.css).
      ...(barShown(look, "sidebar") && barShown(look, "titlebar") && look.joint === "blend"
        ? { "--vesta-board-fillet-fill": "var(--vesta-color-titlebar, var(--vesta-theme-frame-fill, var(--vesta-color-chrome)))" }
        : {}),
      ...(barShown(look, "sidebar") ? {} : {
        "--vesta-color-rail": "var(--vesta-color-canvas)",
        "--vesta-theme-opaque-rail": "var(--vesta-color-canvas)",
      }),
      ...(barShown(look, "titlebar") ? {} : {
        "--vesta-color-titlebar": "var(--vesta-color-canvas)",
        "--vesta-theme-opaque-titlebar": "var(--vesta-color-canvas)",
      }),
    } : {}),
  };
}

/**
 * The built-in values a v2 theme draws with. With a `base` they are that built-in's own (spacing,
 * corners, shadows, frame tint) under what the file sets. Without one, the shared defaults.
 */
export function recipeValues(recipe: ThemeRecipe): ThemeValues {
  if (!recipe.base) {
    return {
      ...defaultTheme, material: recipe.finish ?? "glass", gradient: false, weight: recipe.weight ?? defaultTheme.weight,
      grain: recipe.grain ?? 0, translucency: recipe.translucency ?? defaultTheme.translucency,
    };
  }
  const definition = themeDefinition(recipe.base);
  const own = presetValues(definition);
  const shape = recipe.shape ?? {};
  return {
    ...own,
    hue: definition.hueAdjustable ? toOklch(fullHex(recipe.colors.accent))[2] : own.hue,
    material: recipe.finish ?? own.material,
    weight: recipe.weight ?? own.weight,
    grain: recipe.grain ?? own.grain,
    translucency: recipe.translucency ?? own.translucency,
    borderWidth: shape.border ?? own.borderWidth,
    frameInset: shape.frameInset ?? own.frameInset,
    boardEdgeWidth: shape.boardEdgeWidth ?? own.boardEdgeWidth,
    corners: shape.corners ?? "auto",
    bevel: shape.bevel ?? "auto",
    rail: shape.rail ?? "auto",
    variant: recipe.variant ?? "auto",
  };
}

/** The colours a theme with a `base` sets. Everything else is built the way the built-in builds it. */
const baseColors = [
  "canvas", "canvas-fill", "surface", "surface-sunken", "surface-raised", "text", "text-muted", "text-subtle",
  "border", "border-strong", "fill", "fill-hover", "fill-active", "focus", "accent", "on-accent", "accent-text",
  "overlay", "overlay-text", "tooltip", "tooltip-text", "frame-ink", "frame-ink-muted", "rail-ink", "rail-ink-muted",
] as const;

/** The UI library's own status text (dark, light), which a theme with a `base` keeps where it is readable. */
const statusText = {
  danger: { dark: [0.74, 0.14, 25], light: [0.5, 0.17, 25] },
  warning: { dark: [0.83, 0.13, 85], light: [0.5, 0.11, 70] },
  success: { dark: [0.76, 0.13, 155], light: [0.48, 0.12, 155] },
} as const;

/** Every token a v2 theme sets in one scheme, before its frame texture (theme-runtime.ts). */
export function resolveRecipe(recipe: ThemeRecipe, scheme: Scheme = themeModes(recipe).defaultMode) {
  const values = recipeValues(recipe);
  const definition = themeDefinition(values.id);
  const { modes } = themeModes(recipe);
  const mode = modes === "both" ? scheme : modes;
  const translucent = recipe.base !== undefined || recipe.translucency !== undefined;
  const glassy = (material: string) => (material === "flat" ? "glass" : material);
  const { roles, tokens: colors } = resolveThemeRecipe(recipe, scheme, {
    ...(translucent ? {
      panel: materialOpacities(values).panel / 100,
      field: materialOpacities({ ...values, material: glassy(recipe.base ? definition.material : values.material) }).libraryScale / 100,
    } : {}),
    ...(recipe.base ? {
      frame: materialOpacities({ material: definition.material, translucency: definition.translucency ?? defaultTheme.translucency }).chrome / 100,
      own: ownFrame(definition),
      openField: definition.openField,
    } : {}),
  });
  const tokens = resolveThemeTokens(values, recipe.base ? colors["--vesta-theme-background"] ?? "none" : undefined);
  if (recipe.motion) Object.assign(tokens, motionTokens(resolveMotion(recipe.motion, definition.motion)));
  if (!recipe.base) {
    if (!translucent) tokens["--vesta-theme-overlay-opacity"] = "100%";
    return { roles, tokens: { ...tokens, ...colors } };
  }
  for (const key of baseColors) tokens[`--vesta-color-${key}`] = colors[`--vesta-color-${key}`]!;
  for (const [tone, text] of Object.entries(statusText))
    tokens[`--vesta-color-${tone}-text`] = clampContrast(fromOklch(text[mode]), 4.5, colors["--vesta-color-surface"]!, roles.raised);
  const board = roles.board.slice(0, 7);
  // The frame's paint is a bar that shows: a titlebar switched off (Library only) is the surround,
  // and the sidebar beside it keeps the frame colour.
  const look = themeFrame(values, definition);
  const paint = !barShown(look, "titlebar") && barShown(look, "sidebar") ? roles.rail : roles.titlebar;
  return {
    roles,
    tokens: {
      ...tokens,
      "--vesta-color-chrome-solid": paint,
      "--vesta-color-chrome": `color-mix(in oklab, ${paint} var(--vesta-theme-chrome-opacity, 100%), transparent)`,
      "--vesta-color-panel": `color-mix(in oklab, ${board} var(--vesta-theme-panel-opacity, 100%), transparent)`,
      "--vesta-board-edge-width": `${clamp(values.boardEdgeWidth, 0, 3)}px`,
      "--vesta-theme-canvas-floor": colors["--vesta-theme-canvas-floor"]!,
      "--vesta-art-backdrop-opacity": colors["--vesta-art-backdrop-opacity"]!,
      ...(colors["--vesta-font-sans"] ? { "--vesta-font-sans": colors["--vesta-font-sans"] } : {}),
    },
  };
}

/** The theme's own frame: what Reset returns to. */
export function ownFrame(def: ThemeDefinition): FrameLook {
  const { library = false } = def.frame ?? {};
  // A Library only theme (Slate) paints its sidebar like the page unless it says otherwise.
  const { sidebar = library ? 0 : 100, titlebar = 100, joint = "blend" } = def.frame ?? {};
  return { ...solidFrame, sidebar, titlebar, joint, library };
}

/** The frame in effect: the person's choice, or the theme's own ("auto"). */
export function themeFrame(theme: Pick<ThemeValues, "rail">, def: ThemeDefinition): FrameLook {
  return frameLook(theme.rail, ownFrame(def));
}

/**
 * The quiet hairline where the frame meets the page (frame.css), at each bar's strength. Library
 * only has one up its sidebar instead.
 */
const frameEdge = "color-mix(in oklab, var(--vesta-color-text) 11%, transparent)";

const finiteOr = (value: unknown, fallback: number) => typeof value === "number" && Number.isFinite(value) ? value : fallback;

/** Radius tokens for a corner factor, restated so nested preview scopes never inherit the root's. */
export function radiusTokens(radius: number): Record<string, string> {
  return {
    "--vesta-radius-factor": String(radius),
    "--vesta-radius-sm": `${4 * radius}px`,
    "--vesta-radius-md": `${6 * radius}px`,
    "--vesta-radius-lg": `${8 * radius}px`,
    "--vesta-radius-xl": `${12 * radius}px`,
    "--vesta-radius-control": `${6 * radius}px`,
    "--vesta-radius-container": `${8 * radius}px`,
    "--vesta-radius-full": radius === 0 ? "0px" : "9999px",
  };
}

export const cornerRadius = { square: 0, soft: 1, round: 1.5 } as const;

/**
 * A built-in's shape: frame gutter, sheet edge, corners and bevel. "auto" leaves the preset's look
 * alone (the frame is resolved in resolveThemeTokens). Bevels are written
 * with role tokens so they follow the colour mode.
 *
 * The sheet edge is only written when it is on: built-ins are edge-free by default (board.css)
 * and a CSS theme's own 1px default must survive its base values.
 */
function fineTuneTokens(theme: ThemeValues, def: ThemeDefinition): Record<string, string> {
  const edgeWidth = clamp(finiteOr(theme.boardEdgeWidth, 0), 0, 3);
  const tokens: Record<string, string> = {
    "--vesta-frame-inset": `${clamp(finiteOr(theme.frameInset, 16), 0, 32)}px`,
    ...(edgeWidth > 0 ? { "--vesta-board-edge-width": `${edgeWidth}px` } : {}),
    ...radiusTokens(theme.corners in cornerRadius ? cornerRadius[theme.corners as keyof typeof cornerRadius] : def.radius),
  };
  const line = "var(--vesta-color-border)";
  const strong = "var(--vesta-color-border-strong)";
  const raised = "var(--vesta-color-raised, var(--vesta-color-surface-raised))";
  const stroke = `inset 0 0 0 1px ${line}`;
  const tone = (color: string, amount: number) => `color-mix(in oklab, ${raised}, ${color} ${amount}%)`;
  // The same four materials as v2 themes (theme-roles.ts bevelEdges): raised, sunken, surface, selected.
  const classicSunken = `inset 1px 1px ${tone("black", 24)}, inset -1px -1px ${tone("white", 70)}, inset 2px 2px ${tone("black", 40)}, inset -2px -2px ${tone("white", 25)}`;
  const edges: Record<string, [string, string, string, string]> = {
    // A shadow that draws nothing, not "none", so parts can list it with their own shadows.
    none: ["0 0 transparent", "0 0 transparent", "0 0 transparent", "0 0 transparent"],
    flat: [stroke, stroke, stroke, "0 0 transparent"],
    soft: [
      "inset 0 1px oklch(1 0 0 / 0.16), 0 1px 2px oklch(0 0 0 / 0.32), 0 4px 10px -2px oklch(0 0 0 / 0.4)",
      "inset 0 2px 5px oklch(0 0 0 / 0.65), inset 0 -1px oklch(1 0 0 / 0.2)",
      "inset 0 1px oklch(1 0 0 / 0.12), 0 2px 4px oklch(0 0 0 / 0.25), 0 14px 30px -10px oklch(0 0 0 / 0.5)",
      "inset 0 2px 4px oklch(0 0 0 / 0.32)",
    ],
    classic: [
      `inset 1px 1px ${tone("white", 70)}, inset -1px -1px ${tone("black", 40)}, inset 2px 2px ${tone("white", 25)}, inset -2px -2px ${tone("black", 24)}`,
      classicSunken,
      `inset 1px 1px ${tone("white", 70)}, inset -1px -1px ${tone("black", 40)}`,
      classicSunken,
    ],
    pixel: [
      `inset 0 -3px oklch(0 0 0 / 0.33), inset 0 2px oklch(1 0 0 / 0.2), 0 0 0 2px ${strong}`,
      `inset 0 3px oklch(0 0 0 / 0.4), inset 0 -2px oklch(1 0 0 / 0.2), 0 0 0 2px ${strong}`,
      `0 0 0 2px ${strong}, 0 4px 0 2px oklch(0 0 0 / 0.27)`,
      "inset 0 3px oklch(0 0 0 / 0.33)",
    ],
  };
  // Default keeps the theme's own bevel; Vesta has none, so it writes no edges at all.
  const edge = edges[theme.bevel === "auto" ? def.bevel ?? "auto" : theme.bevel];
  if (edge) {
    tokens["--vesta-edge-raised"] = tokens["--vesta-control-edge-raised"] = edge[0];
    tokens["--vesta-edge-sunken"] = tokens["--vesta-control-edge-sunken"] = edge[1];
    tokens["--vesta-edge-surface"] = edge[2];
    tokens["--vesta-edge-selected"] = edge[3];
  }
  return tokens;
}
