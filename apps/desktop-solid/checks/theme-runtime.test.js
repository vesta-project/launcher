import { expect, test } from "bun:test";
import {
  themePresets,
  defaultTheme,
  presetUpdates,
  resolveThemeTokens,
  themeRail,
} from "../src/features/settings/theme-model";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SettingsWriteQueue } from "../src/features/settings/write-queue";

test("built-ins declare capabilities; only Vesta opts into glow spots", () => {
  const byId = Object.fromEntries(
    themePresets.map((preset) => [preset.id, resolveThemeTokens(preset.values)]),
  );
  expect(themePresets.map((preset) => preset.id)).toEqual(["vesta", "slate", "mono", "aurora", "haze", "sorbet", "legacy", "turf"]);
  const definitions = Object.fromEntries(themePresets.map((p) => [p.id, p.definition]));
  expect(definitions.mono.hue).toBeNull();
  expect(definitions.mono.hueAdjustable).toBe(false);
  expect(definitions.aurora.hueAdjustable).toBe(false);
  expect(definitions.aurora.fixedHues).toEqual([165, 285, 330]);
  expect(definitions.slate.background).toBe("none");
  expect(byId.vesta["--vesta-theme-background"]).toContain("radial-gradient");
  expect(byId.slate["--vesta-theme-background"]).toBe("none");
  expect(byId.mono["--vesta-theme-background"]).toBe("none");
  expect(byId.aurora["--vesta-theme-background"]).toContain("linear-gradient");
  expect(byId.legacy["--vesta-theme-background"]).toContain("linear-gradient(135deg");
  // The old launcher's exact wash: deep teal through slate to magenta-purple, and a see-through frame.
  expect(byId.legacy["--vesta-theme-background"]).toContain("#4f2159");
  expect(byId.legacy["--vesta-theme-frame-fill"]).toBe("transparent");
  // Vesta's default keeps its own chrome: the titlebar and sidebar are one solid frame over its
  // glow spots (the chrome at its glass tint, 72% at the usual translucency), with no titlebar
  // band and no sheet edge.
  expect(byId.vesta["--vesta-theme-frame-fill"]).toBe("color-mix(in oklab, var(--vesta-color-chrome-solid) 72%, transparent)");
  expect(byId.vesta["--vesta-theme-titlebar-band"]).toBeUndefined();
  expect(byId.vesta["--vesta-board-edge-width"]).toBeUndefined();
  expect(byId.vesta["--vesta-theme-background"].startsWith("radial-gradient(")).toBe(true);
  // Solid is the same frame as Default, and the finish never changes it.
  const solidVesta = resolveThemeTokens({ ...themePresets[0].values, rail: "solid" });
  expect(solidVesta["--vesta-theme-frame-fill"]).toBe(byId.vesta["--vesta-theme-frame-fill"]);
  expect(solidVesta["--vesta-theme-titlebar-band"]).toBeUndefined();
  for (const material of ["frosted", "flat"]) {
    const finished = resolveThemeTokens({ ...themePresets[0].values, material });
    expect(finished["--vesta-theme-frame-fill"]).toBe(byId.vesta["--vesta-theme-frame-fill"]);
    expect(finished["--vesta-frame-veil"]).toBeUndefined();
    expect(finished["--vesta-theme-field-scale"]).toBe(byId.vesta["--vesta-theme-field-scale"]);
    expect(finished["--vesta-theme-canvas-opacity"]).toBe(byId.vesta["--vesta-theme-canvas-opacity"]);
  }
  // Haze is frosted by nature, so its frame keeps its own frost whatever finish is picked.
  expect(byId.haze["--vesta-frame-veil"]).toContain("light-dark(");
  expect(resolveThemeTokens({ ...themePresets[4].values, material: "glass" })["--vesta-frame-veil"]).toBe(byId.haze["--vesta-frame-veil"]);
  // The titlebar follows the sidebar: a see-through sidebar gets the band, starting clear at the
  // sidebar and eased in by the back button on Windows and Linux, solid on macOS. The page
  // background is unchanged.
  const band = resolveThemeTokens({ ...themePresets[0].values, rail: "transparent" });
  expect(band["--vesta-theme-titlebar-band"]).toStartWith("linear-gradient(90deg, color-mix(in oklab, color-mix(in oklab, var(--vesta-color-canvas)");
  expect(band["--vesta-theme-titlebar-band"]).toContain(" 0%, transparent) calc(var(--vesta-titlebar-band-fade, 48px) * 0)");
  expect(band["--vesta-theme-titlebar-band-corner"]).toBe("1");
  // Neither the band nor the see-through sidebar has a hairline; a solid frame has one round its
  // inner edge, and a sidebar painted like the pages one down its inner edge.
  expect(band["--vesta-titlebar-edge"]).toBeUndefined();
  const likePages = resolveThemeTokens({ ...themePresets[0].values, rail: "content" });
  expect(likePages["--vesta-color-rail-edge"]).toContain("var(--vesta-color-text)");
  expect(likePages["--vesta-theme-frame-fill"]).toBe("var(--vesta-color-chrome-solid)");
  // Where the background shows is the sidebar style's job: behind the library unless solid.
  expect(byId.vesta["--vesta-theme-field-scale"]).toBe("100%");
  expect(likePages["--vesta-theme-field-scale"]).toBe("34.5%");
  expect(band["--vesta-theme-field-scale"]).toBe("34.5%");
  expect(resolveThemeTokens({ ...themePresets[0].values, rail: "content", gradient: false })["--vesta-theme-field-scale"]).toBe("100%");
  // Like pages keeps a theme's own frame against its pages: Turf's see-through frame is its darker
  // background colour, so its titlebar stays that colour instead of flipping to the lighter chrome.
  const turfLike = resolveThemeTokens({ ...themePresets[7].values, rail: "content" });
  expect(turfLike["--vesta-theme-frame-fill"]).toBe("var(--vesta-color-canvas)");
  expect(turfLike["--vesta-theme-field-scale"]).toBe("100%");
  expect(band["--vesta-frame-edge"]).toBeUndefined();
  expect(byId.vesta["--vesta-frame-edge"]).toContain("var(--vesta-color-text)");
  expect(resolveThemeTokens({ ...themePresets[0].values, rail: "content" })["--vesta-frame-edge"]).toBeUndefined();
  expect(band["--vesta-theme-titlebar-band-solid"]).not.toContain("transparent");
  expect(band["--vesta-theme-frame-fill"]).toBe("transparent");
  expect(band["--vesta-theme-background"]).toBe(byId.vesta["--vesta-theme-background"]);
  // The one-build "titlebar" choice reads as see-through.
  expect(resolveThemeTokens({ ...themePresets[0].values, rail: "titlebar" })).toEqual(band);
  // Legacy is see-through by default, so its band carries the exact wash colours. The finish only
  // treats surfaces: flat Legacy keeps the see-through sidebar and its band.
  expect(byId.legacy["--vesta-theme-titlebar-band"]).toContain("#1f5e5b");
  const flatLegacy = resolveThemeTokens({ ...themePresets[6].values, material: "flat" });
  expect(flatLegacy["--vesta-theme-titlebar-band"]).toBe(byId.legacy["--vesta-theme-titlebar-band"]);
  expect(flatLegacy["--vesta-theme-frame-fill"]).toBe("transparent");
  expect(resolveThemeTokens({ ...themePresets[6].values, rail: "solid" })["--vesta-theme-titlebar-band"]).toBeUndefined();
  // A flat background (none, or the glow off) gives one tint of the accent.
  const flatBand = resolveThemeTokens({ ...themePresets[1].values, rail: "transparent" })["--vesta-theme-titlebar-band"];
  expect(flatBand.match(/var\(--vesta-accent-9\) min\(100%, calc\(30%/g)).toHaveLength(6);
  expect(resolveThemeTokens({ ...themePresets[0].values, gradient: false, rail: "transparent" })["--vesta-theme-titlebar-band"]).toContain("var(--vesta-accent-9)");
  expect(byId.legacy["--vesta-theme-accent-hue"]).toBe("187");
  expect(presetUpdates(definitions.legacy)).toMatchObject({
    theme_id: "legacy",
    theme_style: "glass",
    theme_gradient_angle: 135,
  });
  expect(byId.slate["--vesta-radius-factor"]).not.toBe(byId.vesta["--vesta-radius-factor"]);
  expect(byId.slate["--vesta-space-unit"]).not.toBe(byId.vesta["--vesta-space-unit"]);
  expect(byId.slate["--vesta-neutral-hue"]).toBe("255");
  expect(byId.mono["--vesta-theme-accent-chroma-dark"]).toBe("0");
  expect(byId.aurora["--vesta-theme-accent-hue"]).toBe("285");
  // Fixed-hue themes ignore the stored hue setting.
  expect(
    resolveThemeTokens({ ...themePresets[3].values, hue: 10 })["--vesta-theme-accent-hue"],
  ).toBe("285");
  // Unknown ids fall back to Vesta.
  expect(resolveThemeTokens({ ...defaultTheme, id: "gone" })).toEqual(
    resolveThemeTokens(defaultTheme),
  );
});

test("built-in fine tune: frame, page edge, corners, bevel and rail resolve to tokens", () => {
  const base = themePresets.find((preset) => preset.id === "vesta").values;
  const auto = resolveThemeTokens(base);
  expect(auto["--vesta-frame-inset"]).toBe("16px");
  // Vesta is edge-free unless the fine tune turns the edge on (board.css owns the 0px).
  expect(auto["--vesta-board-edge-width"]).toBeUndefined();
  expect(auto["--vesta-radius-factor"]).toBe("1");
  expect(auto["--vesta-edge-raised"]).toBeUndefined();
  const tuned = resolveThemeTokens({ ...base, frameInset: 0, boardEdgeWidth: 3, corners: "round", bevel: "classic", rail: "content" });
  expect(tuned["--vesta-frame-inset"]).toBe("0px");
  expect(tuned["--vesta-board-edge-width"]).toBe("3px");
  expect(tuned["--vesta-radius-factor"]).toBe("1.5");
  expect(tuned["--vesta-radius-container"]).toBe("12px");
  expect(tuned["--vesta-edge-raised"]).toContain("inset 1px 1px");
  expect(tuned["--vesta-edge-sunken"]).not.toBe(tuned["--vesta-edge-raised"]);
  expect(tuned["--vesta-color-rail"]).toBe("var(--vesta-color-panel)");
  // Out-of-range or missing values from older files clamp to the supported range.
  expect(resolveThemeTokens({ ...base, frameInset: 99 })["--vesta-frame-inset"]).toBe("32px");
  expect(resolveThemeTokens({ ...base, frameInset: undefined })["--vesta-frame-inset"]).toBe("16px");
  expect(resolveThemeTokens({ ...base, corners: "square" })["--vesta-radius-full"]).toBe("0px");
});

test("each built-in has its own character, not a recolour of Vesta", () => {
  const byId = Object.fromEntries(themePresets.map((preset) => [preset.id, resolveThemeTokens(preset.values)]));
  const look = (id) => {
    const preset = themePresets.find((item) => item.id === id);
    const tokens = byId[id];
    return JSON.stringify({
      rail: themeRail(preset.values, preset.definition),
      bevel: tokens["--vesta-edge-raised"] ?? "none",
      finish: preset.values.material,
      frame: tokens["--vesta-frame-inset"],
      edge: tokens["--vesta-board-edge-width"] ?? "0px",
      corners: tokens["--vesta-radius-factor"],
      lines: tokens["--vesta-border-width"],
      weight: preset.values.weight,
      background: preset.definition.background,
      mode: preset.defaultMode,
    });
  };
  const looks = themePresets.map((preset) => look(preset.id));
  expect(new Set(looks).size).toBe(looks.length);
  // Every pair differs in at least three structural traits, so none is a recolour of another.
  const traits = (id) => Object.entries(JSON.parse(look(id)));
  for (const a of themePresets) for (const b of themePresets) {
    if (a.id >= b.id) continue;
    const other = Object.fromEntries(traits(b.id));
    expect([a.id, b.id, traits(a.id).filter(([key, value]) => other[key] !== value).length >= 3]).toEqual([a.id, b.id, true]);
  }
  // Default keeps the theme's own sidebar and bevel; an explicit choice still wins.
  const slate = themePresets.find((preset) => preset.id === "slate");
  expect(byId.slate["--vesta-color-rail"]).toBe("var(--vesta-color-panel)");
  expect(byId.slate["--vesta-edge-raised"]).toContain("inset 0 0 0 1px");
  expect(resolveThemeTokens({ ...slate.values, rail: "solid", bevel: "soft" })["--vesta-color-rail"]).toBeUndefined();
  expect(byId.aurora["--vesta-theme-titlebar-band"]).toContain("linear-gradient(90deg");
  expect(byId.haze["--vesta-theme-background"]).toContain("linear-gradient(180deg");
  // No built-in but Vesta has the glow spots.
  for (const preset of themePresets.slice(1)) expect(byId[preset.id]["--vesta-theme-background"]).not.toContain("radial-gradient(55% 50%");
  // A bevel of none still leaves every part's shadow list valid.
  expect(byId.mono["--vesta-edge-surface"]).toBe("0 0 transparent");
});

test("Turf: flat charcoal, no frame, raised buttons and a green band in a see-through titlebar", () => {
  const turf = themePresets.find((preset) => preset.id === "turf");
  const tokens = resolveThemeTokens(turf.values);
  expect(turf.definition.hueAdjustable).toBe(false);
  expect(resolveThemeTokens({ ...turf.values, hue: 10 })["--vesta-theme-accent-hue"]).toBe("142");
  expect(turf.values).toMatchObject({ material: "flat", weight: "heavy", frameInset: 0, gradient: false });
  expect(tokens["--vesta-theme-background"]).toBe("none");
  expect(tokens["--vesta-frame-inset"]).toBe("0px");
  expect(themeRail(turf.values, turf.definition)).toBe("transparent");
  // The band is one tint of the green accent, clear at the sidebar and eased in over the grass
  // row's stretch (turf.css sets the fade to 96px); solid on macOS.
  expect(tokens["--vesta-theme-titlebar-band"]).toContain("var(--vesta-titlebar-band-fade, 48px)");
  expect(readFileSync(resolve(import.meta.dir, "../src/styles/packs/turf.css"), "utf8")).toContain("--vesta-titlebar-band-fade: 96px;");
  expect(tokens["--vesta-theme-titlebar-band"]).toContain("var(--vesta-accent-9)");
  expect(tokens["--vesta-theme-titlebar-band-solid"]).not.toContain("transparent)");
  // Raised two-line buttons, not Sorbet's pixel edge.
  expect(tokens["--vesta-edge-raised"]).toContain("inset -2px -2px");
  expect(tokens["--vesta-edge-raised"]).not.toBe(resolveThemeTokens(themePresets.find((preset) => preset.id === "sorbet").values)["--vesta-edge-raised"]);
});

test("only Turf ships a style pack, and every pack rule is keyed on it or on a Turf preview", () => {
  expect(themePresets.filter((preset) => preset.definition.stylePack).map((preset) => [preset.id, preset.definition.stylePack])).toEqual([["turf", "turf"]]);
  const css = readFileSync(resolve(import.meta.dir, "../src/styles/packs/turf.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  expect(css).toContain("@layer theme.pack {");
  // Each rule's selectors (text before a block that holds declarations) start at the pack attribute.
  // Commas inside :is() and :not() belong to one selector.
  const topLevel = (list) => {
    const parts = [""];
    let depth = 0;
    for (const char of list) {
      depth += char === "(" ? 1 : char === ")" ? -1 : 0;
      if (char === "," && depth === 0) parts.push("");
      else parts[parts.length - 1] += char;
    }
    return parts.map((part) => part.trim());
  };
  const selectors = [...css.matchAll(/([^{};]+)\{[^{}]*;[^{}]*\}/g)].flatMap((match) => topLevel(match[1]));
  expect(selectors.length).toBeGreaterThan(20);
  // The Appearance previews (stage and shelf tile) carry their own key, so a Turf tile shows Turf
  // whatever theme is applied; nothing else is reached.
  const preview = ":is([data-style-pack='turf'], [data-vesta-style-pack='turf'] [data-vesta='appearance-stage-scene']:not([data-style-pack]))";
  const keyed = (selector) => /^(html)?\[data-vesta-style-pack='turf'\]/.test(selector)
    || selector === "[data-style-pack='turf']" || selector.startsWith(preview + " [data-part=");
  for (const selector of selectors) expect([selector, keyed(selector)]).toEqual([selector, true]);
  expect(selectors.filter((selector) => selector.startsWith(preview)).length).toBeGreaterThan(6);
});

test("the native lock table matches the built-in definitions", () => {
  const source = readFileSync(resolve(import.meta.dir, "../../../vesta-launcher/src-tauri/src/commands/rewrite_theme.rs"), "utf8");
  const table = source.match(/const LOCKS: &\[\(&str, &\[Lock\]\)\] = &\[([^;]*)\];/)?.[1] ?? "";
  const native = [...table.matchAll(/\("(\w+)", &\[([^\]]*)\]\)/g)].map(([, id, locks]) =>
    [id, locks.match(/Lock::(\w+)/g).map((lock) => lock.slice(6, 7).toLowerCase() + lock.slice(7))]);
  expect(native).toEqual(themePresets.filter((preset) => preset.definition.locks?.length).map((preset) => [preset.id, [...preset.definition.locks]]));
});

test("the native presets match the built-in definitions", () => {
  const source = readFileSync(resolve(import.meta.dir, "../../../vesta-launcher/src-tauri/src/commands/rewrite_theme.rs"), "utf8");
  const rows = [...source.matchAll(/\("(\w+)", ([\d.]+), "(\w+)", "(\w+)", ([\d.]+), "(\w+)", ([\d.]+), ([\d.]+), ([\d.]+), ([\d.]+), ([\d.]+)\)/g)];
  expect(rows.map((row) => row[1])).toEqual(themePresets.map((preset) => preset.id));
  for (const [, id, hue, material, background, angle, weight, inset, edge, border, grain, translucency] of rows) {
    const values = themePresets.find((preset) => preset.id === id).values;
    expect({ id, hue: Number(hue), material, gradient: background !== "none", gradientType: background === "linear" ? "linear" : "radial", gradientAngle: Number(angle), weight, frameInset: Number(inset), boardEdgeWidth: Number(edge), borderWidth: Number(border), grain: Number(grain), translucency: Number(translucency) })
      .toEqual({ id, hue: values.hue, material: values.material, gradient: values.gradient, gradientType: values.gradientType, gradientAngle: values.gradientAngle, weight: values.weight, frameInset: values.frameInset, boardEdgeWidth: values.boardEdgeWidth, borderWidth: values.borderWidth, grain: values.grain, translucency: values.translucency });
    expect([values.corners, values.bevel, values.rail]).toEqual(["auto", "auto", "auto"]);
  }
});

test("theme extras: only Vesta declares its glow, over real theme settings", () => {
  const withExtras = themePresets.filter((preset) => preset.definition.extras?.length);
  expect(withExtras.map((preset) => preset.id)).toEqual(["vesta"]);
  const [glow] = withExtras[0].definition.extras;
  expect(glow).toMatchObject({ id: "glow", toggle: "theme_gradient_enabled", slider: { key: "theme_gradient_angle", min: 0, max: 360 } });
  for (const key of [glow.toggle, glow.slider.key]) expect(Object.keys(presetUpdates(withExtras[0].definition))).toContain(key);
});

test("materials resolve to structurally different tokens", () => {
  const glass = resolveThemeTokens({ ...defaultTheme, material: "glass" });
  const frosted = resolveThemeTokens({ ...defaultTheme, material: "frosted" });
  expect(glass["--vesta-theme-overlay-blur"]).toBe("blur(12px) saturate(1.4)");
  expect(frosted["--vesta-theme-overlay-blur"]).toBe("blur(28px) saturate(1.1)");
  expect(Number(glass["--vesta-theme-grain-opacity"])).toBeGreaterThan(0);
  expect(Number(frosted["--vesta-theme-grain-opacity"])).toBeGreaterThan(0);
  expect(
    Number(resolveThemeTokens({ ...defaultTheme, material: "frosted", grain: 100 })["--vesta-theme-grain-opacity"]),
  ).toBeCloseTo(0.08);
});

test("every material and background control resolves to a real token change", () => {
  const base = resolveThemeTokens(defaultTheme);
  expect(resolveThemeTokens({ ...defaultTheme, gradient: false })["--vesta-theme-background"]).toBe(
    "none",
  );
  for (const patch of [
    { gradientType: "linear" },
    { gradientAngle: 270 },
    { gradientHarmony: "triadic" },
  ])
    expect(resolveThemeTokens({ ...defaultTheme, ...patch })["--vesta-theme-background"]).not.toBe(
      base["--vesta-theme-background"],
    );
  expect(
    resolveThemeTokens({ ...defaultTheme, translucency: 90 })["--vesta-theme-overlay-opacity"],
  ).not.toBe(base["--vesta-theme-overlay-opacity"]);
  expect(resolveThemeTokens({ ...defaultTheme, borderWidth: 2.5 })["--vesta-border-width"]).toBe(
    "2.5px",
  );
  const flat = resolveThemeTokens({ ...defaultTheme, material: "flat" });
  // The canvas is the frame's tint over a window effect: the finish never changes it, so a flat
  // finish still lets the effect through.
  expect(flat["--vesta-theme-canvas-opacity"]).toBe(base["--vesta-theme-canvas-opacity"]);
  expect(resolveThemeTokens(themePresets.find((p) => p.id === "mono").values)["--vesta-theme-canvas-opacity"]).toBe(base["--vesta-theme-canvas-opacity"]);
  for (const layer of ["chrome", "panel", "overlay"])
    expect(flat[`--vesta-theme-${layer}-opacity`]).toBe("100%");
  expect(flat["--vesta-theme-grain-opacity"]).toBe("0");
  expect(flat["--vesta-theme-overlay-blur"]).toBe("none");
  // Layering: canvas is the most transparent layer.
  const parse = (value) => Number.parseFloat(value);
  expect(parse(base["--vesta-theme-canvas-opacity"])).toBeLessThan(
    parse(base["--vesta-theme-chrome-opacity"]),
  );
  expect(parse(base["--vesta-theme-chrome-opacity"])).toBeLessThan(
    parse(base["--vesta-theme-panel-opacity"]),
  );
});

test("many slider events coalesce across tasks; release commits the final value", async () => {
  const calls = [];
  const queue = new SettingsWriteQueue(
    async (updates) => calls.push(updates),
    () => {},
    () => {},
    200,
  );
  const done = queue.enqueue("hue", 0);
  await Promise.resolve();
  for (let i = 1; i <= 300; i++) queue.enqueue("hue", i);
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(calls).toEqual([]);
  expect(queue.pending()).toEqual({ hue: 300 });
  queue.flush();
  await done;
  expect(calls).toEqual([{ hue: 300 }]);
});
