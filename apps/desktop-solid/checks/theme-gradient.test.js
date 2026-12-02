import { expect, test } from "bun:test";
import { toOklch } from "../src/features/settings/theme-colors";
import {
  backgroundImage, cleanBackground, colourAtDot, dotAt, dotHue, dotStrength, harmonise, moveStop, settleStop, startingBackground,
  wheelDot, wheelSpectrum, pointStops, readPoint, backgroundIdeas, insertStop, retoneStop, frameAt, frameLike, growStops,
} from "../src/features/settings/theme-gradient";
import { resolveRoles, resolveThemeRecipe } from "../src/features/settings/theme-roles";

const luminance = (hex) => {
  const channel = (i) => {
    const v = Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
};
const contrast = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};
const hueGap = (a, b) => {
  const d = Math.abs(toOklch(a)[2] - toOklch(b)[2]) % 360;
  return Math.min(d, 360 - d);
};

const dark = { frame: "#14181c", paper: "#1c2228", ink: "#e8edf0", accent: "#3aa0c8" };
const light = { frame: "#e9eef2", paper: "#f7f9fb", ink: "#1a2328", accent: "#2a7fa8" };

test("stops are settled near the frame's lightness with modest chroma", () => {
  for (const [frame, picks] of [[dark.frame, ["#ffffff", "#ff0000", "#000000", "#00ff88"]], [light.frame, ["#000000", "#ff00ff", "#ffffff"]]]) {
    const [frameLightness] = toOklch(frame);
    for (const pick of picks) {
      const [lightness, chroma] = toOklch(settleStop(pick, frame));
      if (frameLightness < 0.55) expect(lightness).toBeGreaterThanOrEqual(frameLightness - 0.01);
      if (frameLightness < 0.55) expect(lightness).toBeLessThanOrEqual(frameLightness + 0.17);
      else expect(lightness).toBeGreaterThanOrEqual(frameLightness - 0.13);
      expect(chroma).toBeLessThanOrEqual(0.135);
    }
  }
});

test("harmonies follow the first colour round the circle", () => {
  const lead = settleStop("#3a6ea8", dark.frame);
  const close = harmonise(lead, 3, "close", dark.frame);
  expect(close).toHaveLength(3);
  expect(hueGap(close[0], close[1])).toBeGreaterThan(20);
  expect(hueGap(close[0], close[1])).toBeLessThan(45);
  expect(hueGap(close[0], harmonise(lead, 2, "opposite", dark.frame)[1])).toBeGreaterThan(150);
  const spread = harmonise(lead, 3, "spread", dark.frame);
  expect(hueGap(spread[0], spread[1])).toBeGreaterThan(100);
  expect(hueGap(spread[0], spread[2])).toBeGreaterThan(100);
  // Free keeps the other colours as they are, only settling the first.
  expect(harmonise("#ffffff", 2, "free", dark.frame, [lead, "#202830"])).toEqual([settleStop("#ffffff", dark.frame), "#202830"]);
  // A grey lead still gives the followers a little colour.
  const grey = harmonise("#303438", 2, "close", dark.frame);
  expect(toOklch(grey[1])[1]).toBeGreaterThan(0.02);
});

