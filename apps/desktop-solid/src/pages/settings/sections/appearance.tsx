import {
  Button, ColourPicker, ContextMenu, ContextMenuItem, ContextMenuSeparator, Dialog, IconButton,
  Menu, MenuItem, MenuSeparator, mergeElementProps, SegmentedControl, Select, Slider, Switch, TextField, toast,
} from '@vesta/ui';
import type { JSX } from '@solidjs/web';
import { For, Show, createEffect, createMemo, createSignal, onCleanup, untrack } from 'solid-js';

import { preferredScheme } from '../../../app/preferences';
import { Icon } from '../../../components/icon';
import { useNativeDropZone } from '../../../features/file-drop/zone';
import {
  appearanceSnapshot, authorThemePreview, authorThemesAvailable, duplicateTheme, exportTheme,
  importDroppedThemes, importVSCodeThemeChoice, paintTheme, pickAuthorTheme, removeAuthorTheme, renameAuthorTheme,
  selectTheme, showThemeNow, shownAppearance, themeFileExtensions, type ThemePackageChoices,
} from '../../../features/settings/author-themes';
import { builtinValues, customThemes, type AuthorTheme } from '../../../features/settings/author-theme-model';
import { drainSettings, flushSettings, refreshConfig, setting, themeConfigSelection, updateSetting } from '../../../features/settings/config';
import { portableTheme } from '../../../features/settings/theme-export';
import {
  cornerRadius, presetUpdates, resolveThemeTokens, themeDefinition, themeFields, themePresets, themeRail, type ThemeExtra, type ThemeValues,
} from '../../../features/settings/theme-model';
import { themeModes, type Scheme, type ThemeColors, type ThemeModes, type ThemeRecipe } from '../../../features/settings/theme-roles';
import { recipeTokens, themeFromSettings } from '../../../features/settings/theme-runtime';
import { supportedWindowEffects } from '../../../features/settings/window-effects';
import { t } from '../../../localization';
import { adaptBackground, cleanBackground, settleStop, type ThemeBackground } from '../../../features/settings/theme-gradient';
import { GradientBuilder } from './gradient-builder';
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
}

const paints = ['frame', 'paper', 'ink', 'accent'] as const;
type Paint = (typeof paints)[number];
const finishes = ['glass', 'frosted', 'flat'] as const;
const cornerChoices = ['square', 'soft', 'round'] as const;
const bevels = ['flat', 'soft', 'classic', 'pixel'] as const;
/** Sidebar and titlebar styles a v2 recipe can carry. Built-ins also have Default and Titlebar only. */
const rails = ['solid', 'transparent', 'content'] as const;
const builtInRails = ['auto', 'solid', 'transparent', 'content'] as const;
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
  '--vesta-theme-titlebar-band': 'initial',
  '--vesta-theme-titlebar-band-solid': 'initial',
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
  '--vesta-titlebar-edge': 'transparent',
  '--vesta-rail-fillet': 'initial',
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
    const { defaultMode } = themeModes(entry.recipe);
    return { tokens: previewTokens(recipeTokens(entry.recipe, defaultMode)), scheme: defaultMode, material: entry.recipe.finish ?? 'glass', neutral: false };
  }
  const values = live && tunable(entry) ? shownValues() : entry?.base ?? builtinValues(appearanceSnapshot(), theme.id);
  const preset = themePresets.find((item) => item.id === theme.id);
  return {
    tokens: previewTokens(resolveThemeTokens(values)),
    scheme: preset?.defaultMode ?? (values.mode === 'light' ? 'light' : 'dark'),
    material: values.material,
    neutral: themeDefinition(values.id).accentChroma.dark === 0,
  };
}

