import {
  Button, ColourPicker, ContextMenu, ContextMenuItem, ContextMenuSeparator, Dialog, IconButton,
  Menu, MenuItem, MenuSeparator, mergeElementProps, SegmentedControl, Select, Slider, Switch, Tab, TabList, TabPanel, Tabs, TextField, toast,
} from '@vesta/ui';
import type { JSX } from '@solidjs/web';
import { For, Show, createEffect, createMemo, createSignal, onCleanup, untrack } from 'solid-js';

import { preferredScheme } from '../../../app/preferences';
import { Icon } from '../../../components/icon';
import { fileDragActive, useNativeDropZone } from '../../../features/file-drop/zone';
import {
  appearanceSnapshot, authorThemePreview, authorThemesAvailable, duplicateTheme, exportTheme,
  importDroppedThemes, importVSCodeThemeChoice, keepThemePreview, makeThemeOwn, paintTheme, pickAuthorTheme, removeAuthorTheme, renameAuthorTheme,
  selectTheme, setThemeDraft, showThemeNow, shownAppearance, themeDraft, themeFileExtensions, tweakAuthorTheme, type ThemePackageChoices,
} from '../../../features/settings/author-themes';
import { builtinValues, customThemes, type AuthorTheme } from '../../../features/settings/author-theme-model';
import { drainSettings, flushSettings, refreshConfig, setting, themeConfigSelection, updateSetting } from '../../../features/settings/config';
import { fromOklch } from '../../../features/settings/theme-colors';
import { portableTheme } from '../../../features/settings/theme-export';
import { swapTheme } from '../../../features/settings/theme-swap';
import {
  lockedValues, presetUpdates, recipeValues, resolveThemeTokens, themeChanged, themeDefinition, themeFields, themeFrame, themePresets,
  themeSettings, weights, type SettingKey, type ThemeValues, type TweakKey,
} from '../../../features/settings/theme-model';
import { backgroundOf, coloursOf, paintStop, paletteOf, withColour, withPalette, type Paint } from '../../../features/settings/theme-paint';
import { lightColor, mixes, mixHues, paletteColors, type ThemePalette } from '../../../features/settings/theme-palette';
import { applyBaseTweaks, applyTweaks, cleanTweaks, hasTweaks, offeredSettings, type ThemeTweaks } from '../../../features/settings/theme-tweaks';
import { frameChoice, recipeFrame, solidFrame, themeModes, type FrameBars, type FrameLook, type Joint, type Rail, type Scheme, type ThemeModes, type ThemeRecipe } from '../../../features/settings/theme-roles';
import { recipeTokens, themeFromSettings } from '../../../features/settings/theme-runtime';
import { supportedWindowEffects, systemReducedTransparency } from '../../../features/settings/window-effects';
import { t } from '../../../localization';
import { hueTrack } from '../../../features/settings/theme-gradient';
import { SettingsSection, SettingRow } from '../../../components/setting-row';
import { LightsRow } from './move-lights';
import '../../../app/frame.css';
import './appearance.css';

type Source = AuthorTheme['source'] | 'builtin';

/** One theme on the shelf. Built-ins, imports and remixes are equals. */
interface ShelfTheme {
  id: string;
  name: string;
  source: Source;
  origin?: string;
  entry?: AuthorTheme;
}

interface Preview {
  tokens: Record<string, string>;
  scheme: Scheme;
  material: string;
  neutral: boolean;
  /** A built-in's own element styles (Turf), so its preview shows them too. */
  pack?: string;
}

/** The built-in setting each tweak writes. Texture is a v2 file role only. */
const tweakSettings: Partial<Record<TweakKey, keyof typeof themeFields>> = {
  finish: 'theme_style',
  corners: 'theme_corners',
  bevel: 'theme_bevel',
  border: 'theme_border_width',
  frameInset: 'theme_frame_inset',
  boardEdgeWidth: 'theme_board_edge',
  rail: 'theme_rail',
  translucency: 'theme_translucency',
  grain: 'theme_grain',
  weight: 'theme_weight',
};

const controlLabels: Record<ControlKey, string> = {
  hue: 'prefs.appearance.colour',
  gradient: 'prefs.appearance.gradient',
  mainColour: 'prefs.appearance.main-colour',
  colourful: 'prefs.appearance.colourful',
  variant: 'prefs.appearance.variant',
  rail: 'prefs.appearance.rail',
  sidebar: 'prefs.appearance.frame-sidebar',
  titlebar: 'prefs.appearance.frame-titlebar',
  joint: 'prefs.appearance.frame-joint',
  library: 'prefs.appearance.frame-library',
  frameInset: 'prefs.appearance.frame-inset',
  finish: 'prefs.appearance.finish',
  translucency: 'prefs.appearance.translucency',
  corners: 'prefs.appearance.corners',
  border: 'prefs.appearance.border',
  boardEdgeWidth: 'prefs.appearance.board-edge',
  weight: 'prefs.appearance.weight',
  bevel: 'prefs.appearance.bevel',
  texture: 'prefs.appearance.texture',
  grain: 'prefs.appearance.grain',
};

const paints: readonly Paint[] = ['frame', 'paper', 'ink', 'accent'];
const finishes = ['glass', 'frosted', 'flat'] as const;
const cornerChoices = ['square', 'soft', 'round'] as const;
const bevels = ['flat', 'soft', 'classic', 'pixel'] as const;
/** Named frames, by the strength of both bars. Anything else, or a clean edge, is Custom. */
const frameChoices = { solid: 100, open: 0 } as const;
const frameNames = ['solid', 'open', 'custom'] as const;
const frameName = (look: FrameLook) => Object.entries(frameChoices)
  .find(([, strength]) => strength === look.sidebar && strength === look.titlebar && look.joint === 'blend')?.[0] ?? 'custom';
const joints = ['blend', 'clean'] as const;
const textures = ['none', 'grain', 'tiles'] as const;

/* Plain stroke-2 corner glyphs. */
const cornerGlyphs: Record<(typeof cornerChoices)[number], string> = {
  square: 'M5 19V5h14',
  soft: 'M5 19v-9a5 5 0 0 1 5-5h9',
  round: 'M5 19A14 14 0 0 1 19 5',
};
function CornerGlyph(props: { corner: (typeof cornerChoices)[number] }) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"
      stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={cornerGlyphs[props.corner]} /></svg>
  );
}

const swatches: Record<Paint, string[]> = {
  frame: ['#0d1418', '#151320', '#1c1b1f', '#26233f', '#d4d0c8', '#e9eef2', '#f6f1e7'],
  paper: ['#111b20', '#1a1830', '#202024', '#2a2d34', '#f6fafb', '#ffffff', '#fbf6ee'],
  ink: ['#e6eef0', '#f2e9d6', '#ffffff', '#c8d0d8', '#16252b', '#000000', '#3a2f28'],
  accent: ['#1aa3b8', '#4f8cff', '#8b5cf6', '#e0559b', '#e9a23b', '#34a853', '#e5484d'],
};

