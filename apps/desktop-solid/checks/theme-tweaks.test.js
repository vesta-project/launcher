import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  lockedValues, presetUpdates, resolveThemeTokens, themeDefinition, themePresets, tweakKeys, tweakable,
} from "../src/features/settings/theme-model";
import { applyBaseTweaks, applyTweaks, cleanTweaks, hasTweaks, offeredSettings, recipeTweakKeys } from "../src/features/settings/theme-tweaks";

const recipe = {
  colors: { frame: "#101418", paper: "#161b20", ink: "#e8eef2", accent: "#3aa0c8" },
  finish: "glass",
  shape: { corners: "round", bevel: "soft", frameInset: 8 },
  roles: { accent: "#3aa0c8" },
};

test("tweaks lay over a v2 file without changing it", () => {
  const tweaked = applyTweaks(recipe, { finish: "flat", frameInset: 20, rail: "content", texture: "grain" });
  expect(tweaked.finish).toBe("flat");
  expect(tweaked.shape).toEqual({ corners: "round", bevel: "soft", frameInset: 20, rail: "content" });
  expect(tweaked.roles).toEqual({ accent: "#3aa0c8", "frame-pattern": "grain" });
  // Strengths lay over the file's own, part by part.
  const barred = { ...recipe, shape: { rail: { sidebar: 0, titlebar: 40, joint: "clean" } } };
  expect(applyTweaks(barred, { rail: { titlebar: 70 } }).shape.rail).toEqual({ sidebar: 0, titlebar: 70, joint: "clean" });
  // The file itself is untouched, and no tweaks gives the same recipe back.
  expect(recipe.finish).toBe("glass");
  expect(recipe.shape.frameInset).toBe(8);
  expect(applyTweaks(recipe, undefined)).toBe(recipe);
  expect(applyTweaks(recipe, {})).toBe(recipe);
});

test("a file's locks win over the person's tweaks", () => {
  const locked = { ...recipe, locks: ["finish", "bevel"] };
  const tweaked = applyTweaks(locked, { finish: "flat", bevel: "pixel", corners: "square" });
  expect(tweaked.finish).toBe("glass");
  expect(tweaked.shape.bevel).toBe("soft");
  expect(tweaked.shape.corners).toBe("square");
});

test("only valid, unlocked tweaks survive", () => {
  expect(cleanTweaks({ finish: "metal", border: 9, frameInset: 12, rail: "titlebar", corners: "soft", other: 1 }))
    .toEqual({ frameInset: 12, corners: "soft" });
  expect(cleanTweaks({ frameInset: Number.NaN, boardEdgeWidth: 2 }, ["boardEdgeWidth"])).toEqual({});
  expect(cleanTweaks(null)).toEqual({});
  expect(hasTweaks({})).toBe(false);
  expect(hasTweaks({ border: 0 })).toBe(true);
  // The frame is a named choice, or strengths and a joint.
  for (const rail of ["solid", "transparent", "content", {}, { sidebar: 0 }, { sidebar: 15, titlebar: 100, joint: "clean" }]) {
    expect(cleanTweaks({ rail })).toEqual({ rail });
  }
  for (const rail of ["auto", { sidebar: 101 }, { titlebar: "50" }, { joint: "round" }, { gutter: 1 }, [], null]) {
    expect(cleanTweaks({ rail })).toEqual({});
  }
  // Rust reads the same names, parts and range (author_theme_v2.rs).
  const rust = readFileSync(resolve(import.meta.dir, "../../../vesta-launcher/src-tauri/src/commands/author_theme_v2.rs"), "utf8").replaceAll("\r\n", "\n");
  expect(rust).toContain("preset!(RailName: Transparent, Solid, Content);");
  expect(rust).toContain("preset!(Joint: Blend, Clean);");
  expect(rust.match(/struct Bars \{[\s\S]*?\n\}/)[0].match(/^    \w+(?=: Option)/gm).map((part) => part.trim())).toEqual(["sidebar", "titlebar", "joint", "library"]);
  expect(rust).toContain("(0. ..=100.).contains(&value)");
  // A v2 file can lock exactly the tweaks it can carry.
  expect(recipeTweakKeys.every((key) => tweakKeys.includes(key))).toBe(true);
});

test("a CSS theme's base takes tweaks on its own fields, under its built-in's locks", () => {
  const base = themePresets.find((preset) => preset.id === "turf").values;
  const tweaked = applyBaseTweaks(base, { finish: "glass", frameInset: 12, border: 2, bevel: "pixel" }, themeDefinition("turf").locks);
  expect(tweaked.material).toBe(base.material);
  expect(tweaked.bevel).toBe(base.bevel);
  expect(tweaked.frameInset).toBe(12);
  expect(tweaked.borderWidth).toBe(2);
});

