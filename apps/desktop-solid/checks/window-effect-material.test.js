import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { effectiveCoverage, materialOpacities, resolveThemeTokens, defaultTheme } from "../src/features/settings/theme-model";
import { createWindowEffectDrain, resolveWindowEffect, windowEffectCover, windowEffectKey } from "../src/features/settings/window-effect-model";

const glass60 = { material: "glass", translucency: 60 };
const round = (value) => Math.round(value * 10) / 10;

test("effect reveal: one frame tint, ~67% library field, ~94% normal boards (glass/60)", () => {
  const o = materialOpacities(glass60);
  expect(o.canvas).toBe(52);
  expect(o.canvasLight).toBe(60);
  expect(o.library).toBe(30);
  // Frame (titlebar, rail, gutters): the shell canvas alone, no chrome stacked on it.
  expect(round(effectiveCoverage(o.canvas))).toBe(52);
  expect(round(effectiveCoverage(o.canvasLight))).toBe(60);
  // Previously titlebar/rail stacked chrome over canvas.
  expect(round(effectiveCoverage(o.canvas, o.chrome))).toBe(86.6);
  // Library card field and normal boards over the frame.
  expect(round(effectiveCoverage(o.canvas, o.library))).toBe(66.4);
  expect(round(effectiveCoverage(o.canvasLight, o.library))).toBe(72);
  expect(round(effectiveCoverage(o.canvas, o.panel))).toBe(93.8);
  expect(round(effectiveCoverage(o.canvasLight, o.panel))).toBe(94.8);
  // The CSS composes the field as panel x scale; it must equal the library alpha.
  expect(round((o.panel * o.libraryScale) / 100)).toBe(30);
});

test("coverage ordering holds across the slider and materials; flat stays opaque", () => {
  for (const material of ["glass", "frosted"]) {
    for (const translucency of [0, 25, 50, 60, 75, 100]) {
      const o = materialOpacities({ material, translucency });
      for (const frame of [o.canvas, o.canvasLight]) {
        const field = effectiveCoverage(frame, o.library);
        const board = effectiveCoverage(frame, o.panel);
        expect(frame).toBeGreaterThan(0);
        expect(field).toBeGreaterThan(frame);
        expect(board).toBeGreaterThan(field);
        expect(board).toBeGreaterThanOrEqual(85);
        expect(field).toBeGreaterThanOrEqual(50);
        expect(o.libraryScale).toBeGreaterThan(0);
        expect(o.libraryScale).toBeLessThanOrEqual(100);
      }
    }
  }
  const flat = materialOpacities({ material: "flat", translucency: 100 });
  expect([flat.canvas, flat.canvasLight, flat.panel, flat.library, flat.libraryScale]).toEqual([100, 100, 100, 100, 100]);
  const tokens = resolveThemeTokens(defaultTheme);
  expect(tokens["--vesta-theme-canvas-opacity-light"]).toMatch(/%$/);
  expect(tokens["--vesta-theme-library-board-scale"]).toMatch(/%$/);
});

