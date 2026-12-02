import { themePresets, type ThemeValues } from './theme-model';
import { themeModes, type ThemeModes, type ThemeRecipe } from './theme-roles';
import type { ThemeTweaks } from './theme-tweaks';

interface AuthorThemeEntry {
  id: string;
  name: string;
  source: 'file' | 'vscode' | 'remix';
  origin?: string;
  /** Rust-validated, canonical styles. */
  css: string;
  /** The person's tweaks, kept beside the file (theme-tweaks.ts). Locked ones are dropped natively. */
  tweaks?: ThemeTweaks;
}

export type AuthorTheme = AuthorThemeEntry & (
  | { contractVersion: 1; base: ThemeValues; recipe?: undefined }
  | { contractVersion: 2; recipe: ThemeRecipe; base?: undefined }
);

interface BuiltinFineTune {
  id: string;
  source: 'builtin';
  fineTune: ThemeValues;
}

export interface AppearanceSnapshot {
  revision: number;
  builtIn: ThemeValues;
  selected: string;
  themes: (BuiltinFineTune | AuthorTheme)[];
  warning?: string;
  failedTheme?: string;
}

export interface AuthorThemePreview {
  token: string;
  expiresAt: number;
  candidate: AppearanceSnapshot;
}

export const MAX_THEME_FILE_BYTES = 256 * 1024;
export const DEFAULT_THEME_ID = 'vesta';

export function customThemes(snapshot: AppearanceSnapshot | undefined): AuthorTheme[] {
  return snapshot?.themes.filter((entry) => entry.source !== 'builtin') ?? [];
}

export function builtinValues(snapshot: AppearanceSnapshot | undefined, id: string): ThemeValues {
  const entry = snapshot?.themes.find((theme) => theme.id === id);
  return (entry?.source === 'builtin' ? entry.fineTune : undefined)
    ?? (themePresets.find((preset) => preset.id === id) ?? themePresets[0]!).values;
}

export function selectedAuthorTheme(snapshot: AppearanceSnapshot | undefined): AuthorTheme | undefined {
  return customThemes(snapshot).find((entry) => entry.id === snapshot?.selected);
}

/** A change to a custom theme that is not saved yet: its painted recipe or its tweaks. */
export interface ThemeDraft {
  id: string;
  recipe?: ThemeRecipe;
  tweaks?: ThemeTweaks;
}

export function withDraft(snapshot: AppearanceSnapshot | undefined, draft: ThemeDraft | undefined): AppearanceSnapshot | undefined {
  if (!snapshot || !draft) return snapshot;
  return {
    ...snapshot,
    themes: snapshot.themes.map((entry) => {
      if (entry.id !== draft.id || entry.source === 'builtin') return entry;
      const tweaked = draft.tweaks ? { ...entry, tweaks: draft.tweaks } : entry;
      return draft.recipe ? { ...tweaked, contractVersion: 2, recipe: draft.recipe, base: undefined } : tweaked;
    }),
  };
}

export function authorModes(entry: AuthorTheme): ThemeModes {
  if (entry.recipe) return themeModes(entry.recipe).modes;
  const mode = entry.base.mode;
  return mode === 'light' || mode === 'dark' ? mode : 'both';
}

/** Entire generated declarations are replaced together; only engine-owned inputs enter here. */
export function generatedThemeStyles(tokens: Record<string, string>): string {
  return '@layer theme.generated { :root { ' + Object.entries(tokens)
    .map(([key, value]) => key + ': ' + value + ';')
    .join('\n') + ' } }';
}

/** A late response must never restore a selection superseded by another window. */
export function isCurrentAppearance(current: AppearanceSnapshot | undefined, incoming: AppearanceSnapshot): boolean {
  return !current || incoming.revision >= current.revision;
}