const selectedId = () =>
  authorThemePreview()?.candidate.selected ?? shownAppearance()?.selected ?? setting('theme_id');

function shelfThemes(builtInOnly = false): ShelfTheme[] {
  const builtIns: ShelfTheme[] = themePresets.map((preset) => ({ id: preset.id, name: preset.name, source: 'builtin' }));
  if (builtInOnly) return builtIns;
  return [
    ...builtIns,
    ...customThemes(shownAppearance()).map((entry) => ({
      id: entry.id, name: entry.name, source: entry.source, origin: entry.origin, entry,
    })),
  ];
}

/** Built-ins and their copies keep their own settings; everything else is a file or a v2 recipe. */
const tunable = (entry: AuthorTheme | undefined) =>
  !entry || (entry.source === 'remix' && entry.contractVersion === 1 && !entry.css);

/**
 * Tokens a theme may leave unset. A preview scope sets them back to their defaults so it never
 * inherits the applied theme's frame, rail or bevel from the document root.
 */
const previewBase: Record<string, string> = {
  '--vesta-theme-frame-fill': 'initial',
  '--vesta-frame-veil': 'initial',
  '--vesta-frame-sidebar': '100',
  '--vesta-frame-titlebar': '100',
  '--vesta-frame-ramp': 'initial',
  '--vesta-frame-seam': 'initial',
  '--vesta-board-edge-width': '0px',
  '--vesta-color-titlebar': 'initial',
  '--vesta-color-rail': 'initial',
  '--vesta-color-rail-edge': 'initial',
  '--vesta-color-rail-ink': 'initial',
  '--vesta-color-frame-ink': 'initial',
  '--vesta-color-frame-ink-muted': 'initial',
  '--vesta-color-rail-ink-muted': 'initial',
  '--vesta-color-card': 'initial',
  '--vesta-color-selected': 'initial',
  '--vesta-color-selected-text': 'initial',
  '--vesta-color-rail-marker': 'initial',
  '--vesta-color-progress': 'initial',
  '--vesta-color-well-line': 'initial',
  '--vesta-color-placeholder-ink': 'initial',
  '--vesta-color-raised-ink': 'initial',
  '--vesta-frame-pattern-image': 'initial',
  '--vesta-edge-raised': '0 0 transparent',
  '--vesta-edge-sunken': '0 0 transparent',
  '--vesta-edge-surface': '0 0 transparent',
  '--vesta-edge-selected': 'initial',
  '--vesta-frame-edge': 'transparent',
  '--vesta-rail-fillet': 'initial',
  '--vesta-board-gutter-corners': 'initial',
};

function previewTokens(tokens: Record<string, string>): Record<string, string> {
  return { ...previewBase, ...tokens };
}

/**
 * The built-in values on screen. A theme that is still saving shows its values before the
 * settings catch up, so the page and the chosen tile change in the same frame as the app.
 */
function shownValues(): ThemeValues {
  const trial = authorThemePreview();
  if (trial) return trial.candidate.builtIn;
  const shown = shownAppearance();
  return shown && shown.selected !== themeConfigSelection() ? shown.builtIn : themeFromSettings();
}

/** A theme's look in the launcher's colour mode, or its only one, for the shelf. The applied theme shows live values. */
function previewOf(theme: ShelfTheme, live: boolean): Preview {
  const entry = theme.entry;
  if (entry?.recipe) {
    const recipe = applyTweaks(entry.recipe, entry.tweaks);
    const { modes } = themeModes(recipe);
    const scheme = modes === 'both' ? preferredScheme() : modes;
    return { tokens: previewTokens(recipeTokens(recipe, scheme)), scheme, material: recipe.finish ?? 'glass', neutral: false, pack: recipe.stylePack };
  }
  const base = entry?.base && applyBaseTweaks(entry.base, entry.tweaks, themeDefinition(entry.base.id).locks);
  const values = lockedValues(live && tunable(entry) ? shownValues() : base ?? builtinValues(appearanceSnapshot(), theme.id));
  const definition = themeDefinition(values.id);
  return {
    tokens: previewTokens(resolveThemeTokens(values)),
    scheme: entry?.css && values.mode !== 'system' ? (values.mode === 'light' ? 'light' : 'dark') : preferredScheme(),
    material: values.material,
    neutral: definition.accentChroma.dark === 0,
    pack: definition.stylePack,
  };
}

/** Snapshots are replaced on every save; a tile only restyles when its own look changed. */
function samePreview(a: Preview, b: Preview): boolean {
  if (a.scheme !== b.scheme || a.material !== b.material || a.neutral !== b.neutral || a.pack !== b.pack) return false;
  const keys = Object.keys(a.tokens);
  return keys.length === Object.keys(b.tokens).length && keys.every((key) => a.tokens[key] === b.tokens[key]);
}

function sourceLabel(theme: ShelfTheme): string {
  if (theme.source === 'remix') {
    const origin = shelfThemes().find((item) => item.id === theme.origin);
    return origin ? t('prefs.appearance.source-remix-from', { name: origin.name }) : t('prefs.appearance.source-remix');
  }
  return t(theme.source === 'builtin' ? 'prefs.appearance.source-builtin'
    : theme.source === 'vscode' ? 'prefs.appearance.source-vscode' : 'prefs.appearance.source-file');
}

/** A theme with v1 values as a v2 recipe. */
function recipeFromValues(values: ThemeValues, name: string, css = false): ThemeRecipe {
  const { type: _type, formatVersion: _version, name: _name, ...recipe } = portableTheme(values, name, css);
  return recipe;
}

/**
 * A small launcher drawn with the theme's real tokens on a shelf tile: frame, rail, titlebar and a
 * board with cards.
 */
const WINDOW_WIDTH = 960;

function Miniature(props: { preview: Preview }) {
  // The window is laid out at a real size, so radii, insets, edges and bevels use the theme's
  // own values, then scaled to fit. A preview is then exactly the applied look.
  // The scale lives on the window, not the scope: the scope's inline tokens are replaced
  // whenever the preview changes, which would drop it.
  let observer: ResizeObserver | undefined;
  let scaled: HTMLElement | undefined;
  onCleanup(() => observer?.disconnect());
  const fit = (element: HTMLElement) => {
    const scale = () => scaled?.style.setProperty('--mini-scale', String(element.clientWidth / WINDOW_WIDTH));
    observer = new ResizeObserver(scale);
    observer.observe(element);
    queueMicrotask(scale);
  };
  return (
    <span
      ref={fit}
      data-vesta="prefs-theme-preview"
      data-vesta-scheme={props.preview.scheme}
      data-vesta-accent={props.preview.neutral ? 'neutral' : 'hue'}
      data-material={props.preview.material}
      data-style-pack={props.preview.pack ?? 'none'}
      style={props.preview.tokens}
      aria-hidden="true"
    >
      <span ref={(element) => { scaled = element; }} data-part="window">
        <span data-part="titlebar"><i /></span>
        <span data-part="rail"><i data-account="" /><i data-current="" /><i /><i /></span>
        <span data-part="gutter" />
        <span data-part="board">
          <span data-part="head"><i /><b data-part="play"><i /></b></span>
          <span data-part="cards">
            <span data-part="card" data-art="1"><i /></span>
            <span data-part="card" data-art="2"><i /></span>
            <span data-part="card" data-art="3"><i /></span>
          </span>
        </span>
      </span>
    </span>
  );
}