test("reveal CSS: no extra titlebar/rail fill, translucent card fields, author themes untouched", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replaceAll("\r\n", "\n");
  const shell = read("../src/app/shell.css");
  const bars = read("../src/app/frame.css");
  const board = read("../src/components/board.css");
  const runtime = readFileSync(new URL("../src/features/settings/theme-runtime.css", import.meta.url), "utf8");
  // The frame reveal reads neither the finish nor the theme's source: built-ins and v2 themes
  // (imported VS Code themes too) alike. Only CSS file themes keep their own painting.
  const frame = ":root[data-vesta-window-effect]:not([data-vesta-window-effect='none']):is(:not([data-vesta-author-theme]), [data-vesta-theme-contract='2'])";
  // The canvas carries the weaker bar; the stronger one adds the rest in the frame's colour, with a
  // light frost or the theme's own bar colour over it. No hairline.
  const canvas = bars.slice(bars.indexOf(`${frame}\n    :where([data-vesta='shell']) {`)).split("}")[0];
  expect(canvas).toContain("--frame-bar-sidebar: calc(var(--frame-sidebar) - min(var(--frame-sidebar), var(--frame-titlebar)));");
  expect(canvas).toContain("--frame-bar-titlebar: calc(var(--frame-titlebar) - min(var(--frame-sidebar), var(--frame-titlebar)));");
  expect(canvas).toContain("--vesta-frame-edge: transparent;");
  expect(bars).toContain(`${frame}\n    :where([data-vesta='titlebar']) {\n    --frame-effect-veil: var(--vesta-frame-effect-titlebar, var(--vesta-frame-effect-fill, transparent));`);
  expect(bars).toContain(`${frame}\n    :where([data-vesta='rail']) {\n    --frame-effect-veil: var(--vesta-frame-effect-rail, var(--vesta-frame-effect-fill, transparent));`);
  for (const css of [shell, bars]) expect(css).not.toContain("data-vesta-material");
  // v2 themes: the canvas is their frame colour at the effect's tint, never under the readable floor.
  expect(shell).toContain("--vesta-color-canvas-fill: color-mix(in oklab, var(--vesta-effect-canvas, var(--vesta-color-frame)) var(--vesta-canvas-alpha, 100%), transparent);");
  expect(runtime).toContain("max(var(--vesta-theme-canvas-floor, 0%), min(100%, var(--vesta-theme-canvas-opacity, 100%)");
  const reveal = ":root[data-vesta-window-effect]:not([data-vesta-window-effect='none']):not([data-vesta-material='flat']):not([data-vesta-author-theme])";
  expect(board).toContain(`${reveal}\n    :where([data-vesta='board'][data-showcase])`);
  // Without an effect the frame thins the field (the token is 100% otherwise), whatever the finish.
  expect(board).toContain(":root:is(:not([data-vesta-author-theme]), [data-vesta-theme-contract='2']) :where([data-vesta='board'][data-showcase])");
  expect(board).toContain("var(--vesta-color-panel) var(--vesta-theme-field-scale, 100%), transparent");
  expect(board).toContain("var(--vesta-color-panel) var(--vesta-theme-library-board-scale, 100%), transparent");
  expect(runtime).toContain("--vesta-theme-canvas-opacity-light");
  const page = readFileSync(new URL("../src/pages/library/library-page.tsx", import.meta.url), "utf8");
  expect(page).toContain("<Board showcase>");
});

test("effect strength: 50 is the original look, more lets the effect through, one app-wide setting", () => {
  expect(windowEffectCover(50)).toBe(1);
  expect(windowEffectCover(100)).toBe(0.3);
  expect(windowEffectCover(0)).toBe(1.9);
  expect(windowEffectCover(Number.NaN)).toBe(1);
  expect(windowEffectCover(500)).toBe(0.3);
  let last = Infinity;
  for (let strength = 0; strength <= 100; strength += 5) {
    const cover = windowEffectCover(strength);
    expect(cover).toBeLessThan(last);
    last = cover;
    // The frame tint thins, but panels keep their own cover, so a board over the frame keeps the same floor as the translucency slider (85%).
    const o = materialOpacities(glass60);
    const frame = Math.min(100, o.canvas * cover);
    expect(effectiveCoverage(frame, o.panel)).toBeGreaterThanOrEqual(85);
  }
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
  const runtime = read("../src/features/settings/theme-runtime.css");
  expect(runtime).toContain("min(100%, var(--vesta-theme-canvas-opacity, 100%) * var(--vesta-window-effect-cover, 1) * var(--vesta-frame-effect-base, 1))");
  const effects = read("../src/features/settings/window-effects.ts");
  expect(effects).toContain('windowEffectCover(setting("theme_window_effect_strength"))');
  // Never a theme setting: not a theme field, so presets, tweaks and Reset cannot touch it.
  const model = read("../src/features/settings/theme-model.ts");
  expect(model).not.toContain("window_effect");
  const config = read("../../../vesta-launcher/src-tauri/src/utils/config/mod.rs");
  expect(config).toContain("pub theme_window_effect_strength: i32,");
});

