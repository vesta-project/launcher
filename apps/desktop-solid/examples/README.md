# Vesta author themes

Native desktop Appearance → **Imported themes** accepts a local UTF-8 theme file. Import adds an inactive entry. **Try theme…** paints a transient preview in that window, then asks through an OS-native Keep/Revert dialog. The host deadline is 30 seconds; a late Keep is ignored. Browser/workbench mode does not provide native import or persistence.

## Start with four colours

Copy [Harbour](harbour.vestatheme) and save it as a UTF-8 `.vestatheme` file. The [v2 JSON Schema](theme-v2.schema.json) can be associated with the file in your editor.

```json
{
  "type": "vesta-theme",
  "formatVersion": 2,
  "name": "Harbour",
  "colors": { "frame": "#0d171c", "paper": "#111d22", "ink": "#e6eef0", "accent": "#1aa3b8" }
}
```

The palette paints the frame, content surfaces, text and actions. Use opaque `#RGB` or `#RRGGBB` colours. Change individual derived values through `roles`. For example, `"roles": { "well": "#fff", "track": "#2a3a40" }` changes inputs and tracks. The schema lists the supported roles. Derived ink, accent text, selection text and status text aim for 4.5:1 contrast on their corresponding surfaces. Faint ink aims for 3:1, and lines and tracks aim for 1.4:1. Role overrides are applied as written.

| Field | Values and defaults |
| --- | --- |
| `modes` | `light`, `dark`, or `both`. A single `light` or `dark` variant implies that mode unless `modes` is explicit. With zero or two variants, the default is `both`. |
| `defaultMode` | The scheme to use for a preview. For `both`, it defaults to `dark`. When the theme is active, `both` follows the launcher's mode preference, including Match system. |
| `light`, `dark` | Each variant can provide partial `colors` and `roles`. Missing keys inherit the top-level values. If both modes share a palette, Vesta uses that palette in each mode. |
| `finish` | `glass` (default), `frosted`, or `flat`. The default board has 76%, 88%, or 100% opacity, respectively. A `board` role override is opaque. |
| `shape.corners` | `square`, `soft` (default), or `round`. These map to radius factors 0, 1, and 1.5. |
| `shape.bevel` | `flat` adds a thin line. `soft` (default) adds a shallow shadow. `classic` uses a two-tone edge. `pixel` uses a hard shadow and outline. `none` removes the bevel. |
| `shape.border` | Control border width in pixels, 0–3. Default 1. |
| `shape.frameInset` | Content gutter in pixels, 0–32. Default 16. The launcher caps the inset at 8px in narrow layouts. |
| `shape.boardEdgeWidth` | Board edge width in pixels, 0–3. Default 1. Set the `board-edge` role to one to four space-separated colours in CSS border order. |
| `shape.rail` | The frame: one bar of sidebar and titlebar in the frame colour, over the background. `{ "sidebar": 0, "titlebar": 60, "joint": "blend" }` sets how strong each one is, from 0 (not drawn) to 100 (solid, the default), and how they meet when they differ: `blend` (the default) fades the titlebar in from the sidebar's strength with a rounded joint, `clean` is a straight edge. `solid` is both at 100 and `transparent` both at 0. `content` gives the sidebar the board background, keeps the titlebar solid and shows the background only behind the library. |
| `background` | Optional background behind the frame. `lights` are one to three soft lights, `{ "color": "#24364a", "x": 10, "y": 0, "size": 48 }`: the colour at the middle, where the middle is in percent of the window (-25 to 125) and how far it reaches in percent (5 to 100, default 48). Or `stops`, one to three hex colours in a straight line (one is a solid colour), with `angle` (0 to 360, default 135) and `positions` (one percent per stop). A `light` or `dark` variant can carry its own. Otherwise the one background adapts to each mode's frame. Text on the frame is checked against every colour. `harmony` from older files is accepted and ignored. |
| `translucency`, `grain` | Optional, 0 to 100: how see-through pages are and how much grain the frame has. Without `translucency` the finish decides. |
| `weight` | Optional `light`, `regular` (the default) or `heavy` text and spacing. |
| `base` | Optional built-in the theme is drawn like (`vesta`, `slate`, `mono`, `aurora`, `haze`, `sorbet`, `legacy` or `turf`): its spacing, corners, shadows and frame tint, under everything the file sets. A copy of a built-in carries it. |
| `palette` | Optional `{ "hue": 207, "colour": 60, "mix": "close" }`: what the Appearance page made the colours from, so its sliders find their place again. `mix` is `own`, `close`, `warm`, `cool`, `opposite` or `three`. The colours themselves are always in `colors`. |
| `stylePack` | Optional bundled style pack. The supported value is `turf`. |
| `variant` | Optional. How the style pack is drawn. `plain` leaves out Turf's grass. |
| `locks` | Optional list of personal tweaks the theme does not allow, because its look depends on them: `finish`, `corners`, `bevel`, `border`, `frameInset`, `boardEdgeWidth`, `rail`, `texture`, `translucency`, `grain` or `weight`. A locked control is left out of the Appearance page. |
| `settings` | Optional list of the settings Appearance offers under the theme's name, in order, from the same names as `locks`. Offer a few, each with an obvious effect. Left out, it offers a frame and corners where the theme sets neither. An empty list offers nothing. Locks always win. Everything else is there once someone chooses Make it your own. |
| `roles.rail`, `roles.titlebar`, `roles.rail-edge` | Override rail and titlebar paint or the 1px line on the rail's content side. Each accepts a hex colour or `transparent`. The edge defaults to transparent. `rail-ink` and `frame-ink` set rail and titlebar text respectively. |
| `roles.frame-pattern` | `none` (default), `grain`, or `tiles`. The launcher draws the texture locally on the frame behind the chrome. |
| `roles.art-backdrop` | `on` or `off`. Defaults to off with flat material and on with other finishes. |
| `fonts.ui` | `system` (default) or the local `tahoma` stack. |
| `css` | Optional styling through public parts and tokens. CSS is applied after the generated roles and checked by the same native validator as v1. |