const report = (error: unknown) =>
  toast.show({ tone: 'danger', title: t('prefs.appearance.theme-operation-failed'), description: String(error) });

/**
 * The shelf: every theme as an equal tile in the launcher's colour mode. Choosing a
 * tile applies it with an Undo toast. The welcome flow shows the built-ins only, without menus.
 */
/** The theme being renamed, from its tile's menu or the button beside its name. */
const [renaming, setRenaming] = createSignal<ShelfTheme | undefined>(undefined, { name: 'themeRename' });
const [name, setName] = createSignal('', { name: 'themeRenameValue' });
const startRename = (theme: ShelfTheme) => {
  setName(theme.name);
  setRenaming(theme);
};

export function ThemeShelf(props: { builtInOnly?: boolean; onAdd?: () => void; busy?: boolean }) {
  const [choosing, setChoosing] = createSignal(false, { name: 'themeChoosing' });
  const blocked = () => choosing() || !!props.busy;
  // Keep tiles enabled while a choice saves so the next pick can queue.
  const locked = () => !!props.busy;
  const themes = createMemo(() => shelfThemes(props.builtInOnly || !authorThemesAvailable), { name: 'shelfThemes' });

  let inFlight = false;
  let queued: string | undefined;
  const choose = async (id: string) => {
    if (props.busy) return;
    if (inFlight) {
      queued = id;
      return;
    }
    if (id === selectedId()) return;
    inFlight = true;
    setChoosing(true);
    let settle: (() => void) | undefined;
    try {
      if (authorThemesAvailable) {
        // Paint the theme first, then save it. A failed save drops the pending look.
        settle = await showThemeNow(id);
        await drainSettings();
        await selectTheme(id);
        await refreshConfig(true);
      } else {
        const preset = themePresets.find((item) => item.id === id);
        if (preset) await swapTheme(() => {
          for (const [key, value] of Object.entries(presetUpdates(preset.definition)))
            updateSetting(key as Parameters<typeof updateSetting>[0], value as never);
        });
        flushSettings();
      }
    } catch (reason) { report(reason); }
    finally {
      settle?.();
      const next = queued;
      queued = undefined;
      inFlight = false;
      setChoosing(false);
      if (next) void choose(next);
    }
  };
  const act = (operation: () => Promise<unknown>) => () => void keepThemePreview().then(operation).catch(report);
  const saveName = async () => {
    const entry = renaming();
    const next = name().trim();
    if (!entry || !next) return;
    try {
      await keepThemePreview();
      await renameAuthorTheme(entry.id, next);
      setRenaming(undefined);
    } catch (reason) { report(reason); }
  };

  const items = (theme: ShelfTheme, Item: typeof MenuItem | typeof ContextMenuItem, Separator: typeof MenuSeparator) => (
    <>
      <Show when={theme.source !== 'builtin'}>
        <Item disabled={blocked()} onSelect={() => startRename(theme)}>{t('prefs.appearance.rename-theme')}</Item>
      </Show>
      <Item disabled={blocked()} onSelect={act(() => duplicateTheme(theme.id))}>{t('prefs.appearance.duplicate-theme')}</Item>
      <Item disabled={blocked()} onSelect={act(() => exportTheme(theme.id))}>{t('prefs.appearance.export-theme')}</Item>
      <Show when={theme.source !== 'builtin'}>
        <Separator />
        <Item tone="danger" disabled={blocked()} onSelect={act(() => removeAuthorTheme(theme.id))}>{t('prefs.appearance.remove-theme')}</Item>
      </Show>
    </>
  );

  return (
    <>
      <ul data-vesta="prefs-themes" data-drop-active={fileDragActive() ? '' : undefined} aria-busy={choosing() ? 'true' : 'false'}>
        <For each={themes()} keyed={(theme) => theme.id}>
          {(theme) => {
            const selected = () => selectedId() === theme().id;
            const preview = createMemo(() => previewOf(theme(), selected()), { name: 'shelfTilePreview', equals: samePreview });
            const menus = () => !props.builtInOnly && authorThemesAvailable;
            const tile = (contextProps?: Record<string, unknown>) => (
              <button
                {...(contextProps ?? {})}
                type="button"
                data-vesta="prefs-theme"
                data-theme={theme().id}
                aria-pressed={selected() ? 'true' : 'false'}
                disabled={locked() && !selected()}
                onClick={() => void choose(theme().id)}
              >
                <span data-vesta="prefs-theme-frame">
                  <Miniature preview={preview()} />
                  <Show when={selected()}>
                    <span data-vesta="prefs-theme-check" aria-hidden="true">
                      <Icon name="icons/controls/check" size={11} />
                    </span>
                  </Show>
                </span>
                <span data-vesta="prefs-theme-caption">
                  <span data-vesta="prefs-theme-name">
                    <span>{theme().name}</span>
                    <Show when={theme().source !== 'builtin'}>
                      <span data-vesta="prefs-theme-source" role="img" aria-label={sourceLabel(theme())}>
                        <Show when={theme().source === 'vscode'} fallback={
                          <Show when={theme().source === 'file'} fallback={<Icon name="icons/content/palette" size={14} />}>
                            <Icon name="icons/content/file" size={14} />
                          </Show>
                        }>
                          <Icon name="icons/content/datapack" size={14} />
                        </Show>
                      </span>
                    </Show>
                  </span>
                </span>
              </button>
            );
            return (
              <li data-vesta="prefs-theme-item" data-selected={selected() ? '' : undefined}>
                <Show when={menus()} fallback={tile()}>
                  <ContextMenu trigger={(contextProps) => tile(contextProps as Record<string, unknown>)}>
                    {items(theme(), ContextMenuItem, ContextMenuSeparator)}
                  </ContextMenu>
                  <span data-vesta="prefs-theme-more">
                    <Menu
                      placement="bottom-end"
                      trigger={(triggerProps) => (
                        <IconButton
                          {...mergeElementProps(triggerProps, {})}
                          size="sm"
                          variant="ghost"
                          tooltip={false}
                          label={t('prefs.appearance.theme-options', { name: theme().name })}
                          icon={<Icon name="icons/controls/ellipsis-horizontal" />}
                        />
                      )}
                    >
                      {items(theme(), MenuItem, MenuSeparator)}
                    </Menu>
                  </span>
                </Show>
              </li>
            );
          }}
        </For>
      </ul>
      <Dialog
        closeLabel={t('nav.close')}
        size="sm"
        title={t('prefs.appearance.rename-theme')}
        open={!!renaming()}
        onOpenChange={(open) => { if (!open) setRenaming(undefined); }}
        footer={<>
          <Button variant="ghost" onClick={() => setRenaming(undefined)}>{t('common.cancel')}</Button>
          <Button disabled={!name().trim()} onClick={() => void saveName()}>{t('prefs.appearance.save-theme-name')}</Button>
        </>}
      >
        <form onSubmit={(event) => { event.preventDefault(); void saveName(); }}>
          <TextField label={t('prefs.appearance.theme-name')} value={name()} onChange={setName} maxlength={128} />
        </form>
      </Dialog>
    </>
  );
}

