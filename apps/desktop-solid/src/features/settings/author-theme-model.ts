import type { ThemeValues } from './theme-model';
import type { ThemeRecipe } from './theme-roles';

/** Only Rust-validated, canonical styles are returned by the native theme commands. */
interface AuthorThemeEntry {
  id: string;
  name: string;
  css: string;
}

export type AuthorTheme = AuthorThemeEntry & (
  | { contractVersion: 1; base: ThemeValues; recipe?: undefined }
  | { contractVersion: 2; recipe: ThemeRecipe; base?: undefined }
);

export interface AppearanceSnapshot {
  revision: number;
  builtIn: ThemeValues;
  selected: string | null;
  imports: AuthorTheme[];
  warning?: string | null;
}

export interface AuthorThemePreview {
  token: string;
  expiresAt: number;
  candidate: AppearanceSnapshot;
}

export const MAX_THEME_FILE_BYTES = 256 * 1024;

export function selectedAuthorTheme(snapshot: AppearanceSnapshot | undefined): AuthorTheme | undefined {
  return snapshot?.imports.find((entry) => entry.id === snapshot.selected);
}

/** Entire generated declarations are replaced together; only engine-owned inputs enter here. */
export function generatedThemeStyles(tokens: Record<string, string>): string {
  return `@layer theme.generated { :root { ${Object.entries(tokens)
    .map(([key, value]) => `${key}: ${value};`)
    .join('\n')} } }`;
}

/** A late response must never restore a selection superseded by another window. */
export function isCurrentAppearance(
  current: AppearanceSnapshot | undefined,
  incoming: AppearanceSnapshot,
): boolean {
  return !current || incoming.revision >= current.revision;
}
