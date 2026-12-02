import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { effectiveCoverage, materialOpacities, resolveThemeTokens, defaultTheme, themePresets } from "../src/features/settings/theme-model";
import { createWindowEffectDrain, resolveWindowEffect, windowEffectCover, windowEffectKey } from "../src/features/settings/window-effect-model";

const glass60 = { material: "glass", translucency: 60 };

test("frame paint is precomposed independently of the current finish and bar strengths", () => {
  const base = resolveThemeTokens(defaultTheme);
  expect(base["--vesta-theme-opaque-frame"]).toBe("color-mix(in srgb, var(--vesta-color-chrome-solid) 72%, var(--vesta-color-canvas))");
  const soft = resolveThemeTokens({ ...defaultTheme, material: "flat", rail: { sidebar: 55, titlebar: 55 } });
  expect(soft["--vesta-theme-opaque-frame"]).toBe(base["--vesta-theme-opaque-frame"]);
  expect(soft["--vesta-frame-sidebar"]).toBe("55");
  expect(soft["--vesta-frame-titlebar"]).toBe("55");
  expect(soft["--vesta-frame-edge"]).toBe(base["--vesta-frame-edge"]);
  const library = resolveThemeTokens({ ...defaultTheme, rail: "content" });
  expect(library["--vesta-theme-opaque-rail"]).toBe("var(--vesta-theme-opaque-panel)");
  expect(library["--vesta-theme-opaque-frame"]).toBe(library["--vesta-theme-frame-fill"]);
  const haze = resolveThemeTokens(themePresets.find((preset) => preset.id === "haze").values);
  expect(haze["--vesta-theme-opaque-frame"]).toContain("light-dark(color-mix(in srgb, white 34%,");
  expect(haze["--vesta-theme-opaque-frame"]).toContain("color-mix(in srgb, white 5%,");
});

test("effect paint shares the ordinary frame strengths and the same card field scale", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replaceAll("\r\n", "\n");
  const shell = read("../src/app/shell.css");
  const bars = read("../src/app/frame.css");
  const board = read("../src/components/board.css");
  const runtime = read("../src/features/settings/theme-runtime.css");
  const effect = ":root[data-vesta-window-effect]:not([data-vesta-window-effect='none']):is(:not([data-vesta-author-theme]), [data-vesta-theme-contract='2'])";
  expect(shell).toContain(effect);
  // Canvas and gradient fade together, so an opaque gradient cannot hide the effect.
  expect(shell).toContain("background: var(--vesta-theme-background, none), var(--vesta-color-canvas);\n    opacity: var(--vesta-canvas-alpha, 100%);");
  expect(shell).not.toContain("--vesta-board-gutter-corners");
  for (const css of [board, bars]) expect(css).not.toContain("data-vesta-window-effect");
  expect(runtime).not.toContain("--vesta-bg-strength: 0.");
  expect(board).toContain("var(--board-field-paint, var(--vesta-color-panel)) var(--vesta-theme-field-scale, 100%), transparent");
  const page = read("../src/pages/library/library-page.tsx");
  const servers = read("../src/pages/servers/servers-page.tsx");
  for (const source of [page, servers]) expect(source).toMatch(/<Board showcase[ >]/);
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
  expect(runtime).toContain("--vesta-canvas-alpha: max(var(--vesta-theme-canvas-floor, 0%), min(100%, var(--vesta-canvas-opacity, var(--vesta-theme-canvas-opacity, 100%)) * var(--vesta-window-effect-cover, 1)));");
  expect(runtime).toContain("--vesta-canvas-opacity: var(--vesta-theme-canvas-opacity-light, var(--vesta-theme-canvas-opacity, 100%));");
  const { canvas, canvasLight } = materialOpacities(glass60);
  expect([canvas, canvasLight]).toEqual([52, 60]);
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