test("a background is cleaned, and turns into a gradient behind the frame", () => {
  // One colour is a solid background; junk still leaves none.
  expect(cleanBackground({ stops: ["#123"] })).toEqual({ stops: ["#112233"], angle: 135, harmony: "free" });
  expect(backgroundImage({ stops: ["#112233"] })).toBe("linear-gradient(135deg, #112233, #112233)");
  expect(cleanBackground({ stops: ["url(x)"] })).toBeUndefined();
  expect(cleanBackground({ stops: ["#112233", "url(x)", "#445566"] })).toEqual({ stops: ["#112233", "#445566"], angle: 135, harmony: "free" });
  expect(cleanBackground({ stops: ["#123", "#456", "#789", "#abc"], angle: 999 })).toEqual({ stops: ["#112233", "#445566", "#778899"], angle: 360, harmony: "free" });
  const start = startingBackground(dark.frame, dark.accent);
  expect(start.stops).toHaveLength(2);
  expect(start.harmony).toBe("close");
  expect(backgroundImage(start)).toStartWith("linear-gradient(135deg, #");
  const { tokens } = resolveRoles(dark, { rail: "transparent" }, {}, "dark", start);
  expect(tokens["--vesta-theme-background"]).toBe(backgroundImage(start));
  // The see-through titlebar band carries the gradient's colours, not one tint.
  expect(tokens["--vesta-theme-titlebar-band-solid"]).toStartWith("linear-gradient(90deg, #");
  expect(resolveRoles(dark, {}, {}, "dark").tokens["--vesta-theme-background"]).toBeUndefined();
});