## Motion

Set the optional top-level `motion` object in a v2 file, for example `"motion": { "template": "drift", "speed": 1.1, "lift": 0 }`. The same motion applies in light and dark mode. Omitted settings use the chosen template. If you omit the template, the file follows its built-in base or uses Classic when it has no base. VS Code imports use Classic.

- **Classic** is quick, with small rises.
- **Brisk** is faster, with less travel and no card lift.
- **Drift** is a little slower and softer.
- **Spring** adds a light bounce to entrances.

| Key | Allowed values | Effect |
| --- | --- | --- |
| `template` | `classic`, `brisk`, `drift`, `spring` | Starting template |
| `speed` | 0.75 to 1.25 | Duration multiplier. Lower values are faster. |
| `distance` | 0 to 12 pixels | Entrance travel |
| `enterScale` | 0.9 to 1 | Entrance starting scale |
| `pressScale` | 0.95 to 1 | Scale while pressed |
| `stagger` | 0 to 60 milliseconds | First gap between entrances |
| `lift` | 0 to 3 pixels | Card hover lift |
| `easing` | `out`, `smooth`, `spring` | Entrance curve |

General settings can replace both the theme's template and its overrides. Reduced motion in Vesta or the system settings always wins.

Contract 1 stylesheets follow their base and have no `motion` field. Author CSS cannot define properties starting with `--vesta-motion-`, `--vesta-duration-` or `--vesta-ease-`.

## Contract 1 files

Existing v1 files continue to import. The stylesheet form starts with a `@vesta-theme` header:

```css
/* @vesta-theme
 * name: My theme
 * contract: 1
 * base: {"mode": "light", "material": "flat"}
 */
@layer theme {
  :root { --vesta-color-canvas: #d4d0c8; }
}
```

