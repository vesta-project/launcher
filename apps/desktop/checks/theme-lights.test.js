import { expect, test } from "bun:test";
import { clampContrast, toOklch } from "../src/features/settings/theme-colors";
import { portableTheme } from "../src/features/settings/theme-export";
import { backgroundImage, cleanBackground, settleLight } from "../src/features/settings/theme-gradient";
import { builtinArt, resolveRecipe, resolveThemeTokens, themePresets } from "../src/features/settings/theme-model";
import {
  addLight, backgroundOf, coloursOf, lightsOf, moveLight, paintLight, paintStop, removeLight, resizeLight, useLights, withBackgroundOf, withColour, withPalette,
} from "../src/features/settings/theme-paint";
import { lightColor, mixes, mixHues, nearestPalette, paletteColors } from "../src/features/settings/theme-palette";

const schemes = ["dark", "light"];
const passes = (text, ratio, ...surfaces) => clampContrast(text, ratio, ...surfaces) === text;
const gap = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
const start = (hue = 207, colour = 60, mix = "close") => withPalette({ modes: "both", colors: paletteColors({ hue: 0, colour: 0, mix: "own" }, "dark") }, { hue, colour, mix });

test("every main colour and strength keeps the theme readable, lit or not, in both modes", () => {
  for (let hue = 0; hue < 360; hue += 15) {
    for (const colour of [0, 10, 25, 50, 75, 100]) {
      for (const mix of mixes) {
        let recipe = start(hue, colour, mix);
        for (const lit of [false, true]) {
          if (lit) recipe = addLight(addLight(addLight(recipe)));
          for (const scheme of schemes) {
            const { roles, tokens } = resolveRecipe(recipe, scheme);
            const at = `${hue} ${colour} ${mix} ${scheme} ${lit}`;
            const { frame, paper } = coloursOf(recipe, scheme);
            expect([at, passes(roles.ink, 4.5, paper, roles.card, roles.raised)]).toEqual([at, true]);
            expect([at, passes(roles["ink-muted"], 4.5, paper, roles.card)]).toEqual([at, true]);
            expect([at, passes(roles["on-accent"], 4.5, roles.accent)]).toEqual([at, true]);
            expect([at, passes(roles["accent-ink"], 4.5, paper, roles.card)]).toEqual([at, true]);
            const behind = [frame, ...lightsOf(recipe, scheme).map((light) => light.color)];
            expect([at, passes(roles["frame-ink"], 4.5, ...behind), passes(roles["rail-ink"], 4.5, ...behind)]).toEqual([at, true, true]);
            if (lit) expect(tokens["--vesta-theme-background"].match(/radial-gradient/g)).toHaveLength(3);
          }
        }
      }
    }
  }
});

test("no colourfulness is neutral, and more of it is only ever more colourful", () => {
  for (let hue = 0; hue < 360; hue += 30) {
    for (const scheme of schemes) {
      for (const hex of Object.values(paletteColors({ hue, colour: 0, mix: "three" }, scheme))) expect(toOklch(hex)[1]).toBeLessThan(0.004);
      const chroma = (colour) => toOklch(paletteColors({ hue, colour, mix: "own" }, scheme).frame)[1];
      expect(chroma(50)).toBeGreaterThan(chroma(0));
      expect(chroma(100)).toBeGreaterThan(chroma(50));
    }
  }
});

test("a mix is stable: the same answer each time, and no jump as the main colour turns", () => {
  for (const mix of mixes) {
    for (let hue = 0; hue < 360; hue += 1) {
      const now = mixHues(hue, mix);
      expect(mixHues(hue, mix)).toEqual(now);
      const next = mixHues(hue + 1, mix);
      for (const [index, value] of [now.accent, ...now.lights].entries()) expect(gap(value, [next.accent, ...next.lights][index])).toBeLessThan(3);
    }
  }
  expect(gap(mixHues(200, "opposite").accent, 20)).toBe(0);
  expect(gap(mixHues(200, "three").lights[1], 320)).toBe(0);
  // Warm stays warm and cool stays cool, whatever they go with.
  for (let hue = 0; hue < 360; hue += 10) {
    expect(gap(mixHues(hue, "warm").accent, 50)).toBeLessThanOrEqual(21);
    expect(gap(mixHues(hue, "cool").accent, 235)).toBeLessThanOrEqual(26);
  }
});

test("a theme that names no palette finds the nearest one", () => {
  for (const hue of [0, 60, 120, 207, 300]) {
    const found = nearestPalette(paletteColors({ hue, colour: 80, mix: "own" }, "dark"));
    expect(gap(found.hue, hue)).toBeLessThan(8);
    expect(found.colour).toBeGreaterThan(40);
  }
  expect(nearestPalette(paletteColors({ hue: 80, colour: 0, mix: "own" }, "dark")).colour).toBe(0);
});

