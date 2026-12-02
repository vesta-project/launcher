import {
  Button, ColourPicker, ContextMenu, ContextMenuItem, ContextMenuSeparator, Dialog, IconButton,
  Menu, MenuItem, MenuSeparator, mergeElementProps, SegmentedControl, Select, Slider, Switch, TextField, toast,
} from '@vesta/ui';
import type { JSX } from '@solidjs/web';
import { For, Show, createEffect, createMemo, createSignal, onCleanup, untrack } from 'solid-js';

import { preferredScheme } from '../../../app/preferences';
import { Icon } from '../../../components/icon';
import { fileDragActive, useNativeDropZone } from '../../../features/file-drop/zone';
import {
  appearanceSnapshot, authorThemePreview, authorThemesAvailable, duplicateTheme, exportTheme,
  importDroppedThemes, importVSCodeThemeChoice, paintTheme, pickAuthorTheme, removeAuthorTheme, renameAuthorTheme,
  selectTheme, showThemeNow, shownAppearance, themeFileExtensions, tweakAuthorTheme, type ThemePackageChoices,
} from '../../../features/settings/author-themes';
import { builtinValues, customThemes, type AuthorTheme } from '../../../features/settings/author-theme-model';
import { drainSettings, flushSettings, refreshConfig, setting, themeConfigSelection, updateSetting } from '../../../features/settings/config';
import { portableTheme } from '../../../features/settings/theme-export';
import {
  cornerRadius, lockedValues, presetUpdates, resolveThemeTokens, themeDefinition, themeFields, themeFrame, themePresets, themeSettings,
  type ThemeExtra, type ThemeValues, type TweakKey,
} from '../../../features/settings/theme-model';
import { applyBaseTweaks, applyTweaks, cleanTweaks, hasTweaks, type ThemeTweaks } from '../../../features/settings/theme-tweaks';
import { recipeFrame, themeModes, type FrameBars, type FrameLook, type Joint, type Rail, type Scheme, type ThemeColors, type ThemeModes, type ThemeRecipe } from '../../../features/settings/theme-roles';
import { recipeTokens, themeFromSettings } from '../../../features/settings/theme-runtime';
import { supportedWindowEffects } from '../../../features/settings/window-effects';
import { t } from '../../../localization';
import { adaptBackground, cleanBackground, settleStop, type ThemeBackground } from '../../../features/settings/theme-gradient';
import { SettingsSection, SettingRow } from '../../../components/setting-row';
import { BackgroundDesignSwitch, GradientBuilder } from './gradient-builder';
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

/** The built-in setting each Fine tune tweak writes. Texture is a v2 file role only. */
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

const paints = ['frame', 'paper', 'ink', 'accent'] as const;
type Paint = (typeof paints)[number];
const finishes = ['glass', 'frosted', 'flat'] as const;
const cornerChoices = ['square', 'soft', 'round'] as const;
const bevels = ['flat', 'soft', 'classic', 'pixel'] as const;
/** Named frame strengths (sidebar, titlebar). Library only is a choice of its own. */
const frameChoices = {
  solid: [100, 100],
  soft: [55, 55],
  titlebar: [15, 100],
  sidebar: [100, 0],
  open: [0, 0],
} as const;
const frameName = (look: FrameLook) => (look.library ? 'library'
  : Object.entries(frameChoices).find(([, [sidebar, titlebar]]) => sidebar === look.sidebar && titlebar === look.titlebar)?.[0] ?? 'custom');
const joints = ['blend', 'clean'] as const;
const textures = ['none', 'grain', 'tiles'] as const;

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
    ...customThemes(appearanceSnapshot()).map((entry) => ({
      id: entry.id, name: entry.name, source: entry.source, origin: entry.origin, entry,
    })),
  ];
}

/** Built-ins and remixes of built-ins keep their own fine tune; everything else is a v2 recipe. */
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
 * settings catch up, so the studio and the chosen tile change in the same frame as the app.
 */
function shownValues(): ThemeValues {
  const trial = authorThemePreview();
  if (trial) return trial.candidate.builtIn;
  const shown = shownAppearance();
  return shown && shown.selected !== themeConfigSelection() ? shown.builtIn : themeFromSettings();
}

