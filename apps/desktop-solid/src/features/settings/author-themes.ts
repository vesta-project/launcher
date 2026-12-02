import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { toast } from '@vesta/ui';
import { createSignal, onSettled, untrack } from 'solid-js';
import { t } from '../../localization';
import {
  builtinValues, customThemes, DEFAULT_THEME_ID, isCurrentAppearance, withDraft,
  type AppearanceSnapshot, type AuthorThemePreview, type ThemeDraft,
} from './author-theme-model';
import { themePresets, type ThemeValues } from './theme-model';
import { portableTheme, type PortableTheme } from './theme-export';
import { showThemePreviewPrompt } from './theme-preview-prompt';
import { swapTheme } from './theme-swap';
import type { ThemeRecipe } from './theme-roles';
import type { ThemeTweaks } from './theme-tweaks';

export const authorThemesAvailable = typeof window !== 'undefined' && isTauri();
export const startupAppearance = authorThemesAvailable
  ? (window as Window & { __VESTA_BOOTSTRAP__?: { appearance?: AppearanceSnapshot | null } }).__VESTA_BOOTSTRAP__?.appearance ?? undefined
  : undefined;
export const [appearanceSnapshot, setAppearanceSnapshot] = createSignal<AppearanceSnapshot | undefined>(undefined, { name: 'appearanceSnapshot' });
export const [authorThemePreview, setAuthorThemePreview] = createSignal<AuthorThemePreview | undefined>(undefined, { name: 'authorThemePreview' });
export const [authorThemesReady, setAuthorThemesReady] = createSignal(false, { name: 'authorThemesReady' });
export const [authorThemesError, setAuthorThemesError] = createSignal<string | undefined>(undefined, { name: 'authorThemesError' });

/**
 * A theme chosen on the shelf, painted at once while the store saves it. It stays until the store
 * has it: another save on the way (a slider's last value) must not show the old theme in between.
 * A failed save clears it, so the old theme comes back.
 */
const [pendingTheme, setPendingTheme] = createSignal<{ id: string; builtIn: ThemeValues } | undefined>(undefined, { name: 'pendingTheme' });

/** A change being dragged on a theme, shown everywhere until it is saved. */
export const [themeDraft, setThemeDraft] = createSignal<ThemeDraft | undefined>(undefined, { name: 'themeDraft' });

/**
 * What the launcher shows: the saved appearance, with a theme that is still saving and a change
 * that is still being dragged on top.
 */
export function shownAppearance(): AppearanceSnapshot | undefined {
  const snapshot = withDraft(appearanceSnapshot(), themeDraft());
  const pending = pendingTheme();
  if (!snapshot || !pending || pending.id === snapshot.selected) return snapshot;
  return { ...snapshot, selected: pending.id, builtIn: pending.builtIn };
}

/**
 * Show a theme before it is saved. CSS themes are skipped: they go through the Keep preview.
 * A theme on trial goes in the same paint. Returns a function that drops the pending look (after the save, or when it fails).
 */
export async function showThemeNow(id: string): Promise<() => void> {
  const snapshot = untrack(appearanceSnapshot);
  const entry = customThemes(snapshot).find((theme) => theme.id === id);
  const trial = untrack(authorThemePreview);
  if (!snapshot || (id === snapshot.selected && !trial) || entry?.css
    || (!entry && !themePresets.some((preset) => preset.id === id))) return () => {};
  // The colour mode is the launcher's own.
  const pending = { id, builtIn: { ...(entry?.base ?? builtinValues(snapshot, id)), mode: snapshot.builtIn.mode } };
  await swapTheme(() => {
    setPendingTheme(pending);
    if (trial) clearLocalPreview();
  });
  if (trial) void invoke('cancel_author_theme_preview', { token: trial.token }).catch(() => {});
  return () => { if (untrack(pendingTheme) === pending) setPendingTheme(undefined); };
}
let request = 0;
let previewRequest = 0;
let previewPrompt: ReturnType<typeof showThemePreviewPrompt> | undefined;
let previewTick: ReturnType<typeof setInterval> | undefined;
let keeping: string | undefined;
/** A trial that another theme is taking over from. Its look stays until the new one is ready. */
let replacing: string | undefined;
let previewConfirmation: Promise<void> | undefined;
let undoToast: { id: number; revision: number } | undefined;
let reportedStartupFailure = false;