/** Snapshots are replaced on every save; a tile only restyles when its own look changed. */
function samePreview(a: Preview, b: Preview): boolean {
  if (a.scheme !== b.scheme || a.material !== b.material || a.neutral !== b.neutral) return false;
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
  // "Default" is the theme's own sidebar: a copy keeps what it looked like (Vesta's is solid).
  const rail = themeRail(values, themeDefinition(values.id));
  return {
    ...recipe,
    shape: {
      ...recipe.shape,
      frameInset: values.frameInset,
      boardEdgeWidth: values.boardEdgeWidth,
      ...(values.corners in cornerRadius ? { corners: values.corners as keyof typeof cornerRadius } : {}),
      ...(bevels.includes(values.bevel as never) ? { bevel: values.bevel as (typeof bevels)[number] } : {}),
      ...(rails.includes(rail as never) ? { rail: rail as (typeof rails)[number] } : {}),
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
      <ul data-vesta="prefs-themes" aria-busy={choosing() ? 'true' : 'false'}>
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
                  <span data-vesta="prefs-theme-name">{theme().name}</span>
                  <span data-vesta="prefs-theme-source">
                    <Show when={theme().source === 'vscode'}>
                      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor"
                        stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M9 4H8a2 2 0 0 0-2 2v3a3 3 0 0 1-3 3 3 3 0 0 1 3 3v3a2 2 0 0 0 2 2h1m6-16h1a2 2 0 0 1 2 2v3a3 3 0 0 0 3 3 3 3 0 0 0-3 3v3a2 2 0 0 1-2 2h-1" />
                      </svg>
                    </Show>
                    {sourceLabel(theme())}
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
        <Show when={props.onAdd && authorThemesAvailable}>
          <li>
            <button type="button" data-vesta="prefs-theme-drop" disabled={shelfActionsBlocked()} onClick={() => props.onAdd?.()}>
              <Icon name="icons/actions/add" size={18} />
              <span>{t('prefs.appearance.drop-tile')}</span>
              <small>{t('prefs.appearance.drop-tile-hint')}</small>
            </button>
          </li>
        </Show>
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

/** One fine tune control: a label over its control, in the drawer's grid. */
function Knob(props: { label: string; value?: string; wide?: boolean; children: JSX.Element }) {
  return (
    <div data-vesta="appearance-knob" data-wide={props.wide ? '' : undefined}>
      <span data-vesta="appearance-knob-label">
        <span>{props.label}</span>
        <Show when={props.value}><output>{props.value}</output></Show>
      </span>
      {props.children}
    </div>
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
  // The applied theme as a v2 recipe. Built-ins are read through the same export path, which
  // reads colours from a styled probe. Reading while a new theme is still unstyled forces a
  // style pass over the whole page, so after a switch the read waits until the theme has been
  // painted, and it only runs when the values really changed (snapshots are replaced on save).
  const recipeSource = createMemo(
    () => ({ values: inPlace() ? values() : entry()?.base, name: current().name }),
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
  const baseRecipe = createMemo<ThemeRecipe>(
    () => entry()?.recipe ?? readRecipe() ?? recipeFromValues(values(), current().name),
    { name: 'studioRecipe' },
  );
  const recipe = () => draft() ?? baseRecipe();
  const colours = () => coloursOf(recipe(), scheme());
  const canPaint = () => authorThemesAvailable && !authorThemePreview() && !busy();

  let chain: Promise<unknown> = Promise.resolve();
  /** Live while dragging; the commit saves. A built-in or imported theme gains a "My ..." copy. */
  const edit = (change: (recipe: ThemeRecipe) => ThemeRecipe, commit = true) => {
    const next = change(untrack(recipe));
    setDraft(next);
    if (!commit) return;
    chain = chain
      .then(() => drainSettings())
      .then(() => paintTheme(next))
      .catch(report)
      .finally(() => { if (!disposed && untrack(draft) === next) setDraft(undefined); });
  };
  const paint = (key: Paint, hex: string, commit: boolean) => edit((recipe) => withColour(recipe, key, hex, untrack(scheme)), commit);
  const shape = (patch: NonNullable<ThemeRecipe['shape']>, commit = true) =>
    edit((recipe) => ({ ...recipe, shape: { ...recipe.shape, ...patch } }), commit);
  const flushIfDone = (done: boolean) => { if (done) flushSettings(); };

  const stagePreview = createMemo<Preview | undefined>(() => {
    const next = draft();
    if (!next) return undefined;
    return { tokens: previewTokens(recipeTokens(next, scheme())), scheme: scheme(), material: next.finish ?? 'glass', neutral: false };
  }, { name: 'stageDraftPreview' });

  // Values each control shows, from the fine tune or the recipe.
  const finish = () => (inPlace() && !draft() ? values().material : recipe().finish ?? 'glass');
  const corners = () => {
    if (inPlace() && !draft()) {
      const own = values().corners;
      if (own !== 'auto') return own;
      const radius = definition().radius;
      return radius < 0.5 ? 'square' : radius > 1 ? 'round' : 'soft';
    }
    return recipe().shape?.corners ?? 'soft';
  };
  const frameInset = () => (inPlace() && !draft() ? values().frameInset : recipe().shape?.frameInset ?? 16);
  const boardEdge = () => (inPlace() && !draft() ? values().boardEdgeWidth : recipe().shape?.boardEdgeWidth ?? 1);
  const lines = () => (inPlace() && !draft() ? values().borderWidth : recipe().shape?.border ?? 1);
  const bevel = () => (inPlace() && !draft() ? values().bevel : recipe().shape?.bevel ?? 'soft');
  // "titlebar" was its own choice for one build. It is now part of See-through.
  const rail = () => {
    const value = inPlace() && !draft() ? values().rail : recipe().shape?.rail ?? 'solid';
    return value === 'titlebar' ? 'transparent' : value;
  };
  const texture = () => recipe().roles?.['frame-pattern'] ?? 'none';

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
          <div data-vesta="appearance-shape">
            <div data-vesta="appearance-choice">
              <SegmentedControl
                size="sm"
                iconOnly
                aria-label={t('prefs.appearance.finish')}
                disabled={!!authorThemePreview() || (!inPlace() && !canPaint())}
                value={finish()}
                onChange={(value) => {
                  if (inPlace() && !draft()) updateSetting('theme_style', value as never);
                  else edit((recipe) => ({ ...recipe, finish: value as (typeof finishes)[number] }));
                }}
                options={finishes.map((value) => ({ value, label: t(`prefs.appearance.style-${value}`), icon: finishGlyphs[value]() }))}
              />
              <span aria-hidden="true">{t('prefs.appearance.finish')}</span>
            </div>
            <div data-vesta="appearance-choice">
              <SegmentedControl
                size="sm"
                iconOnly
                aria-label={t('prefs.appearance.corners')}
                disabled={!!authorThemePreview() || (!inPlace() && !canPaint())}
                value={corners()}
                onChange={(value) => {
                  if (inPlace() && !draft()) updateSetting('theme_corners', value as never);
                  else shape({ corners: value as (typeof cornerChoices)[number] });
                }}
                options={cornerChoices.map((value) => ({ value, label: t(`prefs.appearance.corners-${value}`), icon: cornerGlyphs[value]() }))}
              />
              <span aria-hidden="true">{t('prefs.appearance.corners')}</span>
            </div>
          </div>
        </div>

        {/* Hand-made themes can have a gradient background. Built-ins and imports get a
            "My ..." copy first, like any paint. */}
        <Show when={authorThemesAvailable}>
          <GradientBuilder
            background={backgroundOf(recipe(), scheme())}
            frame={colours().frame}
            accent={colours().accent}
            disabled={!canPaint()}
            onChange={(next, commit) => edit((recipe) => withBackground(recipe, next), commit)}
          />
        </Show>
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
                        <Button size="sm" variant="outline" disabled={busy() || !!authorThemePreview()} onClick={() => void run(async () => {
                          await importVSCodeThemeChoice(theme);
                          return remaining();
                        })}>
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

      <section data-vesta="appearance-tune" data-open={tuning() ? '' : undefined}>
        <header data-vesta="appearance-tune-head">
          <button
            type="button"
            data-vesta="appearance-tune-toggle"
            aria-expanded={tuning() ? 'true' : 'false'}
            aria-controls="appearance-tune-body"
            onClick={() => setTuning(!tuning())}
          >
            <span>{t('prefs.appearance.fine-tune')}</span>
            <Icon name={tuning() ? 'icons/controls/chevron-up' : 'icons/controls/chevron-down'} />
          </button>
          <Show when={tuning() && inPlace() && current().source === 'builtin' && !authorThemePreview()}>
            <Button size="sm" variant="ghost" onClick={() => {
              for (const [key, value] of Object.entries(presetUpdates(definition())))
                updateSetting(key as Parameters<typeof updateSetting>[0], value as never);
              flushSettings();
            }}>{t('prefs.appearance.reset-tuning')}</Button>
          </Show>
        </header>
        <Show when={tuning()}>
          <div id="appearance-tune-body" data-vesta="appearance-tune-body" inert={!!authorThemePreview()}>
            <Knob label={t('prefs.appearance.frame-inset')} value={`${frameInset()}px`}>
              <Slider
                showValue={false}
                size="sm"
                aria-label={t('prefs.appearance.frame-inset')}
                min={0}
                max={32}
                step={1}
                disabled={!inPlace() && !canPaint()}
                value={[frameInset()]}
                onChange={([value]) => inPlace() && !draft() ? updateSetting('theme_frame_inset', value!) : shape({ frameInset: value }, false)}
                onChangeEnd={([value]) => inPlace() && !draft() ? flushIfDone(true) : shape({ frameInset: value })}
              />
            </Knob>
            <Knob label={t('prefs.appearance.board-edge')} value={`${boardEdge()}px`}>
              <Slider
                showValue={false}
                size="sm"
                aria-label={t('prefs.appearance.board-edge')}
                min={0}
                max={3}
                step={1}
                disabled={!inPlace() && !canPaint()}
                value={[boardEdge()]}
                onChange={([value]) => inPlace() && !draft() ? updateSetting('theme_board_edge', value!) : shape({ boardEdgeWidth: value }, false)}
                onChangeEnd={([value]) => inPlace() && !draft() ? flushIfDone(true) : shape({ boardEdgeWidth: value })}
              />
            </Knob>
            <Knob label={t('prefs.appearance.rail')} wide>
              <SegmentedControl
                size="sm"
                fill
                aria-label={t('prefs.appearance.rail')}
                disabled={!inPlace() && !canPaint()}
                value={rail()}
                onChange={(value) => inPlace() && !draft() ? updateSetting('theme_rail', value as never) : shape({ rail: value as (typeof rails)[number] })}
                options={(inPlace() && !draft() ? builtInRails : rails).map((value) => ({
                  value,
                  label: t(value === 'auto' ? 'prefs.appearance.default-choice' : `prefs.appearance.rail-${value}`),
                }))}
              />
              <span data-vesta="appearance-knob-hint">{t(`prefs.appearance.rail-${rail() as (typeof builtInRails)[number]}-hint`)}</span>
            </Knob>
            <Knob label={t('prefs.appearance.bevel')} wide>
              <SegmentedControl
                size="sm"
                fill
                aria-label={t('prefs.appearance.bevel')}
                disabled={!inPlace() && !canPaint()}
                value={bevel()}
                onChange={(value) => inPlace() && !draft() ? updateSetting('theme_bevel', value as never) : shape({ bevel: value as (typeof bevels)[number] })}
                options={[
                  ...(inPlace() && !draft() ? [{ value: 'auto', label: t('prefs.appearance.default-choice') }] : []),
                  ...bevels.map((value) => ({ value, label: t(`prefs.appearance.bevel-${value}`) })),
                ]}
              />
            </Knob>
            <Show when={inPlace() && !draft()} fallback={
              <Knob label={t('prefs.appearance.texture')}>
                <SegmentedControl
                  size="sm"
                  fill
                  aria-label={t('prefs.appearance.texture')}
                  disabled={!canPaint()}
                  value={texture()}
                  onChange={(value) => edit((recipe) => ({ ...recipe, roles: { ...recipe.roles, 'frame-pattern': value as (typeof textures)[number] } }))}
                  options={textures.map((value) => ({ value, label: t(`prefs.appearance.texture-${value}`) }))}
                />
              </Knob>
            }>
              <Show when={values().material !== 'flat'}>
                <Knob label={t('prefs.appearance.translucency')} value={`${values().translucency}%`}>
                  <Slider
                    showValue={false}
                    size="sm"
                    aria-label={t('prefs.appearance.translucency')}
                    min={0}
                    max={100}
                    step={1}
                    value={[values().translucency]}
                    onChange={([value]) => updateSetting('theme_translucency', value!)}
                    onChangeEnd={flushSettings}
                  />
                </Knob>
                <Knob label={t('prefs.appearance.grain')} value={`${values().grain}%`}>
                  <Slider
                    showValue={false}
                    size="sm"
                    aria-label={t('prefs.appearance.grain')}
                    min={0}
                    max={100}
                    step={1}
                    value={[values().grain]}
                    onChange={([value]) => updateSetting('theme_grain', value!)}
                    onChangeEnd={flushSettings}
                  />
                </Knob>
              </Show>
              <Knob label={t('prefs.appearance.weight')}>
                <SegmentedControl
                  size="sm"
                  fill
                  aria-label={t('prefs.appearance.weight')}
                  value={values().weight}
                  onChange={(value) => updateSetting('theme_weight', value as never)}
                  options={(['light', 'regular', 'heavy'] as const).map((value) => ({ value, label: t(`prefs.appearance.weight-${value}`) }))}
                />
              </Knob>
              {/* The theme's own controls (Vesta's glow), declared in its definition. */}
              <For each={definition().extras ?? []}>
                {(extra) => <ExtraKnob extra={extra} values={values} />}
              </For>
            </Show>
            <Knob label={t('prefs.appearance.border')} value={`${lines()}px`}>
              <Slider
                showValue={false}
                size="sm"
                aria-label={t('prefs.appearance.border')}
                min={0}
                max={inPlace() && !draft() ? 6 : 3}
                step={0.5}
                disabled={!inPlace() && !canPaint()}
                value={[lines()]}
                onChange={([value]) => inPlace() && !draft() ? updateSetting('theme_border_width', value!) : shape({ border: value }, false)}
                onChangeEnd={([value]) => inPlace() && !draft() ? flushIfDone(true) : shape({ border: value })}
              />
            </Knob>
            <Knob label={t('prefs.appearance.window-effect')}>
              <Select
                size="sm"
                class="appearance-window-effect"
                aria-label={t('prefs.appearance.window-effect')}
                value={effects().includes(setting('theme_window_effect') as never) ? setting('theme_window_effect') : 'none'}
                onChange={(value) => updateSetting('theme_window_effect', value)}
                options={effects().map((effect) => ({
                  value: effect,
                  label: t(`prefs.appearance.effect-${effect.replaceAll('_', '-')}` as never),
                }))}
              />
            </Knob>
          </div>
        </Show>
      </section>
    </div>
  );
}