test("a main colour repaints the colours and lights, and keeps everything else", () => {
  const recipe = {
    ...moveLight(addLight(start()), 0, 30, 40), base: "vesta", translucency: 60, grain: 20, weight: "heavy", finish: "glass",
    shape: { corners: "round" }, roles: { danger: "#ff0000", raised: "#123456" },
  };
  const painted = withPalette(recipe, { hue: 30, colour: 80, mix: "warm" });
  expect(painted).toMatchObject({ base: "vesta", translucency: 60, grain: 20, weight: "heavy", finish: "glass", shape: { corners: "round" } });
  expect(painted.roles).toEqual({ danger: "#ff0000" });
  for (const scheme of schemes) {
    expect(lightsOf(painted, scheme)).toMatchObject([{ x: 30, y: 40, color: lightColor(30, 80, scheme, 0) }]);
    expect(coloursOf(painted, scheme)).toEqual(paletteColors({ hue: 30, colour: 80, mix: "warm" }, scheme));
  }
  // Exact colours no longer follow the main colour. The rest of the theme stays.
  const exact = withColour(painted, "accent", "#00ff88", "dark");
  expect(exact.palette).toBeUndefined();
  expect(coloursOf(exact, "dark").accent).toBe("#00ff88");
  expect(exact.roles).toEqual({ danger: "#ff0000" });
  // No lights are ever added by a colour.
  expect(backgroundOf(withPalette(start(), { hue: 1, colour: 100, mix: "three" }), "dark")).toBeUndefined();
});

test("lights move, change colour and go in both modes together, three at most", () => {
  let recipe = addLight(addLight(addLight(start())));
  expect(addLight(recipe)).toEqual(recipe);
  recipe = moveLight(recipe, 1, 133, -8);
  for (const scheme of schemes) expect(lightsOf(recipe, scheme)[1]).toMatchObject({ x: 100, y: 0 });
  recipe = resizeLight(resizeLight(recipe, 1, 400), 2, 1);
  for (const scheme of schemes) expect(lightsOf(recipe, scheme).map((light) => light.size)).toEqual([48, 100, 5]);
  recipe = paintLight(recipe, 0, "#ff0000", "dark");
  for (const scheme of schemes) {
    expect(gap(toOklch(lightsOf(recipe, scheme)[0].color)[2], toOklch("#ff0000")[2])).toBeLessThan(8);
    expect(settleLight(lightsOf(recipe, scheme)[0].color, coloursOf(recipe, scheme).frame)).toBe(lightsOf(recipe, scheme)[0].color);
  }
  const fewer = removeLight(recipe, 0);
  expect(lightsOf(fewer, "light")).toEqual(lightsOf(recipe, "light").slice(1));
  expect(withBackgroundOf(fewer, recipe)).toEqual(recipe);
  const none = removeLight(removeLight(fewer, 0), 0);
  expect(backgroundOf(none, "dark")).toBeUndefined();
  expect(resolveRecipe(none, "light").tokens["--vesta-theme-background"] ?? "none").toBe("none");
  // A light variant may carry its own. One set at the top adapts to the other mode.
  const shared = { modes: "both", colors: paletteColors({ hue: 250, colour: 50, mix: "own" }, "dark"), light: { colors: paletteColors({ hue: 250, colour: 50, mix: "own" }, "light") }, background: { lights: [{ color: "#24365a", x: 10, y: 20 }] } };
  expect(lightsOf(shared, "dark")[0].color).toBe("#24365a");
  expect(toOklch(lightsOf(shared, "light")[0].color)[0]).toBeGreaterThan(0.7);
  expect(gap(toOklch(lightsOf(shared, "light")[0].color)[2], toOklch("#24365a")[2])).toBeLessThan(8);
});

test("lights are cleaned, and drawn as still radial gradients that fade into the frame", () => {
  const light = { color: "#abc", x: 10, y: 20 };
  expect(cleanBackground({ lights: [light] })).toEqual({ lights: [{ color: "#aabbcc", x: 10, y: 20, size: 48 }] });
  expect(cleanBackground({ lights: [{ ...light, x: 900, y: Number.NaN, size: 1 }] }).lights[0]).toMatchObject({ x: 125, y: 50, size: 5 });
  expect(cleanBackground({ lights: [light, light, light, light] }).lights).toHaveLength(3);
  expect(cleanBackground({ lights: [{ ...light, color: "url(x)" }] })).toBeUndefined();
  expect(cleanBackground({ lights: [], stops: ["#123"] })).toEqual({ stops: ["#112233"], angle: 135 });
  const image = backgroundImage({ lights: [{ color: "#112233", x: 10, y: 20, size: 40 }] });
  expect(image).toStartWith("radial-gradient(40% 40% at 10% 20%, #112233, ");
  expect(image).toEndWith("#11223300 100%)");
});