`name` is required; `contract` defaults to 1; `base` is optional and may list only the built-in settings you want to change (the rest use Vesta's defaults; unknown keys are rejected). Header problems are reported with their line number. See `windows-2000.css`.

The JSON envelope (`.vestatheme`) is also accepted and takes the same partial `base`:

```json
{
  "type": "vesta-author-theme",
  "formatVersion": 1,
  "contractVersion": 1,
  "name": "My theme",
  "css": ":root { --vesta-color-canvas: #d4d0c8; }"
}
```

An imported base supplies the effective colour mode without replacing the user's retained built-in choices. Native window effects are separate and are never imported.

## Supported CSS

- Ordinary, non-nested selector/declaration rules, optionally inside one exact `@layer theme { … }` wrapper. The host parses and canonicalizes these into its owned `theme.author` sublayer, after `theme.generated`.
- Root `--vesta-*` tokens and public `data-vesta` component parts; real `:focus-visible`, hover, checked, expanded, highlighted and disabled states. See [the UI contract](../ui/README.md) and the classic sample for concrete hooks.
- CSS colours, gradients, geometry, system font stacks and supported resource-free value functions. Unsupported functions/syntax fail closed; this first version is deliberately narrower than the browser's CSS grammar.
- No `!important`, imports, font definitions, resource URLs (including data/file URLs), image-set sources, author layer reordering, conditional rules, nesting or keyframes. No downloaded stylesheets, image/font bundles, archives or network assets. Escaped syntax and custom-property values are inspected too.

Limits: 256 KiB envelope, 128 KiB CSS, 128-character name and 64 custom themes, with additional host parser/store complexity budgets. Invalid imports leave the current selection unchanged. Identical names can belong to different themes. Legacy theme formats require conversion before import.

Set aliases where they are consumed: changing an input in a descendant does not recompute an inherited alias. `--vesta-radius-full` is independent of the radius factor. Root author tokens override generated stylesheet declarations without `!important`; component inline measurements/overlay positioning remain owned by the application. The final `preferences` layer retains accessibility preference behavior.

Use the public hooks when targeting parts. Preserve control semantics, keyboard access and workflow order. The host rejects unsupported format versions.

### Style packs

A built-in can ship its own element styles, not only tokens. Its definition in `src/features/settings/theme-model.ts` names a pack (`stylePack: "turf"`), the runtime writes that name to `<html data-vesta-style-pack="turf">`, and the pack's rules live in `src/styles/packs/<name>.css` inside `@layer theme.pack`, each one keyed on that attribute. The layer order is `theme.generated, theme.pack, theme.author`, so a pack beats component defaults and author CSS still beats a pack. A copy of a built-in keeps its pack and locks, including when exported as a v2 file. Packs use the same public `data-vesta` parts and tokens as author CSS, and a v2 file can request the bundled Turf pack with `"stylePack": "turf"`. `checks/theme-runtime.test.js` fails if a pack rule is not keyed on its attribute.

## Recovery and trust

CSS validation enforces the supported syntax/resource policy. It is **not a CSS sandbox**, a guarantee of readable UI, or a theme-wide accessibility certification. A theme can hide or visually spoof controls. Only import files you trust.

Choose **Use the default theme**, select any built-in preset, or remove the active theme to return to Vesta. The Shortcuts page can assign a keybinding to **Use the default theme**. For an unusable theme, launch Vesta with:

```text
--disable-custom-theme
```

The argument also works when another instance is already running. It clears custom selection without deleting the library, retained built-in choices or unrelated launcher data. A part CSS preview is saved when you click **Keep**. The preview returns to the previous theme after 15 seconds or when you choose **Undo**. Hidden windows refetch authoritative state before reapplying author CSS.

## Theme library storage and startup

The library lives in `rewrite-theme-v2.json` inside the rewrite launcher's config directory. This is `%APPDATA%/VestaLauncherRewrite` on Windows, `~/Library/Application Support/VestaLauncherRewrite` on macOS and `$XDG_CONFIG_HOME/VestaLauncherRewrite` (normally `~/.config/VestaLauncherRewrite`) on Linux. An isolated development profile uses its own config directory.

VS Code imports save only the mapped Vesta v2 recipe. Vesta reads the original JSON, JSONC or VSIX during import and does not copy it or extract package files to disk. The library is capped at 3 MiB and 64 custom themes. A light and dark pair occupies one entry. Use System, Light, or Dark to choose the scheme after import.

At startup the host reads the bounded store and validates the selected entry before creating the hidden webview. The document bootstrap carries the selected entry and appearance preferences. The frontend resolves its tokens on the first render, while the full library is validated and fetched over IPC. The window is presented after the theme reaches the document.

## Rolling back the theme library

The launcher converts the schema 2 library on its first Appearance write. It saves a byte-for-byte copy as `rewrite-theme-v2.before-library.json` beside `rewrite-theme-v2.json`. To roll back to a launcher that reads schema 2, close Vesta, keep a separate copy of the schema 3 file, and restore the backup as `rewrite-theme-v2.json`. The backup reflects the library at migration time. Export themes created after migration before downgrading.

## Classic acceptance sample

The [Windows 2000 v2 example](windows-2000.vestatheme) uses a light palette, square corners, a classic bevel, and a rail that matches the board. Its CSS retains the exact classic bevel colours, gradient dialog titles, dotted focus rings, and other part styling. [Windows 2000 v1 CSS](windows-2000.css) demonstrates the stylesheet format. Regenerate both from the trusted workbench fixture with:

```sh
bun scripts/classic-theme.mjs
```

The generator only converts our trusted fixture scope to `:root`; it is **not** the untrusted-input validator. A focused test checks exact derivation so the fixture and both example files cannot silently drift. Native end-to-end acceptance remains a separate verification gate from generation or parser tests.