function reportStartupFailure(name?: string) {
  if (reportedStartupFailure) return;
  reportedStartupFailure = true;
  toast.show({
    tone: 'warning',
    title: name && name !== 'Saved theme'
      ? t('prefs.appearance.theme-load-failed', { name })
      : t('prefs.appearance.saved-theme-load-failed'),
  });
}

function operationError(error: unknown) {
  toast.show({ title: t('prefs.appearance.theme-operation-failed'), description: String(error), tone: 'danger' });
}

export function acceptAppearance(snapshot: AppearanceSnapshot) {
  const current = untrack(appearanceSnapshot);
  if (!isCurrentAppearance(current, snapshot)) return;
  setAppearanceSnapshot(snapshot);
  if (!current && snapshot.failedTheme) reportStartupFailure(snapshot.failedTheme);
  if (undoToast && snapshot.revision !== undoToast.revision) {
    toast.dismiss(undoToast.id);
    undoToast = undefined;
  }
}

export async function refreshAuthorThemes(): Promise<AppearanceSnapshot> {
  const started = ++request;
  try {
    const snapshot = await invoke<AppearanceSnapshot>('get_author_theme_state');
    acceptAppearance(snapshot);
    if (started === request) {
      setAuthorThemesReady(true);
      setAuthorThemesError(undefined);
    }
    const current = untrack(appearanceSnapshot);
    return current && current.revision > snapshot.revision ? current : snapshot;
  } catch (error) {
    if (started === request) {
      setAuthorThemesError(String(error));
      if (!untrack(appearanceSnapshot) && (!startupAppearance || startupAppearance.failedTheme)) {
        reportStartupFailure(startupAppearance?.failedTheme);
      }
      clearLocalPreview();
    }
    throw error;
  }
}

function clearLocalPreview() {
  clearInterval(previewTick);
  setAuthorThemePreview(undefined);
  previewPrompt?.remove();
  previewPrompt = undefined;
}

export async function cancelAuthorThemePreview() {
  if (previewConfirmation) await previewConfirmation;
  ++previewRequest;
  const preview = untrack(authorThemePreview);
  clearLocalPreview();
  if (preview) await invoke('cancel_author_theme_preview', { token: preview.token });
}

async function keepPreview(preview: AuthorThemePreview) {
  if (untrack(authorThemePreview)?.token !== preview.token || keeping) return;
  keeping = preview.token;
  try {
    const snapshot = await invoke<AppearanceSnapshot>('confirm_author_theme_preview', { token: preview.token });
    acceptAppearance(snapshot);
  } catch (error) {
    operationError(error);
    await refreshAuthorThemes().catch(() => {});
  } finally {
    keeping = undefined;
    if (untrack(authorThemePreview)?.token === preview.token) clearLocalPreview();
  }
}

/** Anything done with a theme on trial keeps it: the prompt never stands in the way. */
export function keepThemePreview(): Promise<void> {
  const preview = untrack(authorThemePreview);
  if (!preview) return previewConfirmation ?? Promise.resolve();
  return previewConfirmation ??= keepPreview(preview).finally(() => { previewConfirmation = undefined; });
}

async function previewTheme(id: string, revision: number, started: number) {
  const preview = await invoke<AuthorThemePreview>('begin_author_theme_preview', {
    id, expectedRevision: revision,
  });
  const valid = () => started === previewRequest && document.visibilityState !== 'hidden' &&
    untrack(appearanceSnapshot)?.revision === revision && preview.expiresAt > Date.now();
  if (!valid()) {
    await invoke('cancel_author_theme_preview', { token: preview.token });
    return;
  }
  const applied = await swapTheme(() => {
    if (!valid()) return false;
    setAuthorThemePreview(preview);
    return true;
  });
  if (!applied) {
    await invoke('cancel_author_theme_preview', { token: preview.token });
    return;
  }
  if (untrack(authorThemePreview)?.token !== preview.token) return;
  previewPrompt = showThemePreviewPrompt(
    () => void keepThemePreview(),
    () => void cancelAuthorThemePreview().catch(operationError),
  );
  const countdown = () => {
    const remaining = preview.expiresAt - Date.now();
    if (remaining <= 0) {
      if (!keeping) void cancelAuthorThemePreview().catch(operationError);
    } else {
      previewPrompt?.update(remaining);
    }
  };
  previewTick = setInterval(countdown, 250);
  countdown();
}