test("sidebar and titlebar text stay readable on every stop, whatever was picked", () => {
  for (const [colors, scheme] of [[dark, "dark"], [light, "light"]]) {
    for (const harmony of ["free", "close", "opposite", "spread"]) {
      for (const pick of ["#ff0000", "#ffffff", "#000000", "#00ffcc", "#8040ff"]) {
        const stops = harmonise(pick, 3, harmony, colors.frame, ["#ffffff", "#000000", "#ff00ff"]).map((stop) => settleStop(stop, colors.frame));
        const { roles } = resolveRoles(colors, {}, {}, scheme, { stops, angle: 90, harmony });
        for (const stop of stops) {
          expect(contrast(roles["frame-ink"], stop)).toBeGreaterThanOrEqual(4.5);
          expect(contrast(roles["rail-ink"], stop)).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  }
});

/** A grid over the wheel and its rim, where colours are strongest. */
const wheelPositions = () => {
  const dots = [];
  for (let i = 0; i <= 12; i++) for (let j = 0; j <= 12; j++) {
    const dot = { x: (i / 12) * 2 - 1, y: (j / 12) * 2 - 1 };
    if (Math.hypot(dot.x, dot.y) <= 1) dots.push(dot);
  }
  for (let hue = 0; hue < 360; hue += 10) dots.push(dotAt(hue, 1));
  return dots;
};

test("the wheel: angle is hue, distance is strength, and a colour finds its own spot", () => {
  expect(dotHue({ x: 0, y: -1 })).toBeCloseTo(0, 6);
  expect(dotHue({ x: 1, y: 0 })).toBeCloseTo(90, 6);
  expect(dotStrength(dotAt(200, 0.7))).toBeCloseTo(0.7, 6);
  for (const frame of [dark.frame, light.frame]) {
    const picked = colourAtDot(settleStop("#3a6ea8", frame), dotAt(140, 0.8), frame);
    const back = wheelDot(picked, frame);
    expect(Math.abs(((dotHue(back) - 140 + 540) % 360) - 180)).toBeLessThan(6);
    expect(wheelSpectrum(frame).spectrum).toStartWith("conic-gradient(#");
  }
});

test("every spot on the wheel keeps the theme readable, with one, two or three colours", () => {
  for (const [colors, scheme] of [[dark, "dark"], [light, "light"]]) {
    for (const dot of wheelPositions()) {
      // One colour is the frame itself: it keeps its lightness, so its text keeps its contrast.
      const frame = colourAtDot(colors.frame, dot, colors.frame, true);
      expect(Math.abs(toOklch(frame)[0] - toOklch(colors.frame)[0])).toBeLessThan(0.02);
      const solid = resolveRoles({ ...colors, frame }, { rail: "transparent" }, {}, scheme).roles;
      expect(contrast(solid["frame-ink"], frame)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(solid["rail-ink"], frame)).toBeGreaterThanOrEqual(4.5);
      // Two and three colours, moved under every harmony.
      for (const harmony of ["free", "close", "opposite", "spread"]) {
        for (const count of [2, 3]) {
          const start = harmonise(settleStop(colors.accent, colors.frame), count, harmony, colors.frame);
          for (const index of [0, count - 1]) {
            const stops = moveStop(start, index, dot, harmony, colors.frame);
            expect(stops).toHaveLength(count);
            const { roles } = resolveRoles(colors, { rail: "transparent" }, {}, scheme, { stops, angle: 135, harmony });
            for (const stop of stops) {
              expect(contrast(roles["frame-ink"], stop)).toBeGreaterThanOrEqual(4.5);
              expect(contrast(roles["rail-ink"], stop)).toBeGreaterThanOrEqual(4.5);
            }
          }
        }
      }
    }
  }
});

test("under a harmony the dots turn together, keeping their spacing", () => {
  const start = harmonise(settleStop("#3a6ea8", dark.frame), 3, "spread", dark.frame);
  const turned = moveStop(start, 2, dotAt(toOklch(start[2])[2] + 40, 0.7), "spread", dark.frame);
  expect(hueGap(turned[0], start[0])).toBeGreaterThan(30);
  expect(hueGap(turned[0], turned[1])).toBeGreaterThan(100);
  expect(hueGap(turned[0], turned[2])).toBeGreaterThan(100);
  // Free colours move alone.
  const free = moveStop(start, 1, dotAt(10, 0.5), "free", dark.frame);
  expect(free[0]).toBe(start[0]);
  expect(free[2]).toBe(start[2]);
});

test("a variant's own gradient wins for its colour mode", () => {
  const recipe = {
    modes: "both",
    colors: dark,
    light: { colors: light, background: { stops: ["#dde6ec", "#e6e0ee"] } },
    background: { stops: ["#1a2630", "#241c30"], angle: 45 },
  };
  expect(resolveThemeRecipe(recipe, "dark").tokens["--vesta-theme-background"]).toBe("linear-gradient(45deg, #1a2630, #241c30)");
  expect(resolveThemeRecipe(recipe, "light").tokens["--vesta-theme-background"]).toBe("linear-gradient(135deg, #dde6ec, #e6e0ee)");
});

test("one gradient adapts to both colour modes, keeping each colour's hue and place", () => {
  const stops = [settleStop("#2a6a8a", dark.frame), settleStop("#6a2a8a", dark.frame)];
  const recipe = { modes: "both", colors: dark, light: { colors: light }, background: { stops, angle: 90 } };
  const shown = (scheme) => resolveThemeRecipe(recipe, scheme).tokens["--vesta-theme-background"].match(/#[0-9a-f]{6}/g);
  // In the mode it was picked in it stays as picked.
  expect(shown("dark")).toEqual(stops);
  // In the other mode each colour sits beside the light frame instead (a little darker than it),
  // with its own hue, and the two stay apart.
  const pale = shown("light");
  const frame = toOklch(light.frame)[0];
  for (const [index, stop] of pale.entries()) {
    expect(toOklch(stop)[0]).toBeLessThanOrEqual(frame + 0.001);
    expect(toOklch(stop)[0]).toBeGreaterThanOrEqual(frame - 0.121);
    expect(hueGap(stop, stops[index])).toBeLessThan(6);
  }
  expect(hueGap(pale[0], pale[1])).toBeGreaterThan(30);
  // Picked in light mode, it adapts back the same way.
  const back = resolveThemeRecipe({ ...recipe, background: { stops: pale, angle: 90 } }, "dark").tokens["--vesta-theme-background"].match(/#[0-9a-f]{6}/g);
  for (const [index, stop] of back.entries()) expect(Math.abs(toOklch(stop)[0] - toOklch(stops[index])[0])).toBeLessThan(0.02);
  // Text on the sidebar keeps its contrast on the adapted colours.
  const { roles } = resolveThemeRecipe(recipe, "light");
  for (const stop of pale) expect(contrast(roles["frame-ink"], stop)).toBeGreaterThanOrEqual(4.5);
});

test("a theme with one frame for both modes keeps one gradient look", () => {
  const stops = [settleStop("#2a6a8a", dark.frame), settleStop("#6a2a8a", dark.frame)];
  const recipe = { modes: "both", colors: dark, background: { stops, angle: 90 } };
  expect(resolveThemeRecipe(recipe, "light").tokens["--vesta-theme-background"]).toBe(resolveThemeRecipe(recipe, "dark").tokens["--vesta-theme-background"]);
});

/** Every stop keeps frame and sidebar text readable, as the wheel test checks. */
const readable = (colors, scheme, stops) => {
  if (stops.length === 1) {
    expect(Math.abs(toOklch(stops[0])[0] - toOklch(colors.frame)[0])).toBeLessThan(0.02);
    const { roles } = resolveRoles({ ...colors, frame: stops[0] }, { rail: "transparent" }, {}, scheme);
    expect(contrast(roles["frame-ink"], stops[0])).toBeGreaterThanOrEqual(4.5);
    return;
  }
  const { roles } = resolveRoles(colors, { rail: "transparent" }, {}, scheme, { stops, angle: 135 });
  for (const stop of stops) {
    expect(contrast(roles["frame-ink"], stop)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(roles["rail-ink"], stop)).toBeGreaterThanOrEqual(4.5);
  }
};

test("the editors' generated backgrounds keep the theme readable", () => {
  for (const [colors, scheme] of [[dark, "dark"], [light, "light"]]) {
    for (let hue = 0; hue < 360; hue += 30) {
      for (const strength of [0, 0.5, 1]) {
        for (const spread of [0, 90, 180]) {
          for (const count of [1, 2, 3]) {
            const stops = pointStops({ hue, strength, spread }, count, colors.frame);
            expect(stops).toHaveLength(count);
            readable(colors, scheme, stops);
            // Per-colour sliders (Strip) and a colour folding back into the frame.
            readable(colors, scheme, stops.map((stop) => (count === 1 ? frameAt(colors.frame, hue + 40, strength) : retoneStop(stop, colors.frame, hue + 40, 1))));
            readable(colors, scheme, [frameLike(colors.frame, stops.at(-1))]);
          }
        }
      }
    }
    for (let round = 0; round < 4; round++) {
      const ideas = backgroundIdeas(colors.accent, round);
      expect(new Set(ideas.map((idea) => idea.id)).size).toBe(ideas.length);
      for (const idea of ideas) readable(colors, scheme, pointStops(idea.point, idea.count, colors.frame));
    }
    const two = growStops(colors.frame, colors.accent, 2);
    readable(colors, scheme, two);
    for (const place of [0, 0.3, 0.5, 1]) {
      const added = insertStop(two, place, colors.frame);
      expect(added.stops).toHaveLength(3);
      readable(colors, scheme, added.stops);
    }
    expect(insertStop(insertStop(two, 0.5, colors.frame).stops, 0.5, colors.frame).index).toBe(-1);
    readable(colors, scheme, insertStop([colors.frame], 0.2, colors.frame, colors.accent).stops);
  }
});

test("a point read back from its stops lands near where it was", () => {
  for (const frame of [dark.frame, light.frame]) {
    const point = { hue: 200, strength: 0.7, spread: 60 };
    const back = readPoint(pointStops(point, 3, frame), frame);
    expect(Math.abs(((back.hue - 200 + 540) % 360) - 180)).toBeLessThan(10);
    expect(Math.abs(back.spread - 60)).toBeLessThan(12);
    expect(back.strength).toBeGreaterThan(0.4);
    // Grey stops have no hue of their own: the fallback is used.
    expect(readPoint(["#202020", "#2a2a2a"], frame, 123).hue).toBe(123);
  }
});