test("Turf locks its finish and bevel; every other built-in locks nothing", () => {
  expect(themePresets.filter((preset) => preset.definition.locks?.length).map((preset) => [preset.id, preset.definition.locks]))
    .toEqual([["turf", ["finish", "bevel"]]]);
  const turf = themeDefinition("turf");
  expect(tweakable(turf, "finish")).toBe(false);
  expect(tweakable(turf, "bevel")).toBe(false);
  expect(tweakable(turf, "frameInset")).toBe(true);
  expect(tweakable(themeDefinition("vesta"), "finish")).toBe(true);
});

test("a stored value for a locked field is ignored: Turf looks the same with an old glass save", () => {
  const turf = themePresets.find((preset) => preset.id === "turf").values;
  const old = { ...turf, material: "glass", bevel: "pixel", frameInset: 12 };
  const locked = lockedValues(old);
  expect(locked.material).toBe("flat");
  expect(locked.bevel).toBe("auto");
  expect(locked.frameInset).toBe(12);
  const tokens = resolveThemeTokens(old);
  const own = resolveThemeTokens({ ...turf, frameInset: 12 });
  expect(tokens).toEqual(own);
  // Built-ins without locks pass through untouched.
  const vesta = { ...themePresets[0].values, material: "flat" };
  expect(lockedValues(vesta)).toBe(vesta);
});

test("Reset returns a built-in to its own values; colour mode is never part of it", () => {
  for (const preset of themePresets) {
    const updates = presetUpdates(preset.definition);
    expect(updates.theme).toBeUndefined();
    expect(updates.theme_id).toBe(preset.id);
  }
});

test("native: Turf's locks are refused and stripped, and tweaks live beside the file", () => {
  const read = (path) => readFileSync(resolve(import.meta.dir, path), "utf8").replaceAll("\r\n", "\n");
  const v2 = read("../../../vesta-launcher/src-tauri/src/commands/author_theme_v2.rs");
  // The lock and tweak names match theme-tweaks.ts.
  const locks = [...v2.matchAll(/pub\(super\) enum Lock \{([^}]*)\}/g)][0][1].match(/\w+/g)
    .map((name) => name[0].toLowerCase() + name.slice(1));
  expect(locks).toEqual([...recipeTweakKeys]);
  const store = read("../../../vesta-launcher/src-tauri/src/commands/author_theme_store.rs");
  expect(store).toContain('#[serde(default, skip_serializing_if = "Tweaks::is_empty")]\n    tweaks: Tweaks,');
  expect(store).toContain("theme.apply_locks();");
  const schema = JSON.parse(read("../examples/theme-v2.schema.json"));
  expect(schema.properties.locks.items.enum).toEqual([...recipeTweakKeys]);
  expect(schema.$defs.background.properties.stops.minItems).toBe(1);
});

test("a file offers what it declares, or a frame and corners it does not set itself", () => {
  // A VS Code theme declares nothing.
  expect(offeredSettings({})).toEqual(["rail", "corners"]);
  expect(offeredSettings({ shape: { bevel: "flat", focusWidth: 2 } })).toEqual(["rail", "corners"]);
  expect(offeredSettings({ shape: { rail: "solid" } })).toEqual(["corners"]);
  expect(offeredSettings({ shape: { corners: "square" }, locks: ["rail"] })).toEqual([]);
  // A declared list is kept in order, also for what the theme sets. An empty one offers nothing.
  expect(offeredSettings({ settings: ["border", "rail"], shape: { rail: "solid" } })).toEqual(["border", "rail"]);
  expect(offeredSettings({ settings: [] })).toEqual([]);
  // Locks win.
  expect(offeredSettings({ settings: ["border", "finish"], locks: ["finish"] })).toEqual(["border"]);
});

test("a file's settings list takes the names it can lock, natively and in the schema", () => {
  const schema = JSON.parse(readFileSync(resolve(import.meta.dir, "../examples/theme-v2.schema.json"), "utf8"));
  expect([...schema.properties.settings.items.enum].sort()).toEqual([...recipeTweakKeys].sort());
  expect(schema.properties.settings.items).toEqual(schema.properties.locks.items);
  const source = readFileSync(resolve(import.meta.dir, "../../../vesta-launcher/src-tauri/src/commands/author_theme_v2.rs"), "utf8");
  expect(source).toContain("settings: Option<Vec<Lock>>");
});