/** One control: a settings row with its label on the left, the control and its value on the right. */
function Knob(props: { label: string; value?: string; warning?: string; children: JSX.Element }) {
  return (
    <SettingRow label={props.label} description={props.warning} tone={props.warning ? 'warning' : undefined}>
      <div data-vesta="appearance-knob">
        {props.children}
        <Show when={props.value}><output>{props.value}</output></Show>
      </div>
    </SettingRow>
  );
}

/** A frame's controls, in order. The strengths and their joint belong to Custom. */
/* Library only first: it decides whether the strengths below apply. Where the bars meet is last,
   since it applies to both a custom frame and Library only. */
const frameKeys: ControlKey[] = ['library', 'rail', 'sidebar', 'titlebar', 'joint'];

const tabs = ['colour', 'frame', 'pages', 'details'] as const;
type TabName = (typeof tabs)[number];

/** Every control the page has. Themes offer some of them; a custom theme's tabs hold the rest. */
type ControlKey = SettingKey | 'mainColour' | 'colourful' | 'sidebar' | 'titlebar' | 'joint' | 'library';

export function AppearanceSettings(props: { dropElement: () => HTMLElement | undefined }) {
  let disposed = false;
  let root: HTMLElement | undefined;
  onCleanup(() => { disposed = true; });
  const [busy, setBusy] = createSignal(false, { name: 'appearanceBusy' });
  const [packages, setPackages] = createSignal<ThemePackageChoices[]>([], { name: 'themePackageChoices' });
  const [openPaint, setOpenPaint] = createSignal<Paint | number | undefined>(undefined, { name: 'appearanceOpenPaint' });
  const [exact, setExact] = createSignal(false, { name: 'appearanceExactColours' });

  // The theme the page shows: always the applied one, with a change being dragged on it.
  const current = createMemo<ShelfTheme>(() => {
    const id = selectedId();
    return shelfThemes().find((theme) => theme.id === id) ?? { id: 'vesta', name: 'Vesta', source: 'builtin' };
  }, { name: 'appearanceTheme' });
  const entry = () => current().entry;
  const custom = () => current().source === 'remix';
  /** Custom themes have every control in tabs. A VS Code theme says little about shape, so it has them too, colours aside. */
  const tabbed = () => custom() || current().source === 'vscode';
  const inPlace = () => tunable(entry());
  const values = shownValues;
  const definition = () => themeDefinition(values().id);
  const modes = createMemo<ThemeModes>(() => {
    const recipe = entry()?.recipe;
    if (recipe) return themeModes(recipe).modes;
    const mode = entry()?.base?.mode;
    return entry()?.css && (mode === 'light' || mode === 'dark') ? mode : 'both';
  }, { name: 'appearanceModes' });
  const scheme = (): Scheme => (modes() === 'both' ? preferredScheme() : (modes() as Scheme));

  /**
   * Personal tweaks (theme-tweaks.ts). Built-ins and their copies keep them in their own settings;
   * other themes keep them beside their file. What a theme locks is left out of the page.
   */
  const locks = createMemo<readonly string[]>(() => (inPlace() ? definition().locks
    : entry()?.recipe?.locks ?? (entry()?.base && themeDefinition(entry()!.base!.id).locks)) ?? [], { name: 'appearanceLocks' });
  const tweaks = (): ThemeTweaks => entry()?.tweaks ?? {};
  /** A CSS theme from a file: its base values with the person's tweaks. */
  const fileBase = () => {
    const own = entry()?.base;
    return own && !inPlace() ? applyBaseTweaks(own, tweaks(), locks()) : undefined;
  };
  // A custom theme that still has v1 values is painted as the recipe they make. Its colours are read
  // from a styled probe (theme-export.ts). Reading while a new theme is still unstyled forces a style
  // pass over the whole page, so after a switch the read waits until the theme has been painted.
  const recipeSource = createMemo(
    () => ({ values: custom() && !entry()?.recipe ? (inPlace() ? values() : fileBase()) : undefined, name: current().name, css: !inPlace() }),
    { name: 'appearanceRecipeSource', equals: (a, b) => a.name === b.name && JSON.stringify(a.values) === JSON.stringify(b.values) },
  );
  const readSource = (source: { values?: ThemeValues; name: string; css: boolean }) =>
    source.values ? recipeFromValues(source.values, source.name, source.css) : undefined;
  const [readRecipe, setReadRecipe] = createSignal(untrack(() => readSource(recipeSource())), { name: 'appearanceReadRecipe' });
  let firstRead = true;
  createEffect(recipeSource, (source) => {
    if (firstRead) { firstRead = false; return; }
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => setReadRecipe(readSource(source))); });
    return () => cancelAnimationFrame(frame);
  }, { name: 'appearanceReadColours' });
  /** What painting starts from. A painted theme keeps its tweaks apart, so Reset finds its own values. */
  const paintBase = createMemo<ThemeRecipe>(
    () => entry()?.recipe ?? readRecipe() ?? recipeFromValues(values(), current().name),
    { name: 'appearancePaintBase', lazy: true },
  );
  const colours = () => coloursOf(paintBase(), scheme());
  const canPaint = () => authorThemesAvailable && !busy();

  /** Live while dragging (the whole launcher shows it). The commit saves, then the draft goes. */
  const settleDraft = (part: 'recipe' | 'tweaks', value: unknown) => {
    const draft = untrack(themeDraft);
    if (!draft || draft[part] !== value) return;
    const rest = { ...draft, [part]: undefined };
    setThemeDraft(rest.recipe || rest.tweaks ? rest : undefined);
  };
  const draftOf = (id: string) => {
    const draft = untrack(themeDraft);
    return draft?.id === id ? draft : { id };
  };
  let chain: Promise<unknown> = Promise.resolve();
  const edit = (change: (recipe: ThemeRecipe) => ThemeRecipe, commit = true) => {
    void keepThemePreview();
    const { id } = untrack(current);
    const next = change(untrack(paintBase));
    setThemeDraft({ ...draftOf(id), recipe: next });
    if (!commit) return;
    chain = chain
      .then(keepThemePreview)
      .then(() => drainSettings())
      .then(() => paintTheme(id, next))
      .catch(report)
      .finally(() => settleDraft('recipe', next));
  };
  const paint = (key: Paint, hex: string, commit: boolean) => edit((recipe) => withColour(recipe, key, hex, untrack(scheme)), commit);
  const palette = createMemo(() => paletteOf(paintBase(), scheme()), { name: 'appearancePalette', lazy: true });
  const setPalette = (change: Partial<ThemePalette>, commit = true) =>
    edit((recipe) => withPalette(recipe, { ...untrack(palette), ...change }), commit);
  const write = <K extends keyof typeof themeFields>(key: K, value: unknown, commit = true) => {
    updateSetting(key, value as never);
    if (commit) flushSettings();
  };
  /** A personal tweak to the applied theme, never a copy. */
  const setTweak = (key: TweakKey, value: unknown, commit = true) => {
    if (untrack(inPlace)) {
      const field = tweakSettings[key];
      if (field) write(field, value, commit);
      return;
    }
    void keepThemePreview();
    const { id } = untrack(current);
    const next = cleanTweaks({ ...untrack(tweaks), [key]: value }, untrack(locks));
    setThemeDraft({ ...draftOf(id), tweaks: next });
    if (!commit) return;
    chain = chain
      .then(keepThemePreview)
      .then(() => drainSettings())
      .then(() => tweakAuthorTheme(id, next))
      .catch(report)
      .finally(() => settleDraft('tweaks', next));
  };

  /** A button that goes away after it is used hands its focus to the theme's name. */
  const focusTitle = () => {
    const title = root?.querySelector<HTMLElement>('[data-vesta="appearance-theme"] [data-vesta="settings-section-title"]');
    if (!title) return;
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
  };
  /** Reset also clears values saved when the theme still offered them. */
  const canReset = () => (current().source === 'builtin' ? themeChanged(values()) : hasTweaks(tweaks()));
  const reset = () => {
    const undoable = (undo: () => unknown) => toast.show({
      title: t('prefs.appearance.tuning-reset', { name: untrack(current).name }),
      duration: 8000,
      actions: [{ label: t('prefs.appearance.undo'), onClick: () => void Promise.resolve(undo()).catch(report) }],
    });
    focusTitle();
    if (untrack(current).source !== 'builtin') {
      const { id } = untrack(current);
      const previous = untrack(tweaks);
      chain = chain
        .then(keepThemePreview)
        .then(() => drainSettings())
        .then(() => tweakAuthorTheme(id, undefined))
        .then(() => undoable(() => tweakAuthorTheme(id, previous)))
        .catch(report);
      return;
    }
    const previous = themeSettings(untrack(values));
    delete previous.theme;
    const apply = (updates: Record<string, unknown>) => {
      for (const [key, value] of Object.entries(updates)) updateSetting(key as Parameters<typeof updateSetting>[0], value as never);
      flushSettings();
    };
    apply(presetUpdates(untrack(definition)));
    undoable(() => apply(previous));
  };
  const makeOwn = async () => {
    if (busy()) return;
    setBusy(true);
    try {
      await keepThemePreview();
      await drainSettings();
      await makeThemeOwn(untrack(current).id);
      await refreshConfig(true);
      if (!disposed) focusTitle();
    } catch (reason) { report(reason); }
    finally { if (!disposed) setBusy(false); }
  };

  const recipe = createMemo(() => {
    const own = entry()?.recipe;
    return own && applyTweaks(own, tweaks());
  }, { name: 'appearanceRecipe' });
  // Values each control shows: a built-in's own settings, a CSS theme's base, or the v2 recipe.
  const tuned = (): ThemeValues | undefined => (inPlace() ? lockedValues(values())
    : recipe()?.base ? recipeValues(recipe()!) : fileBase());
  const shape = () => recipe()?.shape ?? {};
  const finish = () => tuned()?.material ?? recipe()?.finish ?? 'glass';
  const corners = () => {
    const own = tuned();
    if (!own) return shape().corners ?? 'soft';
    if (own.corners !== 'auto') return own.corners;
    const radius = themeDefinition(own.id).radius;
    return radius < 0.5 ? 'square' : radius > 1 ? 'round' : 'soft';
  };
  const frame = createMemo<FrameLook>(() => {
    const own = tuned();
    return own ? themeFrame(own, themeDefinition(own.id)) : recipeFrame(recipe() ?? {});
  }, { name: 'appearanceFrame', equals: (a, b) => JSON.stringify(a) === JSON.stringify(b) });
  const effects = supportedWindowEffects;
  const effect = () => (effects().includes(setting('theme_window_effect') as never) ? setting('theme_window_effect') : 'none');
  const frameHasBackground = () => {
    const own = recipe() ? undefined : tuned();
    return own ? themeDefinition(own.id).background !== 'none' && own.gradient : !!backgroundOf(recipe()!, scheme());
  };
  /** Whether a see-through frame would look different: something is behind it, or its bars have their own colours. */
  const frameShows = () => frameHasBackground() || effect() !== 'none' || !!recipe()?.roles?.titlebar || !!recipe()?.roles?.rail;
  /** Strengths keep the joint the person or the file chose. A joint keeps the strengths shown. */
  const setFrame = (bars: FrameBars, commit = true) => {
    const chosen: Rail | 'auto' | 'titlebar' | undefined = untrack(() => tuned()?.rail ?? shape().rail);
    const joint = typeof chosen === 'object' ? chosen.joint : undefined;
    const { sidebar, titlebar } = untrack(frame);
    // Strengths are never Library only, whatever the file underneath chose.
    const library = typeof chosen === 'object' && chosen.library ? { library: false } : {};
    setTweak('rail', { sidebar, titlebar, ...(joint ? { joint } : {}), ...library, ...bars } satisfies FrameBars, commit);
  };
  /** Custom stays chosen while its strengths pass through a named frame. */
  const [customFrame, setCustomFrame] = createSignal<string | undefined>(undefined, { name: 'appearanceCustomFrame' });
  const shownFrame = () => (customFrame() === current().id ? 'custom' : frameName(frame()));
  const tuneFrame = (bars: FrameBars, commit = true) => {
    setCustomFrame(untrack(current).id);
    setFrame(bars, commit);
  };
  const pickFrame = (name: string) => {
    if (name === 'custom') return setCustomFrame(untrack(current).id);
    setCustomFrame(undefined);
    const strength = frameChoices[name as keyof typeof frameChoices];
    setFrame({ sidebar: strength, titlebar: strength, joint: 'blend' });
  };
  let frameBeforeLibrary: FrameBars | undefined;
  const setLibrary = (on: boolean) => {
    const { library, sidebar, titlebar, joint } = untrack(frame);
    if (on && !library) frameBeforeLibrary = { sidebar, titlebar, joint, library: false };
    // Turned on, the frame stays as it was shown, solid: both bars on, meeting the same way.
    setTweak('rail', on ? frameChoice({ ...solidFrame, joint, library: true }) : frameBeforeLibrary ?? 'solid');
  };
  /** Library only: each bar on (the frame colour) or off (painted like the page), and how they meet. */
  const setLibraryFrame = (change: Partial<Pick<FrameLook, 'sidebar' | 'titlebar' | 'joint'>>) => {
    const { sidebar, titlebar, joint } = { ...untrack(frame), ...change };
    setTweak('rail', frameChoice({ ...solidFrame, sidebar, titlebar, joint, library: true }));
  };
  const setJoint = (joint: Joint) => {
    if (untrack(frame).library) setLibraryFrame({ joint });
    else tuneFrame({ joint });
  };
  const BarSwitch = (own: { name: 'sidebar' | 'titlebar' }) => (
    <Knob label={label(own.name)}>
      <Switch size="sm" aria-label={label(own.name)} disabled={tuneOff()} checked={frame()[own.name] !== 0} onChange={(on) => setLibraryFrame({ [own.name]: on ? 100 : 0 })} />
    </Knob>
  );
  const tuneOff = () => !inPlace() && !canPaint();

  const label = (key: ControlKey): string => t(((inPlace() && definition().labels?.[key as SettingKey]) || controlLabels[key]) as never);
  const Range = (own: { name: ControlKey; max: number; step?: number; unit: string; value: number; track?: string; set: (value: number, commit: boolean) => void }) => (
    <Knob label={label(own.name)} value={own.track ? undefined : `${own.value}${own.unit}`}>
      <Slider
        showValue={false}
        size="sm"
        aria-label={label(own.name)}
        min={0}
        max={own.max}
        step={own.step ?? 1}
        disabled={tuneOff()}
        value={[own.value]}
        onChange={([next]) => own.set(next!, false)}
        onChangeEnd={([next]) => own.set(next!, true)}
        style={own.track ? { '--slider-track-bg': own.track, '--slider-fill-bg': 'transparent' } : undefined}
      />
    </Knob>
  );
  const Choice = (own: { name: ControlKey; value: string; options: { value: string; label: string; icon?: JSX.Element }[]; iconOnly?: boolean; set: (value: string) => void }) => (
    <Knob label={label(own.name)}>
      <SegmentedControl size="sm" iconOnly={own.iconOnly} aria-label={label(own.name)} disabled={tuneOff()} value={own.value} onChange={(next) => own.set(next)} options={own.options} />
    </Knob>
  );
  const named = (prefix: string, names: readonly string[]) =>
    names.map((value) => ({ value, label: t(`prefs.appearance.${prefix}-${value}` as never) }));

  const hues = () => hueTrack(scheme() === 'dark' ? '#000000' : '#ffffff');
  /** The accent from grey to as colourful as it gets. */
  const strengths = () => `linear-gradient(90deg, ${[0, 50, 100].map((colour) => fromOklch([scheme() === 'dark' ? 0.62 : 0.76, colour * 0.0014, palette().hue])).join(', ')})`;
  const controls: Record<ControlKey, () => JSX.Element> = {
    mainColour: () => <Range name="mainColour" track={hues()} max={359} unit="°" value={palette().hue} set={(next, commit) => setPalette({ hue: next }, commit)} />,
    colourful: () => <Range name="colourful" track={strengths()} max={100} unit="%" value={palette().colour} set={(next, commit) => setPalette({ colour: next }, commit)} />,
    hue: () => (
      <Show
        when={definition().hues}
        fallback={<Range name="hue" track={hues()} max={359} unit="°" value={Math.round(values().hue) % 360} set={(next, commit) => write('theme_primary_hue', next, commit)} />}
      >
        {(ready) => (
          <Knob label={label('hue')}>
            <div data-vesta="appearance-hues" role="group" aria-label={label('hue')}>
              <For each={ready()}>
                {(choice) => (
                  <button
                    type="button"
                    data-vesta="appearance-hue"
                    aria-label={t(choice.label as never)}
                    aria-pressed={values().hue === choice.hue ? 'true' : 'false'}
                    disabled={tuneOff()}
                    style={{ '--hue-colour': fromOklch([0.7, 0.16, choice.hue]) }}
                    onClick={() => write('theme_primary_hue', choice.hue)}
                  />
                )}
              </For>
            </div>
          </Knob>
        )}
      </Show>
    ),
    gradient: () => (
      <Knob label={label('gradient')}>
        <Switch size="sm" aria-label={label('gradient')} disabled={tuneOff()} checked={values().gradient} onChange={(on) => write('theme_gradient_enabled', on)} />
      </Knob>
    ),
    variant: () => (
      <Choice
        name="variant"
        value={definition().variants?.find((choice) => choice.id === values().variant)?.id ?? 'auto'}
        options={(definition().variants ?? []).map((choice) => ({ value: choice.id, label: t(choice.label as never) }))}
        set={(next) => write('theme_variant', next)}
      />
    ),
    rail: () => <Choice name="rail" value={shownFrame()} options={named('frame', frameNames)} set={pickFrame} />,
    library: () => (
      <Knob label={label('library')}>
        <Switch size="sm" aria-label={label('library')} disabled={tuneOff()} checked={frame().library} onChange={setLibrary} />
      </Knob>
    ),
    // A row can stay in place while Library only turns on or off (a custom theme's tabs), so the
    // switch or the slider is chosen in the row, not when it is made.
    sidebar: () => (
      <Show when={frame().library} fallback={<Range name="sidebar" max={100} step={5} unit="%" value={frame().sidebar} set={(next, commit) => tuneFrame({ sidebar: next }, commit)} />}>
        <BarSwitch name="sidebar" />
      </Show>
    ),
    titlebar: () => (
      <Show when={frame().library} fallback={<Range name="titlebar" max={100} step={5} unit="%" value={frame().titlebar} set={(next, commit) => tuneFrame({ titlebar: next }, commit)} />}>
        <BarSwitch name="titlebar" />
      </Show>
    ),
    joint: () => <Choice name="joint" value={frame().joint} options={named('frame', joints)} set={(next) => setJoint(next as Joint)} />,
    frameInset: () => <Range name="frameInset" max={32} unit="px" value={tuned()?.frameInset ?? shape().frameInset ?? 16} set={(next, commit) => setTweak('frameInset', next, commit)} />,
    finish: () => <Choice name="finish" value={finish()} options={named('style', finishes)} set={(next) => setTweak('finish', next)} />,
    translucency: () => <Range name="translucency" max={100} unit="%" value={tuned()?.translucency ?? recipe()?.translucency ?? (finish() === 'frosted' ? 90 : 100)} set={(next, commit) => setTweak('translucency', next, commit)} />,
    corners: () => (
      <Choice
        name="corners"
        iconOnly
        value={corners()}
        options={cornerChoices.map((value) => ({ value, label: t(`prefs.appearance.corners-${value}`), icon: <CornerGlyph corner={value} /> }))}
        set={(next) => setTweak('corners', next)}
      />
    ),
    border: () => <Range name="border" max={inPlace() ? 6 : 3} step={0.5} unit="px" value={tuned()?.borderWidth ?? shape().border ?? 1} set={(next, commit) => setTweak('border', next, commit)} />,
    boardEdgeWidth: () => <Range name="boardEdgeWidth" max={3} unit="px" value={tuned()?.boardEdgeWidth ?? shape().boardEdgeWidth ?? 1} set={(next, commit) => setTweak('boardEdgeWidth', next, commit)} />,
    weight: () => <Choice name="weight" value={tuned()?.weight ?? recipe()?.weight ?? 'regular'} options={named('weight', weights)} set={(next) => setTweak('weight', next)} />,
    bevel: () => (
      <Choice
        name="bevel"
        value={tuned()?.bevel ?? shape().bevel ?? 'soft'}
        options={[...(inPlace() || recipe()?.base ? [{ value: 'auto', label: t('prefs.appearance.default-choice') }] : []), ...named('bevel', bevels)]}
        set={(next) => setTweak('bevel', next === 'auto' && !inPlace() ? undefined : next)}
      />
    ),
    texture: () => <Choice name="texture" value={recipe()?.roles?.['frame-pattern'] ?? 'none'} options={named('texture', textures)} set={(next) => setTweak('texture', next)} />,
    grain: () => <Range name="grain" max={100} unit="%" value={tuned()?.grain ?? recipe()?.grain ?? 0} set={(next, commit) => setTweak('grain', next, commit)} />,
  };
  /** Whether a control does something for this theme. */
  const applies = (key: ControlKey): boolean => {
    if (locks().includes(frameKeys.includes(key) ? 'rail' : key)) return false;
    switch (key) {
      case 'hue': return inPlace() && definition().hueAdjustable;
      case 'gradient': return inPlace() && definition().settings.includes('gradient');
      case 'variant': return inPlace() && !!definition().variants;
      // A frame over one plain colour looks the same at any strength.
      case 'rail': return !frame().library && (current().source !== 'vscode' || frameShows());
      // Library only: the bars are switches, and where they meet needs both of them.
      case 'sidebar': case 'titlebar': return frame().library || (shownFrame() === 'custom' && applies('rail'));
      case 'joint': return frame().library ? frame().sidebar !== 0 && frame().titlebar !== 0 : shownFrame() === 'custom' && applies('rail');
      case 'library': return frame().library || frameHasBackground();
      case 'weight': return inPlace() || !!recipe();
      case 'translucency': return (inPlace() || !!recipe()) && finish() !== 'flat';
      // A copy of a built-in has the built-in's grain. Other files have a texture.
      case 'grain': return (inPlace() || recipe()?.grain !== undefined) && finish() !== 'flat';
      case 'texture': return !!recipe() && recipe()!.grain === undefined;
      default: return true;
    }
  };
  /** The few settings the theme offers (ThemeDefinition.settings, or what a file declares). */
  const offered = createMemo<readonly ControlKey[]>(() => {
    if (tabbed()) return [];
    const own = entry()?.base;
    const list: readonly SettingKey[] = inPlace() ? definition().settings
      : offeredSettings(entry()!.recipe ?? {
          locks: locks(),
          shape: { rail: own?.rail === 'auto' ? undefined : own?.rail, corners: own?.corners === 'auto' ? undefined : own?.corners },
        });
    return list.flatMap((key): ControlKey[] => (key === 'rail' ? frameKeys : [key])).filter(applies);
  }, { name: 'appearanceOffered', equals: (a, b) => a.join() === b.join() });
  const tabControls = (tab: TabName): ControlKey[] => ({
    // Aurora's variants are skies; Turf's are its titlebar's edge.
    colour: definition().fixedHues ? ['variant' as const] : [],
    frame: [...frameKeys, 'frameInset', ...(definition().fixedHues ? [] : ['variant' as const])],
    pages: ['finish', 'translucency', 'corners', 'border', 'boardEdgeWidth'],
    details: ['weight', 'bevel', 'texture', 'grain'],
  } satisfies Record<TabName, ControlKey[]>)[tab].filter(applies);
  const shownTabs = createMemo(() => (tabbed() ? tabs.filter((tab) => (tab === 'colour' ? custom() : tabControls(tab).length)) : []), {
    name: 'appearanceTabs', equals: (a, b) => a.join() === b.join(),
  });

  const run = async (operation: () => Promise<ThemePackageChoices[] | undefined>) => {
    if (busy()) return;
    setBusy(true);
    try {
      await keepThemePreview();
      await drainSettings();
      const choices = await operation();
      if (choices && !disposed) setPackages(choices);
    } catch (reason) {
      if (!disposed) toast.show({ tone: 'danger', title: t('prefs.appearance.import-failed'), description: String(reason) });
    } finally {
      if (!disposed) setBusy(false);
    }
  };
  const add = () => void run(pickAuthorTheme);
  useNativeDropZone({
    element: () => props.dropElement(),
    accept: 'files',
    extensions: themeFileExtensions.map((ext) => `.${ext}`),
    disabled: busy,
    hint: () => t('prefs.appearance.drop-theme'),
    drop: (paths) => void run(() => importDroppedThemes(paths)),
  });

  const pickerLabels = () => ({
    hexLabel: t('prefs.appearance.paint-hex'),
    shadeLabel: t('prefs.appearance.paint-shade'),
    hueLabel: t('prefs.appearance.paint-hue'),
  });
  /** What each mix makes of the main colour: two of its lights and its accent. */
  const mixDots = (mix: ThemePalette['mix']) => {
    const { hue, colour } = palette();
    const light = (index: 1 | 2) => lightColor(mixHues(hue, mix).lights[index], colour, scheme(), index);
    return [light(2), light(1), paletteColors({ hue, colour, mix }, scheme()).accent];
  };
  /** The colours of a custom theme: the palette, its lights, and its exact colours on request. */
  const colourControls = () => (
    <>
      {controls.mainColour()}
      {controls.colourful()}
      <Knob label={t('prefs.appearance.goes-with')}>
        <div data-vesta="appearance-mixes" role="group" aria-label={t('prefs.appearance.goes-with')}>
          <For each={mixes}>
            {(mix) => (
              <button
                type="button"
                data-vesta="appearance-mix"
                aria-pressed={paintBase().palette?.mix === mix ? 'true' : 'false'}
                disabled={tuneOff()}
                onClick={() => setPalette({ mix })}
              >
                <span aria-hidden="true">
                  <For each={mixDots(mix)} keyed={false}>{(color) => <i style={{ '--mix-colour': color() }} />}</For>
                </span>
                {t(`prefs.appearance.mix-${mix}`)}
              </button>
            )}
          </For>
        </div>
      </Knob>
      <LightsRow recipe={paintBase()} scheme={scheme()} edit={edit} disabled={!canPaint()} />
      <button type="button" data-vesta="appearance-exact" aria-expanded={exact() ? 'true' : 'false'} onClick={() => setExact((open) => !open)}>
        {t('prefs.appearance.exact-colours')}
        <Icon name="icons/controls/chevron-down" size={14} />
      </button>
      <Show when={exact()}>
      <div data-vesta="appearance-wells">
        <For each={paints}>
          {(key) => (
            <ColourPicker
              label={t(`prefs.appearance.paint-${key}`)}
              value={colours()[key]}
              presets={swatches[key]}
              helper={t(`prefs.appearance.paint-${key}-help`)}
              disabled={!canPaint()}
              open={openPaint() === key}
              onOpenChange={(open) => setOpenPaint(open ? key : undefined)}
              onChange={(hex) => paint(key, hex, false)}
              onCommit={(hex) => paint(key, hex, true)}
              {...(current().origin ? {
                onReset: () => {
                  const origin = shelfThemes().find((item) => item.id === current().origin);
                  if (!origin) return;
                  const source = origin.entry?.recipe ?? recipeFromValues(origin.entry?.base ?? builtinValues(appearanceSnapshot(), origin.id), origin.name);
                  paint(key, coloursOf(source, scheme())[key], true);
                },
              } : {})}
              resetLabel={t('prefs.appearance.paint-reset')}
              {...pickerLabels()}
              placement="top"
            />
          )}
        </For>
        {/* A background of its own (older themes and copies of built-ins with one). */}
        <For each={backgroundOf(paintBase(), scheme())?.stops ?? []} keyed={false}>
          {(stop, index) => (
            <ColourPicker
              label={t('prefs.appearance.paint-background', { number: index + 1 })}
              value={stop()}
              disabled={!canPaint()}
              open={openPaint() === index}
              onOpenChange={(open) => setOpenPaint(open ? index : undefined)}
              onChange={(hex) => edit((recipe) => paintStop(recipe, index, hex, untrack(scheme)), false)}
              onCommit={(hex) => edit((recipe) => paintStop(recipe, index, hex, untrack(scheme)))}
              {...pickerLabels()}
              placement="top"
            />
          )}
        </For>
      </div>
      </Show>
    </>
  );

  return (
    <div data-vesta="appearance" ref={(element) => { root = element; }}>
      <section data-vesta="appearance-shelf" aria-labelledby="appearance-shelf-title">
        <header data-vesta="appearance-shelf-head">
          <h3 id="appearance-shelf-title">{t('prefs.appearance.themes')}</h3>
          <div data-vesta="appearance-shelf-actions">
            <Show when={authorThemesAvailable}>
              <Button size="sm" variant="ghost" icon={<Icon name="icons/actions/add" />} disabled={busy()} onClick={add}>
                {t('prefs.appearance.add')}
              </Button>
            </Show>
            <SegmentedControl
              size="sm"
              iconOnly
              aria-label={t('prefs.appearance.color-mode')}
              value={setting('theme')}
              onChange={(value) => void keepThemePreview().then(() => updateSetting('theme', value as never))}
              options={[
                { value: 'system', label: t('prefs.appearance.mode-system'), icon: <Icon name="icons/content/monitor" /> },
                { value: 'light', label: t('prefs.appearance.mode-light'), icon: <Icon name="icons/status/sun" /> },
                { value: 'dark', label: t('prefs.appearance.mode-dark'), icon: <Icon name="icons/status/moon" /> },
              ]}
            />
          </div>
        </header>
        <ThemeShelf busy={busy()} onAdd={add} />
      </section>

      {/* A package with several themes asks which one, a package at a time. */}
      <Dialog
        size="sm"
        closeLabel={t('nav.close')}
        title={t('prefs.appearance.choose-package-theme')}
        description={packages()[0]?.filename}
        open={packages().length > 0}
        onOpenChange={(open) => { if (!open) setPackages((left) => left.slice(1)); }}
      >
        <ul data-vesta="theme-package-choices" aria-label={t('prefs.appearance.choose-package-theme')}>
          <For each={packages()[0]?.themes ?? []}>
            {(theme) => (
              <li>
                <Button variant="outline" disabled={busy()} onClick={() => {
                  void run(async () => {
                    await importVSCodeThemeChoice(theme);
                    return untrack(packages).slice(1);
                  });
                }}>
                  {theme.name}
                </Button>
              </li>
            )}
          </For>
        </ul>
      </Dialog>

      {/* The chosen theme: its own few settings, or the tabs of a custom one. The launcher itself is
          the preview. Keyed on the theme, so another theme never keeps this one's tab or open control. */}
      <div data-vesta="appearance-lower">
      <div data-vesta="appearance-theme">
        <SettingsSection
          title={current().name}
          description={modes() === 'both' ? sourceLabel(current()) : t(`prefs.appearance.only-${modes()}` as never, { name: sourceLabel(current()) })}
          open={tabbed() || offered().length > 0}
          actions={<>
            <Show when={canReset()}>
              <Button size="sm" variant="ghost" disabled={tuneOff()} onClick={reset}>{t('prefs.appearance.reset-tuning')}</Button>
            </Show>
            <Show when={authorThemesAvailable}>
              <Show
                when={custom()}
                fallback={<IconButton size="sm" variant="outline" disabled={busy()} label={t('prefs.appearance.make-own')} icon={<Icon name="icons/actions/duplicate" />} onClick={() => void makeOwn()} />}
              >
                <IconButton size="sm" variant="outline" disabled={busy()} label={t('prefs.appearance.rename-theme')} icon={<Icon name="icons/actions/edit" />} onClick={() => startRename(untrack(current))} />
              </Show>
            </Show>
          </>}
        >
          <Show when={current().id} keyed>
            <div data-vesta="appearance-controls">
              <Show when={tabbed()} fallback={<For each={offered()}>{(key) => controls[key]()}</For>}>
                <Tabs size="sm" defaultValue={untrack(shownTabs)[0]}>
                  <TabList aria-label={current().name}>
                    <For each={shownTabs()}>{(tab) => <Tab value={tab}>{t(`prefs.appearance.tab-${tab}`)}</Tab>}</For>
                  </TabList>
                  <For each={shownTabs()}>
                    {(tab) => (
                      <TabPanel value={tab}>
                        <For each={tabControls(tab)}>{(key) => controls[key]()}</For>
                        <Show when={tab === 'colour'}>{colourControls()}</Show>
                      </TabPanel>
                    )}
                  </For>
                </Tabs>
              </Show>
            </div>
          </Show>
        </SettingsSection>
      </div>

      {/* The window effect belongs to the launcher, not to a theme: switching themes keeps it,
          Reset leaves it alone and no theme can lock it. */}
      <SettingsSection title={t('prefs.appearance.window')}>
        <Knob
          label={t('prefs.appearance.window-effect')}
          warning={effect() !== 'none' && systemReducedTransparency() ? t('prefs.appearance.system-transparency') : undefined}
        >
          <Select
            size="sm"
            class="appearance-select"
            aria-label={t('prefs.appearance.window-effect')}
            value={effect()}
            onChange={(value) => updateSetting('theme_window_effect', value)}
            options={effects().map((option) => ({
              value: option,
              label: t(`prefs.appearance.effect-${option.replaceAll('_', '-')}` as never),
            }))}
          />
        </Knob>
        <Show when={effect() !== 'none'}>
          <Knob label={t('prefs.appearance.window-effect-strength')} value={`${setting('theme_window_effect_strength')}%`}>
            <Slider
              showValue={false}
              size="sm"
              aria-label={t('prefs.appearance.window-effect-strength')}
              min={0}
              max={100}
              step={5}
              value={[setting('theme_window_effect_strength')]}
              onChange={([value]) => updateSetting('theme_window_effect_strength', value!)}
              onChangeEnd={flushSettings}
            />
          </Knob>
        </Show>
      </SettingsSection>
      </div>
    </div>
  );
}