async function change(command: string, args: Record<string, unknown>, revision: number) {
  try {
    const snapshot = await invoke<AppearanceSnapshot>(command, { ...args, expectedRevision: revision });
    acceptAppearance(snapshot);
    return snapshot;
  } catch (error) {
    await refreshAuthorThemes().catch(() => {});
    throw error;
  }
}

async function mutate(command: string, args: Record<string, unknown> = {}) {
  const current = await refreshAuthorThemes();
  return change(command, args, current.revision);
}

function offerUndo(title: string, revision: number) {
  if (untrack(appearanceSnapshot)?.revision !== revision) return;
  if (undoToast) toast.dismiss(undoToast.id);
  const id = toast.show({
    title,
    duration: 8000,
    actions: [{
      label: t('prefs.appearance.undo'),
      onClick: () => void change('undo_author_theme_change', {}, revision).catch(operationError),
    }],
    onDismiss: () => {
      clearTimeout(expiry);
      if (undoToast?.id === id) undoToast = undefined;
    },
  });
  const expiry = setTimeout(() => toast.dismiss(id), 8000);
  undoToast = { id, revision };
}

export async function selectTheme(id: string) {
  if (previewConfirmation) await previewConfirmation;
  const started = ++previewRequest;
  const trial = untrack(authorThemePreview);
  const endTrial = () => {
    if (trial && untrack(authorThemePreview)?.token === trial.token) clearLocalPreview();
    if (trial && replacing === trial.token) replacing = undefined;
  };
  try {
    if (trial) {
      // Its prompt and timer go now, its look when the next theme is painted.
      replacing = trial.token;
      clearInterval(previewTick);
      previewPrompt?.remove();
      await invoke('cancel_author_theme_preview', { token: trial.token });
    }
    const current = await refreshAuthorThemes();
    if (started !== previewRequest || (id === current.selected && !current.failedTheme)) return;
    const entry = customThemes(current).find((theme) => theme.id === id);
    if (entry?.css) await previewTheme(id, current.revision, started);
    else await saveSelection(id, current, entry?.name);
  } finally {
    endTrial();
  }
}

async function saveSelection(id: string, current: AppearanceSnapshot, customName: string | undefined) {
  const snapshot = await change('select_author_theme', { id }, current.revision);
  const name = customName ?? themePresets.find((preset) => preset.id === id)?.name ?? 'Vesta';
  offerUndo(t('prefs.appearance.theme-applied', { name }), snapshot.revision);
}

/** `ready` runs once the theme shows, before it is saved. */
export async function useDefaultTheme(ready: () => Promise<unknown>) {
  const settle = await showThemeNow(DEFAULT_THEME_ID);
  try {
    await ready().catch(() => undefined);
    await selectTheme(DEFAULT_THEME_ID);
  } catch (error) {
    operationError(error);
  } finally {
    settle();
  }
}

export const themeFileExtensions = ['vestatheme', 'css', 'json', 'jsonc', 'vsix'];

export interface ThemePackageChoices {
  filename: string;
  themes: PortableTheme[];
}

interface ThemeImportResult {
  snapshot: AppearanceSnapshot | null;
  applied: string | null;
  packages: ThemePackageChoices[];
}

export async function pickAuthorTheme() {
  const { open } = await import('@tauri-apps/plugin-dialog');
  const path = await open({
    filters: [{ name: t('prefs.appearance.themes'), extensions: themeFileExtensions }],
  });
  return path === null ? undefined : importDroppedThemes([path]);
}

export async function importDroppedThemes(paths: string[]) {
  const current = await refreshAuthorThemes();
  try {
    const result = await invoke<ThemeImportResult>('import_dropped_author_themes', {
      paths, expectedRevision: current.revision,
    });
    if (result.snapshot) {
      acceptAppearance(result.snapshot);
      if (result.applied) {
        offerUndo(t('prefs.appearance.theme-applied', { name: result.applied }), result.snapshot.revision);
      } else {
        toast.show({ title: t('prefs.appearance.imported-success'), duration: 4000 });
      }
    }
    return result.packages;
  } catch (error) {
    await refreshAuthorThemes().catch(() => {});
    throw error;
  }
}