/** A theme's look in its own default mode, for the shelf. The applied theme shows live values. */
function previewOf(theme: ShelfTheme, live: boolean): Preview {
  const entry = theme.entry;
  if (entry?.recipe) {
    const recipe = applyTweaks(entry.recipe, entry.tweaks);
    const { defaultMode } = themeModes(recipe);
    return { tokens: previewTokens(recipeTokens(recipe, defaultMode)), scheme: defaultMode, material: recipe.finish ?? 'glass', neutral: false, pack: recipe.stylePack };
  }
  const base = entry?.base && applyBaseTweaks(entry.base, entry.tweaks, themeDefinition(entry.base.id).locks);
  const values = lockedValues(live && tunable(entry) ? shownValues() : base ?? builtinValues(appearanceSnapshot(), theme.id));
  const preset = themePresets.find((item) => item.id === theme.id);
  const definition = themeDefinition(values.id);
  return {
    tokens: previewTokens(resolveThemeTokens(values)),
    scheme: preset?.defaultMode ?? (values.mode === 'light' ? 'light' : 'dark'),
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

/** The v1 theme as a v2 recipe, keeping its fine tune. Painting it makes a "My ..." copy. */
function recipeFromValues(values: ThemeValues, name: string): ThemeRecipe {
  const { type: _type, formatVersion: _version, name: _name, ...recipe } = portableTheme(values, name, false);
  return {
    ...recipe,
    shape: {
      ...recipe.shape,
      frameInset: values.frameInset,
      boardEdgeWidth: values.boardEdgeWidth,
      ...(values.corners in cornerRadius ? { corners: values.corners as keyof typeof cornerRadius } : {}),
      ...(bevels.includes(values.bevel as never) ? { bevel: values.bevel as (typeof bevels)[number] } : {}),
    },
  };
}

function variantKey(recipe: ThemeRecipe, scheme: Scheme): Scheme {
  const { modes } = themeModes(recipe);
  return modes === 'both' ? scheme : modes;
}

function coloursOf(recipe: ThemeRecipe, scheme: Scheme): ThemeColors {
  return { ...recipe.colors, ...recipe[variantKey(recipe, scheme)]?.colors };
}

function withColour(recipe: ThemeRecipe, paint: Paint, hex: string, scheme: Scheme): ThemeRecipe {
  const key = variantKey(recipe, scheme);
  const variant = recipe[key];
  const painted: ThemeRecipe = variant?.colors && paint in variant.colors
    ? { ...recipe, [key]: { ...variant, colors: { ...variant.colors, [paint]: hex } } }
    : { ...recipe, colors: { ...recipe.colors, [paint]: hex } };
  // A new frame colour carries the gradient with it, so its colours stay readable on it.
  const background = backgroundOf(painted, scheme);
  return paint === 'frame' && background
    ? withBackground(painted, { ...background, stops: background.stops.map((stop) => settleStop(stop, hex)) })
    : painted;
}

/**
 * The gradient for a colour mode: the mode's own one (older files), else the theme's one gradient
 * as it adapts to this mode's frame (the same adaptation the theme applies, theme-roles.ts).
 */
function backgroundOf(recipe: ThemeRecipe, scheme: Scheme): ThemeBackground | undefined {
  const own = recipe[variantKey(recipe, scheme)]?.background;
  if (own) return own;
  const shared = cleanBackground(recipe.background);
  if (!shared || themeModes(recipe).modes !== 'both') return shared;
  return adaptBackground(shared, { light: coloursOf(recipe, 'light').frame, dark: coloursOf(recipe, 'dark').frame }, scheme);
}

/**
 * Set or clear the theme's gradient. There is one gradient for both colour modes: it is kept as
 * seen in the mode being painted and adapts to the other mode's frame. Older per-mode gradients
 * fold into it on the first edit.
 */
function withBackground(recipe: ThemeRecipe, background: ThemeBackground | undefined): ThemeRecipe {
  const { background: _old, ...rest } = recipe;
  const next: ThemeRecipe = background ? { ...rest, background } : rest;
  for (const key of ['light', 'dark'] as const) {
    const variant = next[key];
    if (variant?.background) {
      const { background: _own, ...own } = variant;
      next[key] = own;
    }
  }
  return next;
}

/* Plain stroke-2 glyphs for the finish and corner choices. */
function Glyph(props: { children: JSX.Element }) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"
      stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{props.children}</svg>
  );
}
const finishGlyphs: Record<(typeof finishes)[number], () => JSX.Element> = {
  glass: () => <Glyph><rect x="4" y="4" width="16" height="16" rx="3" /><path d="m8 13 5-5" /><path d="m11 16 5-5" /></Glyph>,
  frosted: () => <Glyph><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M9 9h.01M15 9h.01M12 12h.01M9 15h.01M15 15h.01" /></Glyph>,
  flat: () => <Glyph><rect x="4" y="4" width="16" height="16" rx="3" /></Glyph>,
};
const cornerGlyphs: Record<(typeof cornerChoices)[number], () => JSX.Element> = {
  square: () => <Glyph><path d="M5 19V5h14" /></Glyph>,
  soft: () => <Glyph><path d="M5 19v-9a5 5 0 0 1 5-5h9" /></Glyph>,
  round: () => <Glyph><path d="M5 19A14 14 0 0 1 19 5" /></Glyph>,
};

/**
 * A small launcher drawn with the theme's real tokens: frame, rail, titlebar, a board with
 * cards, a field, a segmented track, a slider, a switch and a progress bar. The stage and the
 * shelf share it. Without tokens it inherits the applied theme from the document root.
 */
const WINDOW_WIDTH = 960;

function Miniature(props: { preview?: Preview; size: 'stage' | 'tile'; label?: string }) {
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
      data-vesta={props.size === 'stage' ? 'appearance-stage-scene' : 'prefs-theme-preview'}
      data-vesta-scheme={props.preview?.scheme}
      data-vesta-accent={props.preview ? (props.preview.neutral ? 'neutral' : 'hue') : undefined}
      data-material={props.preview?.material}
      data-style-pack={props.preview ? props.preview.pack ?? 'none' : undefined}
      style={props.preview?.tokens}
      role={props.label ? 'img' : undefined}
      aria-label={props.label}
      aria-hidden={props.label ? undefined : 'true'}
    >
      <span ref={(element) => { scaled = element; }} data-part="window" data-paint="frame">
        <span data-part="titlebar"><i /></span>
        <span data-part="rail"><i data-account="" /><i data-current="" /><i /><i /></span>
        <span data-part="gutter" />
        <span data-part="board" data-paint="paper">
          <span data-part="head"><i data-paint="ink" /><b data-part="play" data-paint="accent"><i /></b></span>
          <span data-part="cards">
            <span data-part="card" data-art="1"><i /></span>
            <span data-part="card" data-art="2"><i /></span>
            <span data-part="card" data-art="3"><i /></span>
          </span>
          <Show when={props.size === 'stage'}>
            <span data-part="controls">
              <span data-part="field"><i /></span>
              <span data-part="segmented"><i /><i /><i /></span>
            </span>
            <span data-part="controls">
              <span data-part="slider"><i /><b /></span>
              <span data-part="switch"><i /></span>
              <span data-part="button"><i /></span>
            </span>
            <span data-part="progress"><i /></span>
          </Show>
        </span>
      </span>
    </span>
  );
}