test("window effect key includes the scheme; reduced transparency and unsupported fall back to none", () => {
  expect(windowEffectKey({ effect: "mica", scheme: "dark" })).not.toBe(windowEffectKey({ effect: "mica", scheme: "light" }));
  expect(resolveWindowEffect("mica", ["none", "mica"], false)).toBe("mica");
  expect(resolveWindowEffect("mica", ["none"], false)).toBe("none");
  expect(resolveWindowEffect("mica", ["none", "mica"], true)).toBe("none");
});

test("drain reapplies on a scheme change, serializes, coalesces and publishes solid on failure", async () => {
  const calls = [];
  const published = [];
  let release;
  let fail = false;
  const drain = createWindowEffectDrain({
    apply: (request) => {
      calls.push(`${request.effect}:${request.scheme}`);
      if (fail) return Promise.reject(new Error("dwm"));
      return new Promise((resolve) => { release = resolve; });
    },
    publish: (effect) => published.push(effect),
    waitForSolidPaint: () => Promise.resolve(),
    disposed: () => false,
  });
  const first = drain.request({ effect: "mica", scheme: "dark" });
  // While the first call is in flight, two scheme flips coalesce into the latest one.
  drain.request({ effect: "mica", scheme: "light" });
  drain.request({ effect: "mica", scheme: "dark" });
  drain.request({ effect: "mica", scheme: "light" });
  expect(calls).toEqual(["mica:dark"]);
  release();
  await Promise.resolve();
  await Promise.resolve();
  release();
  await first;
  expect(calls).toEqual(["mica:dark", "mica:light"]);
  expect(published).toEqual(["mica"]);
  // Same request again: deduplicated.
  await drain.request({ effect: "mica", scheme: "light" });
  expect(calls).toHaveLength(2);
  // A failure publishes the solid fallback and is not retried in a loop.
  fail = true;
  await drain.request({ effect: "acrylic", scheme: "light" });
  expect(calls).toEqual(["mica:dark", "mica:light", "acrylic:light"]);
  expect(published.at(-1)).toBe("none");
});

test("drain reveals a backdrop after native application and covers it before native removal", async () => {
  const events = [];
  let applied;
  let painted;
  const drain = createWindowEffectDrain({
    apply: ({ effect }) => {
      events.push(`native:${effect}`);
      return new Promise((resolve) => { applied = resolve; });
    },
    publish: (effect) => events.push(`css:${effect}`),
    waitForSolidPaint: () => new Promise((resolve) => { painted = resolve; }),
    disposed: () => false,
  });

  const mica = drain.request({ effect: "mica", scheme: "dark" });
  expect(events).toEqual(["native:mica"]);
  applied();
  await mica;

  const acrylic = drain.request({ effect: "acrylic", scheme: "dark" });
  expect(events).toEqual(["native:mica", "css:mica", "native:acrylic"]);
  applied();
  await acrylic;
  expect(events).toEqual(["native:mica", "css:mica", "native:acrylic", "css:acrylic"]);

  const pending = drain.request({ effect: "none", scheme: "dark" });
  expect(events.slice(4)).toEqual(["css:none"]);
  painted();
  await Promise.resolve();
  expect(events.slice(4)).toEqual(["css:none", "native:none"]);
  applied();
  await pending;
  expect(events.slice(4)).toEqual(["css:none", "native:none"]);
});

test("native set_window_effect takes an optional scheme; legacy callers omit it", () => {
  const app = readFileSync(new URL("../../../vesta-launcher/src-tauri/src/commands/app.rs", import.meta.url), "utf8");
  expect(app).toMatch(/pub fn set_window_effect\(\s*window: tauri::WebviewWindow,\s*effect: String,\s*dark: Option<bool>,\s*\)/);
  expect(app).toContain('"mica" => apply_mica(&window, Some(dark.unwrap_or(true)))');
  expect(app).toContain("DWMWA_USE_IMMERSIVE_DARK_MODE");
  expect(app.match(/restore_solid\(\);/g)?.length).toBeGreaterThanOrEqual(2);
  const effects = readFileSync(new URL("../src/features/settings/window-effects.ts", import.meta.url), "utf8");
  expect(effects).toContain('invoke("set_window_effect", { effect, dark: scheme === "dark" })');
});