export async function importVSCodeThemeChoice(theme: PortableTheme) {
  const snapshot = await mutate('import_vscode_theme_choice', { theme });
  offerUndo(t('prefs.appearance.theme-applied', { name: theme.name }), snapshot.revision);
}

export async function removeAuthorTheme(id: string) {
  const current = await refreshAuthorThemes();
  const entry = customThemes(current).find((theme) => theme.id === id);
  if (!entry) return;
  const snapshot = await change('remove_author_theme', { id }, current.revision);
  offerUndo(t('prefs.appearance.theme-removed', { name: entry.name }), snapshot.revision);
}

async function copyTheme(id: string, select: boolean) {
  const current = await refreshAuthorThemes();
  const builtinName = themePresets.find((preset) => preset.id === id)?.name;
  const result = await invoke<{ id: string; snapshot: AppearanceSnapshot }>('remix_author_theme', {
    id, builtinName, select, expectedRevision: current.revision,
  });
  acceptAppearance(result.snapshot);
  return result;
}

/** A copy of any theme, next to it on the shelf. The selection stays where it is. */
export const duplicateTheme = (id: string) => copyTheme(id, false);

/** Make it your own: a copy of the applied theme as it looks now, applied, with one Undo for both. */
export async function makeThemeOwn(id: string) {
  const { id: copy, snapshot } = await copyTheme(id, true);
  const name = customThemes(snapshot).find((theme) => theme.id === copy)?.name ?? '';
  offerUndo(t('prefs.appearance.made-own', { name }), snapshot.revision);
}

/** Save the painted colours or background of one of the person's own themes. */
export const paintTheme = (id: string, recipe: ThemeRecipe) =>
  mutate('paint_author_theme', { id, recipe: { type: 'vesta-theme', formatVersion: 2, name: 'Draft', ...recipe } });

/** Keep tweaks to an imported or hand-made theme, without a copy. Undefined clears them (Reset). */
export const tweakAuthorTheme = (id: string, tweaks: ThemeTweaks | undefined) => mutate('tweak_author_theme', { id, tweaks: tweaks ?? null });

export const renameAuthorTheme = (id: string, name: string) => mutate('rename_author_theme', { id, name });

export async function exportTheme(id: string) {
  const current = await refreshAuthorThemes();
  const entry = customThemes(current).find((theme) => theme.id === id);
  const preset = themePresets.find((theme) => theme.id === id);
  const portable = entry?.recipe ? undefined : portableTheme(
    entry?.base ?? builtinValues(current, id), entry?.name ?? preset?.name ?? 'Vesta', !!entry?.css,
  );
  return invoke<boolean>('export_author_theme', { id, portable, expectedRevision: current.revision });
}

export async function persistBuiltInTheme(updates: Record<string, unknown>, selection?: string) {
  const current = await refreshAuthorThemes();
  if (selection && current.selected !== selection) throw new Error(t('prefs.appearance.selection-changed'));
  return change('update_rewrite_theme', { updates }, current.revision);
}

/** Subscribe before loading. Never mirror author CSS into localStorage. */
export function useAuthorThemeSync() {
  if (!authorThemesAvailable) return;
  onSettled(() => {
    let disposed = false;
    const stops: (() => void)[] = [];
    const refresh = () => {
      if (!disposed) void refreshAuthorThemes().catch(() => {});
    };
    const leaving = () => void cancelAuthorThemePreview().catch(() => {});
    const visibility = () => {
      if (document.visibilityState === 'hidden') leaving();
      else refresh();
    };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('focus', refresh);
    window.addEventListener('pagehide', leaving);
    void Promise.all([
      listen('rewrite-theme-updated', refresh),
      listen<{ token: string }>('author-theme-preview-ended', (event) => {
        const { token } = event.payload;
        if (untrack(authorThemePreview)?.token === token && keeping !== token && replacing !== token) {
          clearLocalPreview();
          refresh();
        }
      }),
    ]).then((listeners) => {
      if (disposed) for (const stop of listeners) stop();
      else { stops.push(...listeners); refresh(); }
    }).catch((error) => {
      setAuthorThemesError(String(error));
      refresh();
    });
    return () => {
      disposed = true;
      ++request;
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pagehide', leaving);
      for (const stop of stops) stop();
      leaving();
    };
  });
}
