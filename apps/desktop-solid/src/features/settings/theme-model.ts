import { bandFade, type Scheme, type ThemeModes } from './theme-roles';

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
  /** Fine tune. "auto" keeps the preset's own corners, bevel and rail. */
  corners: "auto",
  bevel: "auto",
  rail: "auto",
  frameInset: 16,
  boardEdgeWidth: 0,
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
      : string;
};

/** Declarative theme: capabilities decide which controls exist and how tokens resolve. */
export interface ThemeDefinition {
  id: string;
  name: string;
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
   * The theme's own sidebar and titlebar style, which the Default choice in Fine tune keeps.
   *   solid        (unset) one solid L frame round the page with a quiet hairline (Vesta)
   *   transparent  the old launcher's look: the titlebar and rail draw nothing of their own, the
   *                titlebar carries a band of the background, and the library and server card
   *                fields keep only a share of the panel tint, so the background shows behind them
   *   content      the sidebar is painted like the page, under a solid titlebar
   */
  rail?: "transparent" | "content";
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
  /**
   * The theme's own controls, shown in the Fine tune drawer only while this theme (or a copy
   * of it) is applied. Vesta declares its glow here; other themes keep a fixed background.
   */
  extras?: readonly ThemeExtra[];
}

/** A theme setting the theme itself offers to tune. Keys are built-in theme settings. */
export interface ThemeExtra {
  id: string;
  /** Localisation id of the control's label. */
  label: string;
  /** An on/off switch for the whole extra. */
  toggle?: ThemeSettingKey<boolean>;
  /** A slider; it is disabled while the toggle is off. */
  slider?: {
    key: ThemeSettingKey<number>;
    label: string;
    min: number;
    max: number;
    step: number;
    unit: "°" | "%" | "px";
  };
}

type ThemeSettingKey<T> = {
  [K in keyof typeof themeFields]: (typeof defaultTheme)[(typeof themeFields)[K]] extends T ? K : never;
}[keyof typeof themeFields];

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
    extras: [{
      id: "glow",
      label: "prefs.appearance.gradient",
      toggle: "theme_gradient_enabled",
      slider: { key: "theme_gradient_angle", label: "prefs.appearance.rotation", min: 0, max: 360, step: 1, unit: "°" },
    }],
  },
  {
    // A tidy workbench: one flat sheet from edge to edge, every part drawn in a fine hairline.
    // The sidebar is painted like the page under a solid titlebar, with no frame round the page.
    id: "slate",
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
    rail: "content",
    bevel: "flat",
    frameInset: 0,
    boardEdge: 1,
  },
  {
    // Ink on paper: no colour, square corners and bold ruled lines round a light page.
    id: "mono",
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
    bevel: "none",
    frameInset: 12,
    boardEdge: 2,
    borderWidth: 2,
    defaultMode: "light",
  },
  {
    // Northern lights behind clear glass: a vivid sky fills a wide see-through frame and runs
    // across the titlebar, with a light, airy page floating in it.
    id: "aurora",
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
    rail: "transparent",
    frameInset: 28,
    translucency: 75,
    grain: 10,
  },
  {
    // Soft and pillowy: milky frosted panels with moulded edges in a wide misty frame, on
    // mid-tone surfaces rather than near black.
    id: "haze",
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
  },
  {
    // Candy-bright and chunky: thick outlines, hard drop shadows and round corners on a
    // tinted light page.
    id: "sorbet",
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
  },
  {
    id: "legacy",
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
    rail: "transparent",
    panelOpacity: 80,
  },
  {
    // A game launcher's workroom: flat charcoal sheets packed close, bold titles, raised
    // buttons and a grass-green play action. No frame: the page runs to the window edge beside
    // a see-through sidebar, and a green band along the titlebar fades in at the account tile.
    id: "turf",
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
    rail: "transparent",
    bevel: "classic",
    frameInset: 0,
    stylePack: "turf",
    // Flat sheets and raised stone edges are the look; the other tweaks stay personal.
    locks: ["finish", "bevel"],
  },
];

/**
 * Personal tweaks: the Fine tune choices people make for a theme without making a copy of it. A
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

export type Weight = "light" | "regular" | "heavy";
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
  /** Library card-field board alpha over the frame while an effect is revealed. */
  library: number;
  /** `library` as a share of `panel`, for a color-mix over the panel token. */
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
  // The library card field lets the effect through (about 67% coverage at glass/60);
  // every other board keeps its panel tint (about 94%).
  const library = flat ? 100 : Math.max(0, panel - 57);
  return { canvas, canvasLight, chrome, panel, overlay, library, libraryScale: (library / panel) * 100 };
}