test("an older background is swapped for lights only on request, and the swap can be undone", () => {
  const recipe = { modes: "both", colors: paletteColors({ hue: 250, colour: 50, mix: "own" }, "dark"), background: { stops: ["#1c2c3a", "#2a2440"], angle: 90, harmony: "close" } };
  const image = resolveRecipe(recipe, "dark").tokens["--vesta-theme-background"];
  expect(image).toBe("linear-gradient(90deg, #1c2c3a, #2a2440)");
  const swapped = useLights(recipe);
  expect(lightsOf(swapped, "dark")).toHaveLength(2);
  expect(resolveRecipe(withBackgroundOf(swapped, recipe), "dark").tokens["--vesta-theme-background"]).toBe(image);
  // Its colours can still be set, one by one, and a new main colour keeps it a straight line.
  expect(backgroundOf(paintStop(recipe, 1, "#3a2430", "dark"), "dark").stops[0]).toBe("#1c2c3a");
  expect(backgroundOf(withPalette(recipe, { hue: 10, colour: 50, mix: "own" }), "dark")).toMatchObject({ angle: 90 });
});

/** Colours as a browser would read them, near enough: light text and lines on dark surfaces, or the reverse. */
function stubBrowser() {
  const shade = (color, scheme) => {
    const text = /text|accent|focus|border-strong/.test(color.replace(/--vesta-color-canvas/, ""));
    const value = (scheme === "dark") === text ? 0xe6 : 0x1a;
    const hex = /border\)/.test(color) ? 0x80 : value;
    return [hex, hex, hex + ([...color].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 8)];
  };
  const span = () => ({ isConnected: true, dataset: {}, style: { setProperty() {} }, removeAttribute() {} });
  let sample;
  let painted;
  const context = { clearRect() {}, fillRect() {}, set fillStyle(color) { painted = shade(color, sample.dataset.vestaScheme); }, getImageData: () => ({ data: Uint8ClampedArray.from([...painted, 255]) }) };
  const before = [globalThis.document, globalThis.getComputedStyle];
  globalThis.document = {
    createElement: (name) => (name === "canvas" ? { getContext: () => context } : (sample = span())),
    body: { append() {} },
  };
  globalThis.getComputedStyle = (element) => ({ color: element.style.color });
  return () => { [globalThis.document, globalThis.getComputedStyle] = before; };
}

test("a painted copy keeps its built-in's construction, glow, translucency and weight", () => {
  const restore = stubBrowser();
  try {
    for (const { definition, values: preset, id } of themePresets) {
      for (const values of [preset, { ...preset, translucency: 35, weight: "light", corners: "round", rail: { sidebar: 20, titlebar: 70, joint: "clean" } }]) {
        const { type: _t, formatVersion: _v, name: _n, ...recipe } = portableTheme(values, id, false);
        expect(recipe.base).toBe(id);
        const own = resolveThemeTokens(values);
        for (const scheme of schemes) {
          const { tokens, roles } = resolveRecipe(recipe, scheme);
          // Everything that is not a colour the file sets, or its background, is the built-in's own.
          for (const [key, value] of Object.entries(own)) {
            if (key === "--vesta-theme-background" || key === "--vesta-theme-accent-hue") continue;
            if (key === "--vesta-neutral-hue" && definition.neutral.hue === "accent") continue;
            expect([id, scheme, key, tokens[key]]).toEqual([id, scheme, key, value]);
          }
          // Its colours are read from it and come out as they went in.
          expect(tokens["--vesta-color-surface"]).toBe(coloursOf(recipe, scheme).paper);
          expect(tokens["--vesta-color-text"]).toBe(recipe[scheme].roles.ink);
          expect(tokens["--vesta-color-chrome-solid"]).toBe(recipe[scheme].roles.titlebar);
          expect(tokens["--vesta-color-canvas"]).toBe(coloursOf(recipe, scheme).frame);
          expect(tokens["--vesta-color-border"]).toBe(recipe[scheme].roles.line);
          expect(roles.board.slice(0, 7)).toBe(recipe[scheme].roles.board);
          // Its glow is lights in the same places, its sky the same line.
          const art = builtinArt(values);
          const background = backgroundOf(recipe, scheme);
          expect(!!background).toBe(!!art);
          if (art?.kind === "spots") expect(background.lights.map(({ x, y }) => [x, y])).toEqual(art.spots.map(({ x, y }) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]));
          if (art?.kind === "linear") expect(background).toMatchObject({ angle: art.angle });
          // Painting one colour leaves the rest of the look alone.
          const painted = resolveRecipe(withColour(recipe, "accent", "#b04080", scheme), scheme).tokens;
          for (const key of ["--vesta-theme-background", "--vesta-theme-panel-opacity", "--vesta-theme-grain-opacity", "--vesta-weight-regular", "--vesta-space-unit", "--vesta-color-surface", "--vesta-color-canvas"])
            expect([id, key, painted[key]]).toEqual([id, key, tokens[key]]);
        }
      }
    }
  } finally { restore(); }
});