const report = (error: unknown) =>
  toast.show({ tone: 'danger', title: t('prefs.appearance.theme-operation-failed'), description: String(error) });

/**
 * The shelf: every theme as an equal tile in its own default mode, then a drop tile. Choosing a
 * tile applies it with an Undo toast. The welcome flow shows the built-ins only, without menus.
 */
export function ThemeShelf(props: { builtInOnly?: boolean; onAdd?: () => void; busy?: boolean }) {
  const [renaming, setRenaming] = createSignal<ShelfTheme | undefined>(undefined, { name: 'themeRename' });
  const [name, setName] = createSignal('', { name: 'themeRenameValue' });
  const [choosing, setChoosing] = createSignal(false, { name: 'themeChoosing' });
  const blocked = () => choosing() || !!props.busy;
  const shelfActionsBlocked = () => blocked() || !!authorThemePreview();
  // Tiles stay enabled while a choice saves (choose() ignores the click): toggling every tile
  // would restyle all the previews a second time, after the new theme is already painted.
  const locked = () => !!props.busy;
  const themes = createMemo(() => shelfThemes(props.builtInOnly || !authorThemesAvailable), { name: 'shelfThemes' });

  const choose = async (id: string) => {
    if (blocked() || id === selectedId()) return;
    setChoosing(true);
    // Paint the theme first, then save it. A failed save drops the pending look.
    const settle = authorThemesAvailable && !authorThemePreview() ? showThemeNow(id) : undefined;
    try {
      if (authorThemesAvailable) {
        await drainSettings();
        await selectTheme(id);
        await refreshConfig(true);
      } else {
        const preset = themePresets.find((item) => item.id === id);
        if (preset) for (const [key, value] of Object.entries(presetUpdates(preset.definition)))
          updateSetting(key as Parameters<typeof updateSetting>[0], value as never);
        flushSettings();
      }
    } catch (reason) { report(reason); }
    finally { settle?.(); setChoosing(false); }
  };
  const act = (operation: () => Promise<unknown>) => () => void operation().catch(report);
  const saveName = async () => {
    const entry = renaming();
    const next = name().trim();
    if (!entry || !next) return;
    try {
      await renameAuthorTheme(entry.id, next);
      setRenaming(undefined);
    } catch (reason) { report(reason); }
  };

  const items = (theme: ShelfTheme, Item: typeof MenuItem | typeof ContextMenuItem, Separator: typeof MenuSeparator) => (
    <>
      <Show when={theme.source === 'remix'}>
        <Item disabled={shelfActionsBlocked()} onSelect={() => { setName(theme.name); setRenaming(theme); }}>{t('prefs.appearance.rename-theme')}</Item>
      </Show>
      <Item disabled={shelfActionsBlocked()} onSelect={act(() => duplicateTheme(theme.id))}>{t('prefs.appearance.duplicate-theme')}</Item>
      <Item disabled={shelfActionsBlocked()} onSelect={act(() => exportTheme(theme.id))}>{t('prefs.appearance.export-theme')}</Item>
      <Show when={theme.source !== 'builtin'}>
        <Separator />
        <Item tone="danger" disabled={shelfActionsBlocked()} onSelect={act(() => removeAuthorTheme(theme.id))}>{t('prefs.appearance.remove-theme')}</Item>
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
                  <Miniature preview={preview()} size="tile" />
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

/**
 * One Fine tune or Window control: a settings row with the label (and what the choice does) on
 * the left and the control on the right, its value beside it when it has one.
 */
function Knob(props: { label: string; value?: string; hint?: string; children: JSX.Element }) {
  return (
    <SettingRow label={props.label} description={props.hint}>
      <div data-vesta="appearance-knob">
        {props.children}
        <Show when={props.value}><output>{props.value}</output></Show>
      </div>
    </SettingRow>
  );
}

/**
 * A control a theme declares for itself (ThemeDefinition.extras): an optional switch and an
 * optional slider over built-in theme settings. Shown only while that theme is applied.
 */
function ExtraKnob(props: { extra: ThemeExtra; values: () => ThemeValues }) {
  const read = <K extends keyof typeof themeFields>(key: K) => props.values()[themeFields[key]];
  const on = () => (props.extra.toggle ? !!read(props.extra.toggle) : true);
  const slider = () => props.extra.slider;
  const label = () => t(props.extra.label as never);
  return (
    <Knob label={label()} value={on() && slider() ? `${read(slider()!.key)}${slider()!.unit}` : undefined}>
      <div data-vesta="appearance-knob-row">
        <Show when={props.extra.toggle}>
          {(key) => (
            <Switch size="sm" aria-label={label()} checked={!!read(key())} onChange={(value) => updateSetting(key(), value)} />
          )}
        </Show>
        <Show when={slider()}>
          {(control) => (
            <Slider
              showValue={false}
              size="sm"
              aria-label={t(control().label as never)}
              min={control().min}
              max={control().max}
              step={control().step}
              disabled={!on()}
              value={[Number(read(control().key))]}
              onChange={([value]) => updateSetting(control().key, value!)}
              onChangeEnd={flushSettings}
            />
          )}
        </Show>
      </div>
    </Knob>
  );
}

export function AppearanceSettings(props: { dropElement: () => HTMLElement | undefined }) {
  let disposed = false;
  onCleanup(() => { disposed = true; });
  const [busy, setBusy] = createSignal(false, { name: 'appearanceBusy' });
  const [packages, setPackages] = createSignal<ThemePackageChoices[]>([], { name: 'themePackageChoices' });
  const [tuning, setTuning] = createSignal(false, { name: 'appearanceFineTune' });
  const [openPaint, setOpenPaint] = createSignal<Paint | undefined>(undefined, { name: 'appearanceOpenPaint' });
  const [draft, setDraft] = createSignal<ThemeRecipe | undefined>(undefined, { name: 'appearanceDraft' });
  /** Tweaks being moved on an imported or hand-made theme, shown on the stage until they save. */
  const [tweakDraft, setTweakDraft] = createSignal<ThemeTweaks | undefined>(undefined, { name: 'appearanceTweakDraft' });

  // The theme the studio paints: always the applied one.
  const current = createMemo<ShelfTheme>(() => {
    const id = selectedId();
    return shelfThemes().find((theme) => theme.id === id) ?? { id: 'vesta', name: 'Vesta', source: 'builtin' };
  }, { name: 'studioTheme' });
  const entry = () => current().entry;
  const inPlace = () => tunable(entry());
  const values = shownValues;
  const definition = () => themeDefinition(values().id);
  const modes = createMemo<ThemeModes>(() => {
    const recipe = entry()?.recipe;
    if (recipe) return themeModes(recipe).modes;
    const mode = entry()?.base?.mode;
    return entry()?.css && (mode === 'light' || mode === 'dark') ? mode : 'both';
  }, { name: 'studioModes' });
  const scheme = (): Scheme => (modes() === 'both' ? preferredScheme() : (modes() as Scheme));
  /**
   * Personal tweaks (theme-tweaks.ts). Built-ins keep them in their own settings; imported and
   * hand-made themes keep them beside their file. Neither makes a copy. What a theme locks is
   * left out of the page.
   */
  const tweaked = () => !inPlace() && !!entry();
  const tweaks = (): ThemeTweaks => tweakDraft() ?? entry()?.tweaks ?? {};
  const baseLocks = (base: ThemeValues | undefined) => (base ? themeDefinition(base.id).locks ?? [] : []);
  const locks = createMemo<readonly string[]>(
    () => (inPlace() ? definition().locks ?? [] : entry()?.recipe?.locks ?? baseLocks(entry()?.base)),
    { name: 'studioLocks' },
  );
  const allowed = (key: TweakKey) => !locks().includes(key);
  /** A CSS theme from a file: its base values with the person's tweaks. */
  const fileBase = (live = true) => {
    const own = entry()?.base;
    return own && !inPlace() ? applyBaseTweaks(own, live ? tweaks() : entry()?.tweaks, baseLocks(own)) : undefined;
  };
  // The applied theme as a v2 recipe. Built-ins are read through the same export path, which
  // reads colours from a styled probe. Reading while a new theme is still unstyled forces a
  // style pass over the whole page, so after a switch the read waits until the theme has been
  // painted, and it only runs when the values really changed (snapshots are replaced on save).
  const recipeSource = createMemo(
    () => ({ values: inPlace() ? values() : fileBase(false), name: current().name }),
    { name: 'studioRecipeSource', equals: (a, b) => a.name === b.name && JSON.stringify(a.values) === JSON.stringify(b.values) },
  );
  const readSource = (source: { values?: ThemeValues; name: string }) =>
    source.values ? recipeFromValues(source.values, source.name) : undefined;
  const [readRecipe, setReadRecipe] = createSignal(untrack(() => readSource(recipeSource())), { name: 'studioReadRecipe' });
  let firstRead = true;
  createEffect(recipeSource, (source) => {
    if (firstRead) { firstRead = false; return; }
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => setReadRecipe(readSource(source))); });
    return () => cancelAnimationFrame(frame);
  }, { name: 'studioReadColours' });
  const baseRecipe = createMemo<ThemeRecipe>(() => {
    const own = entry()?.recipe;
    return own ? applyTweaks(own, entry()?.tweaks) : readRecipe() ?? recipeFromValues(values(), current().name);
  }, { name: 'studioRecipe' });
  /**
   * What painting starts from. A remix is painted in place and keeps its tweaks apart, so Reset
   * still finds its own values. Anything else gains a "My ..." copy with the tweaks baked in.
   */
  const keepsTweaks = () => current().source === 'remix' && !!entry()?.recipe;
  const paintBase = () => draft() ?? (keepsTweaks() ? entry()!.recipe! : baseRecipe());
  /** The recipe on screen, tweaks included. */
  const recipe = () => {
    const moving = tweakDraft();
    if (moving && entry()?.recipe) return applyTweaks(keepsTweaks() ? paintBase() : entry()!.recipe!, moving);
    return keepsTweaks() ? applyTweaks(paintBase(), entry()?.tweaks) : paintBase();
  };
  const colours = () => coloursOf(recipe(), scheme());
  const canPaint = () => authorThemesAvailable && !authorThemePreview() && !busy();

  let chain: Promise<unknown> = Promise.resolve();
  /**
   * Paint colours or the background: live while dragging, the commit saves. Only painting makes a
   * "My ..." copy of a built-in or imported theme; Fine tune never does.
   */
  const edit = (change: (recipe: ThemeRecipe) => ThemeRecipe, commit = true) => {
    const next = change(untrack(paintBase));
    setDraft(next);
    if (!commit) return;
    chain = chain
      .then(() => drainSettings())
      .then(() => paintTheme(next))
      .catch(report)
      .finally(() => { if (!disposed && untrack(draft) === next) setDraft(undefined); });
  };
  const paint = (key: Paint, hex: string, commit: boolean) => edit((recipe) => withColour(recipe, key, hex, untrack(scheme)), commit);
  let tweakChain: Promise<unknown> = Promise.resolve();
  /**
   * Fine tune: a personal tweak to the applied theme, never a copy. Built-ins keep it in their own
   * settings; other themes keep it beside their file. Live while dragging, the commit saves.
   */
  const setTweak = <K extends TweakKey>(key: K, value: unknown, commit = true) => {
    if (untrack(inPlace)) {
      const field = tweakSettings[key];
      if (field) updateSetting(field, value as never);
      if (field && commit) flushSettings();
      return;
    }
    const id = untrack(current).id;
    const next = cleanTweaks({ ...untrack(tweaks), [key]: value }, untrack(locks));
    setTweakDraft(next);
    if (!commit) return;
    tweakChain = tweakChain
      .then(() => drainSettings())
      .then(() => tweakAuthorTheme(id, next))
      .catch(report)
      .finally(() => { if (!disposed && untrack(tweakDraft) === next) setTweakDraft(undefined); });
  };
  const canReset = () => !authorThemePreview() && (tweaked() ? hasTweaks(entry()?.tweaks) : inPlace() && current().source === 'builtin');
  /** Reset clears the tweaks, with Undo in the toast instead of a confirmation. */
  const resetTweaks = () => {
    const undoable = (undo: () => unknown) => toast.show({
      title: t('prefs.appearance.tuning-reset', { name: untrack(current).name }),
      duration: 8000,
      actions: [{ label: t('prefs.appearance.undo'), onClick: () => void Promise.resolve(undo()).catch(report) }],
    });
    if (untrack(tweaked)) {
      const id = untrack(current).id;
      const previous = untrack(entry)?.tweaks;
      tweakChain = tweakChain
        .then(() => drainSettings())
        .then(() => tweakAuthorTheme(id, undefined))
        .then(() => undoable(() => tweakAuthorTheme(id, previous)))
        .catch(report);
      return;
    }
    const previous = themeSettings(untrack(values));
    delete previous.theme;
    const write = (updates: Record<string, unknown>) => {
      for (const [key, value] of Object.entries(updates)) updateSetting(key as Parameters<typeof updateSetting>[0], value as never);
      flushSettings();
    };
    write(presetUpdates(untrack(definition)));
    undoable(() => write(previous));
  };

  const stagePreview = createMemo<Preview | undefined>(() => {
    if (!draft() && !tweakDraft()) return undefined;
    const base = !draft() && !entry()?.recipe ? fileBase() : undefined;
    if (base) return { tokens: previewTokens(resolveThemeTokens(base)), scheme: scheme(), material: base.material, neutral: false };
    const next = recipe();
    return { tokens: previewTokens(recipeTokens(next, scheme())), scheme: scheme(), material: next.finish ?? 'glass', neutral: false, pack: next.stylePack };
  }, { name: 'stageDraftPreview' });

  // Values each control shows: a built-in's own settings, a CSS theme's base, or the v2 recipe.
  const tuned = (): ThemeValues | undefined => (inPlace() ? lockedValues(values()) : fileBase());
  const finish = () => tuned()?.material ?? recipe().finish ?? 'glass';
  const corners = () => {
    const own = tuned();
    if (!own) return recipe().shape?.corners ?? 'soft';
    if (own.corners !== 'auto') return own.corners;
    const radius = themeDefinition(own.id).radius;
    return radius < 0.5 ? 'square' : radius > 1 ? 'round' : 'soft';
  };
  const frameInset = () => tuned()?.frameInset ?? recipe().shape?.frameInset ?? 16;
  const boardEdge = () => tuned()?.boardEdgeWidth ?? recipe().shape?.boardEdgeWidth ?? 1;
  const lines = () => tuned()?.borderWidth ?? recipe().shape?.border ?? 1;
  const bevel = () => tuned()?.bevel ?? recipe().shape?.bevel ?? 'soft';
  /** The frame on screen, the choice it came from and whether the theme has a background to show. */
  const frame = createMemo<FrameLook>(() => {
    const own = tuned();
    return own ? themeFrame(own, themeDefinition(own.id)) : recipeFrame(recipe());
  }, { name: 'studioFrame', equals: (a, b) => JSON.stringify(a) === JSON.stringify(b) });
  const frameHasBackground = () => {
    const own = tuned();
    return own ? themeDefinition(own.id).background !== 'none' && own.gradient : !!backgroundOf(recipe(), scheme());
  };
  /** Strengths keep the joint the person or the file chose. A joint keeps the strengths shown. */
  const setFrame = (bars: FrameBars, commit = true) => {
    const chosen: Rail | 'auto' | 'titlebar' | undefined = untrack(() => tuned()?.rail ?? recipe().shape?.rail);
    const joint = typeof chosen === 'object' ? chosen.joint : undefined;
    const { sidebar, titlebar } = untrack(frame);
    setTweak('rail', { sidebar, titlebar, ...(joint ? { joint } : {}), ...bars } satisfies FrameBars, commit);
  };
  const pickFrame = (name: string) => {
    if (name === 'library') setTweak('rail', 'content');
    else if (name in frameChoices) {
      const [sidebar, titlebar] = frameChoices[name as keyof typeof frameChoices];
      setFrame({ sidebar, titlebar });
    }
  };
  const frameOptions = () => [
    ...Object.keys(frameChoices),
    ...(frameHasBackground() ? ['library'] : []),
    ...(frameName(frame()) === 'custom' || (frame().library && !frameHasBackground()) ? [frameName(frame())] : []),
  ].map((value) => ({ value, label: t(`prefs.appearance.frame-${value}` as never) }));
  const texture = () => recipe().roles?.['frame-pattern'] ?? 'none';
  /** Only built-ins have a Default choice: the theme's own. */
  const withDefault = () => inPlace();
  const tuneOff = () => !!authorThemePreview() || (!inPlace() && (!canPaint() || !!draft()));

  const run = async (operation: () => Promise<ThemePackageChoices[] | undefined>) => {
    if (busy()) return;
    setBusy(true);
    try {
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
    disabled: () => busy() || !!authorThemePreview(),
    hint: () => t('prefs.appearance.drop-theme'),
    drop: (paths) => void run(() => importDroppedThemes(paths)),
  });

  const helpers: Record<Paint, string> = {
    frame: 'prefs.appearance.paint-frame-help',
    paper: 'prefs.appearance.paint-paper-help',
    ink: 'prefs.appearance.paint-ink-help',
    accent: 'prefs.appearance.paint-accent-help',
  };
  const effects = supportedWindowEffects;
  const effect = () => (effects().includes(setting('theme_window_effect') as never) ? setting('theme_window_effect') : 'none');

  return (
    <div data-vesta="appearance">
      <section data-vesta="appearance-studio" aria-label={current().name}>
        <header data-vesta="appearance-studio-head">
          <div data-vesta="appearance-title">
            <h3>{current().name}</h3>
            <span>{sourceLabel(current())}</span>
          </div>
          <Show when={modes() === 'both'}>
            <SegmentedControl
              size="sm"
              iconOnly
              disabled={!!authorThemePreview()}
              aria-label={t('prefs.appearance.color-mode')}
              value={setting('theme')}
              onChange={(value) => updateSetting('theme', value as never)}
              options={[
                { value: 'system', label: t('prefs.appearance.mode-system'), icon: <Icon name="icons/content/monitor" /> },
                { value: 'light', label: t('prefs.appearance.mode-light'), icon: <Icon name="icons/status/sun" /> },
                { value: 'dark', label: t('prefs.appearance.mode-dark'), icon: <Icon name="icons/status/moon" /> },
              ]}
            />
          </Show>
        </header>

        {/* Paint straight onto the stage: frame, page, text or the Play button opens its well.
            The wells below are the keyboard and screen reader path for the same paints. */}
        <div
          data-vesta="appearance-stage"
          data-paintable={canPaint() ? '' : undefined}
          data-drafting={draft() ? '' : undefined}
          onClick={(event) => {
            if (!canPaint()) return;
            const target = (event.target as Element).closest('[data-paint]')?.getAttribute('data-paint');
            if (target && paints.includes(target as Paint)) setOpenPaint(target as Paint);
          }}
        >
          <Miniature preview={stagePreview()} size="stage" label={t('prefs.appearance.stage', { name: current().name })} />
        </div>

        <div data-vesta="appearance-palette">
          <div data-vesta="appearance-wells">
            <For each={paints}>
              {(key) => (
                <ColourPicker
                  label={t(`prefs.appearance.paint-${key}`)}
                  value={colours()[key]}
                  presets={swatches[key]}
                  helper={t(helpers[key] as never)}
                  disabled={!canPaint()}
                  open={openPaint() === key}
                  onOpenChange={(open) => setOpenPaint(open ? key : undefined)}
                  onChange={(hex) => paint(key, hex, false)}
                  onCommit={(hex) => paint(key, hex, true)}
                  {...(current().source === 'remix' && current().origin ? {
                    onReset: () => {
                      const origin = shelfThemes().find((item) => item.id === current().origin);
                      if (!origin) return;
                      const source = origin.entry?.recipe ?? recipeFromValues(origin.entry?.base ?? builtinValues(appearanceSnapshot(), origin.id), origin.name);
                      paint(key, coloursOf(source, scheme())[key], true);
                    },
                  } : {})}
                  resetLabel={t('prefs.appearance.paint-reset')}
                  hexLabel={t('prefs.appearance.paint-hex')}
                  shadeLabel={t('prefs.appearance.paint-shade')}
                  hueLabel={t('prefs.appearance.paint-hue')}
                  placement="top"
                />
              )}
            </For>
          </div>
          {/* Finish and corners are tweaks too: they change this theme, never make a copy, and a
              theme that locks them leaves them out. */}
          <div data-vesta="appearance-shape">
            <Show when={allowed('finish')}>
              <div data-vesta="appearance-choice">
                <SegmentedControl
                  size="sm"
                  iconOnly
                  aria-label={t('prefs.appearance.finish')}
                  disabled={tuneOff()}
                  value={finish()}
                  onChange={(value) => setTweak('finish', value)}
                  options={finishes.map((value) => ({ value, label: t(`prefs.appearance.style-${value}`), icon: finishGlyphs[value]() }))}
                />
                <span aria-hidden="true">{t('prefs.appearance.finish')}</span>
              </div>
            </Show>
            <Show when={allowed('corners')}>
              <div data-vesta="appearance-choice">
                <SegmentedControl
                  size="sm"
                  iconOnly
                  aria-label={t('prefs.appearance.corners')}
                  disabled={tuneOff()}
                  value={corners()}
                  onChange={(value) => setTweak('corners', value)}
                  options={cornerChoices.map((value) => ({ value, label: t(`prefs.appearance.corners-${value}`), icon: cornerGlyphs[value]() }))}
                />
                <span aria-hidden="true">{t('prefs.appearance.corners')}</span>
              </div>
            </Show>
          </div>
        </div>
      </section>

      <section data-vesta="appearance-shelf" aria-labelledby="appearance-shelf-title">
        <header data-vesta="appearance-shelf-head">
          <h3 id="appearance-shelf-title">{t('prefs.appearance.themes')}</h3>
          <Show when={authorThemesAvailable}>
            <Button size="sm" variant="ghost" icon={<Icon name="icons/actions/add" />} disabled={busy() || !!authorThemePreview()} onClick={add}>
              {t('prefs.appearance.add')}
            </Button>
          </Show>
        </header>
        <For each={packages()}>
          {(pkg) => {
            const remaining = () => untrack(packages).filter((candidate) => candidate !== pkg);
            return (
              <div data-vesta="theme-package-choices">
                <header>
                  <div>
                    <h4>{t('prefs.appearance.choose-package-theme')}</h4>
                    <span>{pkg.filename}</span>
                  </div>
                  <Button size="sm" variant="ghost" disabled={busy()} onClick={() => setPackages(remaining())}>
                    {t('common.cancel')}
                  </Button>
                </header>
                <ul aria-label={t('prefs.appearance.choose-package-theme')}>
                  <For each={pkg.themes}>
                    {(theme) => (
                      <li>
                        <Button size="sm" variant="outline" disabled={busy() || !!authorThemePreview()} onClick={() => {
                          void run(async () => {
                            await importVSCodeThemeChoice(theme);
                            return remaining();
                          });
                        }}>
                          {theme.name}
                        </Button>
                      </li>
                    )}
                  </For>
                </ul>
              </div>
            );
          }}
        </For>
        <ThemeShelf busy={busy()} onAdd={add} />
      </section>

      {/* Under the studio, three settings groups in one column: the background, the theme's fine
          tune (folded until asked for) and the launcher's own window effect. */}
      <div data-vesta="appearance-lower">
        {/* One to three colours. One is the frame itself. Like any paint, a built-in or imported
            theme gets a "My ..." copy first. */}
        <Show when={authorThemesAvailable}>
          <SettingsSection title={t('prefs.appearance.background')} actions={<BackgroundDesignSwitch />}>
            <GradientBuilder
              background={backgroundOf(recipe(), scheme())}
              frame={colours().frame}
              accent={colours().accent}
              disabled={!canPaint()}
              onChange={(next, commit) => edit((recipe) => {
                const painted = next.background === undefined ? recipe : withBackground(recipe, next.background ?? undefined);
                return next.frame ? withColour(painted, 'frame', next.frame, untrack(scheme)) : painted;
              }, commit)}
            />
          </SettingsSection>
        </Show>

        {/* Personal tweaks to this theme: no copy is made, Reset clears them (with Undo), and
            anything the theme locks is left out rather than shown disabled. */}
        <SettingsSection
          title={t('prefs.appearance.fine-tune')}
          open={tuning()}
          bodyId="appearance-tune-body"
          actions={<>
            <Show when={tuning() && canReset()}>
              <Button size="sm" variant="ghost" disabled={tuneOff()} onClick={resetTweaks}>{t('prefs.appearance.reset-tuning')}</Button>
            </Show>
            <Button
              size="sm"
              variant="ghost"
              aria-expanded={tuning() ? 'true' : 'false'}
              aria-controls="appearance-tune-body"
              iconEnd={<Icon name={tuning() ? 'icons/controls/chevron-up' : 'icons/controls/chevron-down'} />}
              onClick={() => setTuning(!tuning())}
            >
              {t(tuning() ? 'prefs.appearance.fine-tune-hide' : 'prefs.appearance.fine-tune-show')}
            </Button>
          </>}
        >
          <div data-vesta="appearance-tune-body" inert={!!authorThemePreview()}>
            <Show when={allowed('frameInset')}>
              <Knob label={t('prefs.appearance.frame-inset')} value={`${frameInset()}px`}>
                <Slider
                  showValue={false}
                  size="sm"
                  aria-label={t('prefs.appearance.frame-inset')}
                  min={0}
                  max={32}
                  step={1}
                  disabled={tuneOff()}
                  value={[frameInset()]}
                  onChange={([value]) => setTweak('frameInset', value!, false)}
                  onChangeEnd={([value]) => setTweak('frameInset', value!)}
                />
              </Knob>
            </Show>
            <Show when={allowed('boardEdgeWidth')}>
              <Knob label={t('prefs.appearance.board-edge')} value={`${boardEdge()}px`}>
                <Slider
                  showValue={false}
                  size="sm"
                  aria-label={t('prefs.appearance.board-edge')}
                  min={0}
                  max={3}
                  step={1}
                  disabled={tuneOff()}
                  value={[boardEdge()]}
                  onChange={([value]) => setTweak('boardEdgeWidth', value!, false)}
                  onChangeEnd={([value]) => setTweak('boardEdgeWidth', value!)}
                />
              </Knob>
            </Show>
            <Show when={allowed('rail')}>
              <Knob label={t('prefs.appearance.rail')}>
                <Select
                  size="sm"
                  class="appearance-frame"
                  aria-label={t('prefs.appearance.rail')}
                  disabled={tuneOff()}
                  value={frameName(frame())}
                  onChange={pickFrame}
                  options={frameOptions()}
                />
              </Knob>
              <For each={['sidebar', 'titlebar'] as const}>
                {(bar) => (
                  <Knob label={t(`prefs.appearance.frame-${bar}`)} value={`${frame()[bar]}%`}>
                    <Slider
                      showValue={false}
                      size="sm"
                      aria-label={t(`prefs.appearance.frame-${bar}`)}
                      min={0}
                      max={100}
                      step={5}
                      disabled={tuneOff()}
                      value={[frame()[bar]]}
                      onChange={([value]) => setFrame({ [bar]: value! }, false)}
                      onChangeEnd={([value]) => setFrame({ [bar]: value! })}
                    />
                  </Knob>
                )}
              </For>
              <Show when={frame().sidebar !== frame().titlebar}>
                <Knob label={t('prefs.appearance.frame-joint')}>
                  <SegmentedControl
                    size="sm"
                    aria-label={t('prefs.appearance.frame-joint')}
                    disabled={tuneOff()}
                    value={frame().joint}
                    onChange={(value) => setFrame({ joint: value as Joint })}
                    options={joints.map((value) => ({ value, label: t(`prefs.appearance.frame-${value}`) }))}
                  />
                </Knob>
              </Show>
            </Show>
            <Show when={allowed('bevel')}>
              <Knob label={t('prefs.appearance.bevel')}>
                <SegmentedControl
                  size="sm"
                  aria-label={t('prefs.appearance.bevel')}
                  disabled={tuneOff()}
                  value={bevel()}
                  onChange={(value) => setTweak('bevel', value)}
                  options={[
                    ...(withDefault() ? [{ value: 'auto', label: t('prefs.appearance.default-choice') }] : []),
                    ...bevels.map((value) => ({ value, label: t(`prefs.appearance.bevel-${value}`) })),
                  ]}
                />
              </Knob>
            </Show>
            <Show when={tweaked() && !!entry()?.recipe && allowed('texture')}>
              <Knob label={t('prefs.appearance.texture')}>
                <SegmentedControl
                  size="sm"
                  aria-label={t('prefs.appearance.texture')}
                  disabled={tuneOff()}
                  value={texture()}
                  onChange={(value) => setTweak('texture', value)}
                  options={textures.map((value) => ({ value, label: t(`prefs.appearance.texture-${value}`) }))}
                />
              </Knob>
            </Show>
            <Show when={inPlace()}>
              <Show when={finish() !== 'flat'}>
                <Show when={allowed('translucency')}>
                  <Knob label={t('prefs.appearance.translucency')} value={`${values().translucency}%`}>
                <Slider
                  showValue={false}
                  size="sm"
                  aria-label={t('prefs.appearance.translucency')}
                  min={0}
                  max={100}
                  step={1}
                  disabled={tuneOff()}
                  value={[values().translucency]}
                  onChange={([value]) => setTweak('translucency', value!, false)}
                  onChangeEnd={([value]) => setTweak('translucency', value!)}
                />
              </Knob>
                </Show>
                <Show when={allowed('grain')}>
                  <Knob label={t('prefs.appearance.grain')} value={`${values().grain}%`}>
                <Slider
                  showValue={false}
                  size="sm"
                  aria-label={t('prefs.appearance.grain')}
                  min={0}
                  max={100}
                  step={1}
                  disabled={tuneOff()}
                  value={[values().grain]}
                  onChange={([value]) => setTweak('grain', value!, false)}
                  onChangeEnd={([value]) => setTweak('grain', value!)}
                />
              </Knob>
                </Show>
              </Show>
              <Show when={allowed('weight')}>
                <Knob label={t('prefs.appearance.weight')}>
                  <SegmentedControl
                    size="sm"
                    aria-label={t('prefs.appearance.weight')}
                    disabled={tuneOff()}
                    value={values().weight}
                    onChange={(value) => setTweak('weight', value)}
                    options={(['light', 'regular', 'heavy'] as const).map((value) => ({ value, label: t(`prefs.appearance.weight-${value}`) }))}
                  />
                </Knob>
              </Show>
              {/* The theme's own controls (Vesta's glow), declared in its definition. */}
              <For each={definition().extras ?? []}>
                {(extra) => <ExtraKnob extra={extra} values={values} />}
              </For>
            </Show>
            <Show when={allowed('border')}>
              <Knob label={t('prefs.appearance.border')} value={`${lines()}px`}>
                <Slider
                  showValue={false}
                  size="sm"
                  aria-label={t('prefs.appearance.border')}
                  min={0}
                  max={inPlace() ? 6 : 3}
                  step={0.5}
                  disabled={tuneOff()}
                  value={[lines()]}
                  onChange={([value]) => setTweak('border', value!, false)}
                  onChangeEnd={([value]) => setTweak('border', value!)}
                />
              </Knob>
            </Show>
          </div>
        </SettingsSection>

        {/* The window effect belongs to the launcher, not to a theme: switching themes keeps it,
            Reset leaves it alone and no theme can lock it. */}
        <SettingsSection title={t('prefs.appearance.window')}>
        <Knob label={t('prefs.appearance.window-effect')}>
          <Select
            size="sm"
            class="appearance-window-effect"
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