/** Effective coverage (0..100) of translucent layers stacked over the native backdrop. */
export function effectiveCoverage(...alphas: number[]): number {
  return (1 - alphas.reduce((rest, alpha) => rest * (1 - clamp(alpha, 0, 100) / 100), 1)) * 100;
}

/** Pure application token resolver. No UI library, DOM, native API or persistence dependency. */
export function resolveThemeTokens(values: ThemeValues): Record<string, string> {
  const def = themeDefinition(values.id);
  const theme = lockedValues(values, def);
  const hue = effectiveHue(def, theme.hue);
  const material = theme.material;
  const flat = material === "flat";
  const frosted = material === "frosted";
  const { panel, overlay, libraryScale } = materialOpacities(theme);
  // The frame (titlebar, sidebar, the gutter round the page) is not a surface, so the finish
  // never changes it: its tint follows the theme's own finish. Under a window effect a flat
  // theme's frame tints like glass, so the effect shows for every theme.
  const { chrome } = materialOpacities({ material: def.material, translucency: theme.translucency });
  const { canvas, canvasLight, libraryScale: fieldShare } = materialOpacities({ material: def.material === "flat" ? "glass" : def.material, translucency: theme.translucency });
  const rail = themeRail(theme, def);
  const backgroundShown = def.background !== "none" && theme.gradient;

  // Colours of the three background accents.
  const harmony = theme.gradientHarmony;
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
  // Strength scales with --vesta-bg-strength (stronger in light mode); see theme-runtime.css.
  // Capped at 100%: exact colours (strength 100) stay valid when light mode raises the strength.
  const mix = (color: string, strength: number) =>
    `color-mix(in oklab, ${color} min(100%, calc(${strength}% * var(--vesta-bg-strength, 1))), transparent)`;
  const strengths: [number, number, number] =
    def.backgroundStrengths ?? (def.gradientColors ? [100, 100, 100] : def.background === "gradient" ? [20, 18, 20] : [13, 13, 12]);
  const spot = (x: number, y: number) => {
    const angle = ((theme.gradientAngle - 135) * Math.PI) / 180;
    return `${50 + (x - 50) * Math.cos(angle) - (y - 50) * Math.sin(angle)}% ${50 + (x - 50) * Math.sin(angle) + (y - 50) * Math.cos(angle)}%`;
  };
  const radians = (theme.gradientAngle * Math.PI) / 180;
  // Where each colour sits along a linear gradient; evenly spread unless the preset says.
  const at = (index: number) => (def.gradientStops ? ` ${def.gradientStops[index]}%` : "");
  let background = "none";
  if (def.background !== "none" && theme.gradient) {
    background =
      theme.gradientType === "radial"
        ? def.background === "spots"
          ? `radial-gradient(55% 50% at ${spot(0, 0)}, ${mix(colors[0], strengths[0])}, transparent 72%), radial-gradient(50% 55% at ${spot(100, 100)}, ${mix(colors[1], strengths[1])}, transparent 72%), radial-gradient(30% 30% at ${spot(62, 108)}, ${mix(colors[2], strengths[2])}, transparent 75%)`
          : `radial-gradient(ellipse at ${50 + 40 * Math.cos(radians)}% ${50 + 40 * Math.sin(radians)}%, ${mix(colors[0], strengths[0])}, ${mix(colors[1], strengths[1] * 0.6)} 55%, ${mix(colors[2], strengths[2] * 0.4)} 100%)`
        : `linear-gradient(${theme.gradientAngle}deg, ${mix(colors[0], strengths[0])}${at(0)}, ${mix(colors[1], strengths[1])}${at(1)}, ${mix(colors[2], strengths[2])}${at(2)})`;
  }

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
    "--vesta-theme-library-board-scale": pct(libraryScale),
    "--vesta-theme-chrome-opacity": pct(materialOpacities(theme).chrome),
    // The sidebar style decides where the background shows. Unless the sidebar is solid, the
    // library and server card fields keep only a share of the page tint, so the background shows
    // behind the cards (board.css). Whatever the finish, and only when there is a background.
    "--vesta-theme-field-scale": pct(rail !== "solid" && backgroundShown ? fieldShare : 100),
    // A frosted theme's frame carries its own frost, and keeps a light one over a window effect
    // (shell.css, rail.css). The finish tweak never reaches the frame.
    ...(def.material === "frosted" ? {
      "--vesta-frame-veil": "light-dark(color-mix(in oklab, white 34%, transparent), color-mix(in oklab, white 5%, transparent))",
      "--vesta-frame-effect-fill": "color-mix(in oklab, var(--vesta-color-chrome) 50%, transparent)",
    } : {}),
    // A solid frame's tint, from the theme's own finish (see above).
    ...(rail === "solid" ? { "--vesta-theme-frame-fill": `color-mix(in oklab, var(--vesta-color-chrome-solid) ${pct(chrome)}, transparent)` } : {}),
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
    "--vesta-theme-background": background,
    "--vesta-theme-shadow-sm": shadows[0]!,
    "--vesta-theme-shadow-md": shadows[1]!,
    "--vesta-theme-shadow-lg": shadows[2]!,
    ...fineTuneTokens(theme, def),
    ...(rail === "transparent"
      ? titlebarBand(def, backgroundShown ? colors : undefined)
      : rail === "content" ? { "--vesta-color-rail-edge": frameEdge } : { "--vesta-frame-edge": frameEdge }),
  };
}

/**
 * The sidebar style in effect: chosen in Fine tune, or the theme's own (Default). "titlebar" was
 * a separate choice for one build and now reads as see-through. The finish never changes it:
 * finish is how surfaces are made, the sidebar style is layout.
 */
export function themeRail(theme: Pick<ThemeValues, "rail">, def: ThemeDefinition): "solid" | "transparent" | "content" {
  if (theme.rail === "transparent" || theme.rail === "titlebar") return "transparent";
  if (theme.rail === "solid" || theme.rail === "content") return theme.rail;
  return def.rail ?? "solid";
}

/** Whether the sidebar (and so the titlebar) is see-through. */
export function seeThroughRail(theme: Pick<ThemeValues, "rail">, def: ThemeDefinition): boolean {
  return themeRail(theme, def) === "transparent";
}

/**
 * The quiet hairline where the frame meets the page: round a solid frame (board.css), or down the
 * inner edge of a sidebar painted like the pages (rail.css). A see-through frame has none.
 */
const frameEdge = "color-mix(in oklab, var(--vesta-color-text) 11%, transparent)";

/**
 * The titlebar of a see-through sidebar: with nothing solid around the content, a band of the
 * background's colours separates the titlebar, as in the first launcher. Like the sidebar beside
 * it, it has no hairline. Windows and Linux ease it in from the sidebar; macOS keeps it solid across the row (shell.css
 * picks the variant). A flat background gives one tint of the accent.
 */
function titlebarBand(def: ThemeDefinition, colors: [string, string, string] | undefined): Record<string, string> {
  const exact = !!(colors && def.gradientColors);
  const start = colors?.[0] ?? "var(--vesta-accent-9)";
  const end = colors?.[1] ?? "var(--vesta-accent-9)";
  const tint = (color: string, strength: number) =>
    `color-mix(in oklab, var(--vesta-color-canvas), ${color} min(100%, calc(${strength}% * var(--vesta-bg-strength, 1))))`;
  // Exact wash colours (Legacy) are the background itself, so the band lifts them a little toward
  // the text colour to read as its own bar.
  const lift = (color: string) => `color-mix(in oklab, ${color}, var(--vesta-color-text) 12%)`;
  const [from, to] = exact ? [lift(start), lift(end)] : colors ? [tint(start, 42), tint(end, 28)] : [tint(start, 30), tint(end, 30)];
  // It starts clear where it meets the sidebar and eases in by the back button (bandFade), and its
  // lower corner there rounds off like the solid frame's junction (shell.css).
  return {
    "--vesta-theme-titlebar-band": bandFade(from, to),
    "--vesta-theme-titlebar-band-solid": `linear-gradient(90deg, ${from}, ${to})`,
    "--vesta-theme-titlebar-band-corner": "1",
  };
}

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
 * Built-in fine tune: frame gutter, sheet edge, corners, bevel and rail (a see-through rail also
 * gets the titlebar band, see titlebarBand). "auto" leaves the preset's look alone. Bevels are written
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
  // The sidebar style is the frame's only switch (the solid frame's tint is set in
  // resolveThemeTokens). Like pages keeps the theme's own frame colour on the titlebar, so the
  // page stays lighter or darker than the frame as it was: a see-through theme's frame is its
  // background colour (Turf's frame is darker than its pages), a solid one's is its chrome.
  const rail = themeRail(theme, def);
  if (rail === "transparent") tokens["--vesta-theme-frame-fill"] = "transparent";
  if (rail === "content") {
    tokens["--vesta-theme-frame-fill"] = def.rail === "transparent" ? "var(--vesta-color-canvas)" : "var(--vesta-color-chrome-solid)";
    tokens["--vesta-color-rail"] = "var(--vesta-color-panel)";
    // Over a window effect the sidebar keeps its page tint (shell.css).
    tokens["--vesta-frame-effect-rail"] = "var(--vesta-color-panel)";
    tokens["--vesta-rail-fillet"] = "none";
    tokens["--vesta-board-gutter-corners"] = '""';
  }
  return tokens;
}
