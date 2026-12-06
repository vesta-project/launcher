import type { MessageId } from '../../localization/messages';

/** Pure browse helpers: types, source capabilities, query normalisation and version choice. */

export type ResourceType = 'mod' | 'plugin' | 'modpack' | 'server' | 'resourcepack' | 'shader' | 'datapack' | 'world';
export type SourceId = 'modrinth' | 'curseforge' | 'smithed';
export type SortOrder = 'asc' | 'desc';
export type ReleaseType = 'release' | 'beta' | 'alpha';

/**
 * A release's label: its version number, unless another release reuses that number. Then
 * its title from the number on ("Aged 3.1.0 hotfix" → "3.1.0 hotfix") tells the two apart.
 */
export function releaseLabel(version: { version_number: string; name?: unknown }, all: readonly { version_number: string }[]): string {
  const number = version.version_number;
  const name = typeof version.name === 'string' ? version.name.trim() : '';
  if (!name || all.filter((other) => other.version_number === number).length < 2) return number;
  const at = name.indexOf(number);
  return at >= 0 ? name.slice(at) : `${number} ${name}`;
}
export const resourceTypes: ResourceType[] = ['mod', 'plugin', 'modpack', 'server', 'resourcepack', 'shader', 'datapack', 'world'];
export const loaderIds = ['fabric', 'forge', 'neoforge', 'quilt'] as const;
export const pluginLoaderIds = ['paper', 'spigot', 'bukkit', 'purpur', 'folia'] as const;
export type SideRequirement = 'required' | 'optional' | 'unsupported';
export const loadersForType = (type: ResourceType): readonly string[] => type === 'plugin' ? pluginLoaderIds : loaderIds;
export function defaultServerInstallDestination(project: Pick<ResourceProject, 'resource_type' | 'environment'>): 'server' | 'modpack' | 'both' {
  if (project.resource_type === 'plugin') return 'server';
  if (project.environment?.server_requirement === 'unsupported' || project.environment?.server === false) return 'modpack';
  if (project.environment?.client_requirement === 'unsupported' || project.environment?.client === false) return 'server';
  return 'both';
}
export const pageSizes = [20, 50, 100] as const;
export const maxBrowsePageSize = (source: SourceId) => source === 'curseforge' ? 50 : 100;
/** CurseForge refuses result windows past 10 000 entries. */
export const maxResultWindow = 10_000;

export interface Creator {
  kind: 'author' | 'organization';
  id: string;
  name: string;
  icon_url: string | null;
}

export interface ResourceProject {
  id: string;
  source: SourceId;
  resource_type: ResourceType;
  /** Every type the project ships builds for (Modrinth: a mod that also has a datapack and a plugin). */
  project_types?: ResourceType[];
  name: string;
  summary: string;
  description: string | null;
  icon_url: string | null;
  author: string;
  authors: string[];
  author_details?: {
    id: string;
    username: string;
    avatar_url: string | null;
    is_owner?: boolean;
    /** Provider wording ("Owner", "Developer", "Artist"…), shown as is. */
    role?: string;
  }[];
  organization?: { id: string; slug: string; name: string; icon_url: string | null } | null;
  download_count: number;
  follower_count: number;
  categories: string[];
  web_url: string;
  gallery: string[];
  featured_gallery?: string | null;
  published_at: string | null;
  updated_at: string | null;
  /** Extra links the provider lists: source, issues, wiki, Discord, donations. */
  links?: ProjectLink[];
  /** Where the project runs; absent when the provider does not say. */
  environment?: { client: boolean; server: boolean; client_requirement?: SideRequirement | null; server_requirement?: SideRequirement | null } | null;
  /** Modrinth server listings (`resource_type: 'server'`): address, content and the latest ping. */
  server?: ServerListing | null;
  [field: string]: unknown;
}

/** What a server listing plays: a vanilla game version range or one owner-set modpack version. */
export type ServerContent =
  | { kind: 'vanilla'; gameVersions: string[]; recommendedVersion: string | null }
  | { kind: 'modpack'; projectId: string; versionId: string; projectName: string | null; projectIcon: string | null };

/** The latest ping Modrinth recorded for a listing; `null` when it has none (offline or unchecked). */
export interface ServerPing {
  at: string;
  online: number;
  max: number;
  versionName: string | null;
  latencyMs: number | null;
}

/** Mirrors the host `ServerListing` (Modrinth v3 `minecraft_java_server` and `minecraft_server`). */
export interface ServerListing {
  address: string;
  content: ServerContent;
  ping: ServerPing | null;
  region: string | null;
  languages: string[];
  plays2w: number | null;
}

export interface ProjectLink {
  kind: string;
  label: string;
  url: string;
  donation?: boolean;
}

export type DependencyType = 'required' | 'optional' | 'incompatible' | 'embedded';

export interface ResourceDependency {
  project_id: string;
  version_id: string | null;
  file_name: string | null;
  dependency_type: DependencyType;
}

export interface ResourceVersionFile {
  url: string;
  file_name?: string;
  hash?: string;
  file_size?: number | null;
  /** `primary`, `datapack`, `resourcepack`… */
  role: string;
}

export interface ResourceVersionDetails {
  version: ResourceVersion;
  changelog: string | null;
  changelog_format: 'markdown' | 'html';
  changelog_status: 'available' | 'empty' | 'unavailable';
}

export interface ResourceVersion {
  id: string;
  project_id: string;
  version_number: string;
  /** The release's title (Modrinth), e.g. "Aged 3.1.0 hotfix". */
  name?: string | null;
  game_versions: string[];
  loaders: string[];
  download_url: string;
  file_name: string;
  release_type: ReleaseType;
  published_at?: string | null;
  files?: ResourceVersionFile[];
  dependencies?: ResourceDependency[];
  download_count?: number | null;
  file_size?: number | null;
  hash?: string;
  [field: string]: unknown;
}

export interface ResourceCategory {
  id: string;
  name: string;
  icon_url: string | null;
  project_type: ResourceType | null;
  parent_id: string | null;
  display_index: number | null;
}

export interface SearchResponse {
  hits: ResourceProject[];
  total_hits: number;
}

export interface SortOption {
  value: string;
  label: MessageId;
}

export interface SourceDescriptor {
  id: SourceId;
  label: string;
  /** Icon path understood by `<Icon>`. */
  icon: string;
  types: ResourceType[];
  defaultSort: string;
  sortOptions: SortOption[];
  /** Whether the host honours `sort_order` for this source. */
  sortOrder: boolean;
  /** Types that offer the client/server environment filter. */
  environmentTypes: ResourceType[];
}

const everything: ResourceType[] = ['mod', 'plugin', 'modpack', 'resourcepack', 'shader', 'datapack', 'world'];
/** Modrinth has no world projects; its server listings sit next to modpacks (CurseForge has none). */
const modrinthTypes: ResourceType[] = ['mod', 'plugin', 'modpack', 'server', 'resourcepack', 'shader', 'datapack'];

/** Mirrors the old launcher's source catalogue (and the Rust `SourceCapabilities`). */
export const sources: SourceDescriptor[] = [
  {
    id: 'modrinth',
    label: 'Modrinth',
    icon: 'branding/sources/modrinth',
    types: modrinthTypes,
    defaultSort: 'relevance',
    sortOptions: [
      { value: 'relevance', label: 'browse.sort-relevance' },
      { value: 'downloads', label: 'browse.sort-downloads' },
      { value: 'follows', label: 'browse.sort-follows' },
      { value: 'newest', label: 'browse.sort-newest' },
      { value: 'updated', label: 'browse.sort-updated' },
    ],
    sortOrder: false,
    environmentTypes: ['mod', 'modpack'],
  },
  {
    id: 'curseforge',
    label: 'CurseForge',
    icon: 'branding/sources/curseforge',
    types: everything,
    defaultSort: 'featured',
    sortOptions: [
      { value: 'featured', label: 'browse.sort-featured' },
      { value: 'popularity', label: 'browse.sort-popularity' },
      { value: 'updated', label: 'browse.sort-updated' },
      { value: 'newest', label: 'browse.sort-newest' },
      { value: 'rating', label: 'browse.sort-rating' },
      { value: 'name', label: 'browse.sort-name' },
      { value: 'author', label: 'browse.sort-author' },
      { value: 'total_downloads', label: 'browse.sort-total-downloads' },
    ],
    sortOrder: true,
    environmentTypes: [],
  },
  {
    id: 'smithed',
    label: 'Smithed',
    icon: 'branding/sources/smithed',
    types: ['datapack'],
    defaultSort: 'trending',
    sortOptions: [
      { value: 'trending', label: 'browse.sort-trending' },
      { value: 'downloads', label: 'browse.sort-downloads' },
      { value: 'alphabetically', label: 'browse.sort-name' },
      { value: 'newest', label: 'browse.sort-newest' },
    ],
    sortOrder: false,
    environmentTypes: [],
  },
];

export const sourceById = (id: SourceId): SourceDescriptor => sources.find((source) => source.id === id) ?? sources[0];
export const sourcesForType = (type: ResourceType) => sources.filter((source) => source.types.includes(type));
export const firstSourceForType = (type: ResourceType) => sourcesForType(type)[0] ?? sources[0];
export const supportsEnvironment = (source: SourceId, type: ResourceType) =>
  sourceById(source).environmentTypes.includes(type);
/** The types the host filters by loader; servers by their modpack's loader. */
export const typeUsesLoader = (type: ResourceType) =>
  type === 'mod' || type === 'modpack' || type === 'plugin' || type === 'server';
/** Server listings are joined, not installed: they take no install target. */
export const isServerType = (type: ResourceType) => type === 'server';
export const isResourceType = (value: unknown): value is ResourceType => resourceTypes.includes(value as ResourceType);
export const isSourceId = (value: unknown): value is SourceId => sources.some((source) => source.id === value);

/* ---- Query ---- */

export interface BrowseQuery {
  type: ResourceType;
  source: SourceId;
  text: string;
  gameVersion: string | null;
  loader: string | null;
  client: boolean;
  server: boolean;
  creator: Creator | null;
  categories: string[];
  sort: string;
  sortOrder: SortOrder;
  pageSize: number;
  page: number;
}

const blank = (value: string | null | undefined) => {
  const trimmed = value?.replace(/\s+/g, ' ').trim();
  return trimmed ? trimmed : null;
};

/** Drops everything the host would ignore so equivalent searches share one cache entry. */
export function normalizeQuery(query: BrowseQuery): BrowseQuery {
  const source = sourceById(query.source);
  const sortKnown = source.sortOptions.some((option) => option.value === query.sort);
  const environment = supportsEnvironment(query.source, query.type);
  return {
    type: query.type,
    source: query.source,
    text: blank(query.text) ?? '',
    gameVersion: blank(query.gameVersion),
    loader: typeUsesLoader(query.type) ? (blank(query.loader)?.toLowerCase() ?? null) : null,
    client: environment && query.client,
    server: environment && query.server,
    creator: query.creator,
    categories: [...new Set(query.categories)].sort(),
    sort: sortKnown ? query.sort : source.defaultSort,
    sortOrder: source.sortOrder ? query.sortOrder : 'desc',
    pageSize: Math.min(query.pageSize, maxBrowsePageSize(query.source)),
    page: Math.max(1, Math.floor(query.page) || 1),
  };
}

/** Key for everything that changes the result set; `withPage` adds the page window. */
export function queryKey(query: BrowseQuery, withPage = true): string {
  const q = normalizeQuery(query);
  return JSON.stringify([
    q.source,
    q.type,
    q.text,
    q.gameVersion,
    q.loader,
    q.client,
    q.server,
    q.creator ? [q.creator.kind, q.creator.id] : null,
    q.categories,
    q.sort,
    q.sortOrder,
    q.pageSize,
    withPage ? q.page : 0,
  ]);
}

/** Snake-case payload for `search_resources`. */
export function hostQuery(query: BrowseQuery) {
  const q = normalizeQuery(query);
  return {
    text: q.text || null,
    resource_type: q.type,
    offset: (q.page - 1) * q.pageSize,
    limit: q.pageSize,
    game_version: q.gameVersion,
    loader: q.loader,
    client: q.client,
    server: q.server,
    creator: q.creator,
    categories: q.categories.length ? q.categories : null,
    sort_by: q.sort,
    sort_order: q.sortOrder,
  };
}

export function pageCount(total: number, pageSize: number): number {
  const window = Math.min(total, maxResultWindow);
  return Math.max(1, Math.ceil(window / pageSize));
}

/** Number of active filters shown on the Filters button (text and sort are not filters). */
export function filterCount(query: BrowseQuery, hasTarget: boolean): number {
  const q = normalizeQuery(query);
  return (
    (hasTarget ? 1 : 0) +
    (q.gameVersion ? 1 : 0) +
    (q.loader ? 1 : 0) +
    (q.client ? 1 : 0) +
    (q.server ? 1 : 0) +
    (q.creator ? 1 : 0) +
    q.categories.length
  );
}

/* ---- Search operators ---- */

const loaderAliases: Record<string, string> = {
  paper: 'paper', spigot: 'spigot', bukkit: 'bukkit', purpur: 'purpur', folia: 'folia',
  forge: 'forge',
  fabric: 'fabric',
  quilt: 'quilt',
  neoforge: 'neoforge',
  neo: 'neoforge',
};
const completeVersion = /^\d+\.\d+(\.\d+)*([-+][\w.]+)?$/i;
const versionRange = /^\d+(\.\d+)+-\d+(\.\d+)+$/;

export interface ParsedOperators {
  remainder: string;
  gameVersion?: string;
  loader?: string;
  didExtract: boolean;
}

/**
 * Extracts `mc:1.21.1` (alias `version:`) and `loader:fabric|neo` from search text.
 * A token commits once whitespace follows it, or at the end of the text with `commitTrailing`
 * (Enter). Version ranges and unknown loaders stay in the text.
 */
export function parseOperators(input: string, options: { commitTrailing?: boolean } = {}): ParsedOperators {
  const pattern = /\b(mc|version|loader):(\S+)/gi;
  const result: ParsedOperators = { remainder: input, didExtract: false };
  const removals: [number, number][] = [];
  for (let match = pattern.exec(input); match; match = pattern.exec(input)) {
    const key = match[1].toLowerCase();
    const value = match[2];
    const start = match.index;
    const end = start + match[0].length;
    const atEnd = input.slice(end).trim() === '';
    const spaced = end < input.length && /\s/.test(input.charAt(end));
    if (!(spaced || (options.commitTrailing && atEnd))) continue;
    if (key === 'loader') {
      const loader = loaderAliases[value.toLowerCase()];
      if (!loader) continue;
      result.loader = loader;
    } else {
      if (versionRange.test(value) || !completeVersion.test(value)) continue;
      result.gameVersion = value;
    }
    removals.push([start, end]);
  }
  if (!removals.length) return result;
  let remainder = input;
  for (const [start, end] of removals.reverse()) remainder = remainder.slice(0, start) + remainder.slice(end);
  return { ...result, remainder: remainder.replace(/\s+/g, ' ').trim(), didExtract: true };
}

/* ---- Project URLs ---- */

export interface ProjectUrl {
  platform: SourceId;
  id: string;
}

/** CurseForge wraps outbound links in `/linkout?remoteUrl=`; this returns the destination. */
export function unwrapLinkout(url: string): string {
  try {
    const parsed = new URL(url);
    const remote = parsed.pathname === '/linkout' ? parsed.searchParams.get('remoteUrl') : null;
    if (!remote) return url;
    let decoded = decodeURIComponent(remote);
    if (decoded.includes('%')) {
      try {
        decoded = decodeURIComponent(decoded);
      } catch {
        // Keep the once-decoded value.
      }
    }
    return decoded;
  } catch {
    return url;
  }
}

/** Recognises Modrinth, CurseForge and Smithed project pages; anything else is `undefined`. */
export function parseProjectUrl(input: string): ProjectUrl | undefined {
  const text = input.trim();
  if (!/^https?:\/\//i.test(text) || /\s/.test(text)) return undefined;
  try {
    const url = new URL(unwrapLinkout(text));
    const host = url.hostname.toLowerCase();
    const parts = url.pathname.split('/').filter(Boolean);
    if (host === 'modrinth.com' || host.endsWith('.modrinth.com')) {
      const valid = ['mod', 'resourcepack', 'shader', 'datapack', 'modpack', 'plugin', 'server'];
      if (parts.length >= 2 && valid.includes(parts[0])) return { platform: 'modrinth', id: parts[1] };
    }
    if (host === 'www.curseforge.com' || host === 'curseforge.com') {
      if (parts.length >= 3 && parts[0] === 'minecraft') return { platform: 'curseforge', id: parts[2] };
    }
    if (host === 'minecraft.curseforge.com' && parts[0] === 'projects' && parts[1])
      return { platform: 'curseforge', id: parts[1] };
    if (
      (host === 'smithed.dev' ||
        host.endsWith('.smithed.dev') ||
        host === 'smithed.net' ||
        host.endsWith('.smithed.net')) &&
      parts[0] === 'packs' &&
      parts[1]
    )
      return { platform: 'smithed', id: parts[1] };
  } catch {
    // Not a URL after all.
  }
  return undefined;
}

/** Project page tabs; the description is the project's own path. */
export type ProjectTab = 'description' | 'gallery' | 'versions';
export const projectTabs: ProjectTab[] = ['description', 'gallery', 'versions'];
export const isProjectTab = (value: unknown): value is ProjectTab => projectTabs.includes(value as ProjectTab);

export const projectPath = (platform: string, id: string, tab: ProjectTab = 'description') =>
  `/browse/project/${encodeURIComponent(platform)}/${encodeURIComponent(id)}${tab === 'description' ? '' : `/${tab}`}`;

/**
 * A project with several builds is the type being browsed when it ships that one: from the Mods
 * tab VeinMiner is a mod, so its page, versions and install checks treat it as a mod.
 */
export function asBrowsedType<T extends Pick<ResourceProject, 'resource_type' | 'project_types'>>(project: T, type: ResourceType): T {
  return project.resource_type !== type && project.project_types?.includes(type) ? { ...project, resource_type: type } : project;
}

export const versionPath = (platform: string, id: string, versionId: string) =>
  `${projectPath(platform, id)}/version/${encodeURIComponent(versionId)}`;

/* ---- Categories ---- */

export interface CategoryItem {
  id: string;
  name: string;
  icon: string | null;
  index: number;
}
export interface CategoryGroup {
  /** Selectable parent id (CurseForge) or undefined for the flat/general group. */
  id?: string;
  name: string;
  icon: string | null;
  items: CategoryItem[];
}

/**
 * Modrinth names categories by their slug ("kitchen-sink"); CurseForge already sends titles.
 * Slug-like names are shown as titles ("Kitchen Sink"); anything with capitals is left alone.
 */
export function categoryDisplayName(name: string): string {
  if (/[A-Z]/.test(name)) return name;
  return name
    .replace(/[-_]+/g, ' ')
    .replace(/\b\p{L}[\p{L}\p{N}]*/gu, (word) => acronyms[word] ?? word.charAt(0).toUpperCase() + word.slice(1));
}
/** Words Modrinth's server categories use that read as acronyms, not names. */
const acronyms: Record<string, string> = { smp: 'SMP', pvp: 'PvP', pve: 'PvE', kitpvp: 'KitPvP', mmo: 'MMO', rpg: 'RPG', op: 'OP' };

const byIndex = (a: CategoryItem, b: CategoryItem) => a.index - b.index || a.name.localeCompare(b.name);
const asItem = (category: ResourceCategory): CategoryItem => ({
  id: category.id,
  name: categoryDisplayName(category.name),
  icon: category.icon_url,
  index: category.display_index ?? 0,
});

/** Modrinth lists loaders among its categories; they are loader filters, not facets. */
export const isLoaderCategory = (id: string) => ([...loaderIds, ...pluginLoaderIds] as readonly string[]).includes(id.toLowerCase());

export function categoriesForType(all: ResourceCategory[], type: ResourceType): ResourceCategory[] {
  return all.filter(
    (category) => (!category.project_type || category.project_type === type) && !isLoaderCategory(category.id),
  );
}

/** CurseForge nests categories under parents; Modrinth is one flat, alphabetical group. */
export function buildCategoryGroups(all: ResourceCategory[], source: SourceId): CategoryGroup[] {
  if (!all.length) return [];
  if (source !== 'curseforge') {
    const items = all.map(asItem).sort((a, b) => a.name.localeCompare(b.name));
    return [{ name: '', icon: null, items }];
  }
  const ids = new Set(all.map((category) => category.id));
  const top = all.filter((category) => !category.parent_id || !ids.has(category.parent_id));
  const groups: (CategoryGroup & { index: number })[] = [];
  const general: CategoryItem[] = [];
  for (const parent of top) {
    const children = all.filter((category) => category.parent_id === parent.id);
    if (children.length)
      groups.push({
        id: parent.id,
        name: parent.name,
        icon: parent.icon_url,
        index: parent.display_index ?? 0,
        items: children.map(asItem).sort(byIndex),
      });
    else general.push(asItem(parent));
  }
  groups.sort((a, b) => a.index - b.index || a.name.localeCompare(b.name));
  const result: CategoryGroup[] = groups;
  if (general.length) result.unshift({ name: '', icon: null, items: general.sort(byIndex) });
  return result;
}

/** The most useful categories for the quick row: top-level entries, host order, capped. */
export function quickCategories(all: ResourceCategory[], selected: string[], limit = 24): CategoryItem[] {
  const ids = new Set(all.map((category) => category.id));
  const top = all
    .filter((category) => !category.parent_id || !ids.has(category.parent_id))
    .map(asItem)
    .sort(byIndex)
    .slice(0, limit);
  const have = new Set(top.map((item) => item.id));
  const extra = selected
    .filter((id) => !have.has(id))
    .map((id) => {
      const found = all.find((category) => category.id === id);
      return found ? asItem(found) : { id, name: id, icon: null, index: 0 };
    });
  return [...extra, ...top];
}

/** A readable label for a category id carried on a project hit. */
export function categoryLabel(id: string, names: ReadonlyMap<string, string>): string {
  const known = names.get(id) ?? names.get(id.toLowerCase());
  if (known) return known;
  return categoryDisplayName(id);
}

/* ---- Compatibility and version selection ---- */

export interface InstallTarget {
  minecraftVersion: string;
  modloader: string;
}

export type Compatibility =
  | { kind: 'compatible' }
  | { kind: 'warning'; reason: 'fabric-on-quilt' | 'forge-on-neoforge' }
  | { kind: 'incompatible'; reason: 'vanilla' | 'loader' };

const loaderOf = (target: InstallTarget) => (target.modloader || 'vanilla').toLowerCase();

/** Cheap check from the project's own categories; versions refine it at install time. */
export function projectCompatibility(
  project: Pick<ResourceProject, 'categories'>,
  type: ResourceType,
  target: InstallTarget,
): Compatibility {
  if (type === 'plugin') return { kind: 'incompatible', reason: 'loader' };
  const loader = loaderOf(target);
  if (loader === 'vanilla') {
    return type === 'mod' || type === 'shader' ? { kind: 'incompatible', reason: 'vanilla' } : { kind: 'compatible' };
  }
  if (type !== 'mod') return { kind: 'compatible' };
  const declared = new Set(project.categories.map((category) => category.toLowerCase()));
  if (!loaderIds.some((id) => declared.has(id)) || declared.has(loader)) return { kind: 'compatible' };
  if (loader === 'quilt' && declared.has('fabric')) return { kind: 'warning', reason: 'fabric-on-quilt' };
  if (loader === 'neoforge' && declared.has('forge')) return { kind: 'warning', reason: 'forge-on-neoforge' };
  return { kind: 'incompatible', reason: 'loader' };
}

const normalizeMinecraft = (version: string) =>
  version.trim().endsWith('.0') ? version.trim().slice(0, -2) : version.trim();

export function gameVersionMatches(supported: readonly string[], target: string): boolean {
  const wanted = normalizeMinecraft(target);
  const line = wanted.split('.').slice(0, 2).join('.');
  return supported.some((version) => {
    const candidate = normalizeMinecraft(version);
    return candidate === wanted || candidate === `${line}.x`;
  });
}

function loaderMatches(version: ResourceVersion, type: ResourceType, target: InstallTarget): boolean {
    if (type === 'plugin') return false;
  const loader = loaderOf(target);
  const loaders = version.loaders.map((item) => item.toLowerCase());
  // Only mods are bound to the instance's loader; packs, shaders, worlds and data are not.
  if (type !== 'mod') return true;
  if (loader === 'vanilla') return false;
  if (loaders.includes(loader)) return true;
  if (loader === 'quilt') return loaders.includes('fabric');
  if (loader === 'neoforge') return loaders.includes('forge');
  return false;
}

const rank: Record<ReleaseType, number> = { release: 0, beta: 1, alpha: 2 };

export interface VersionChoice {
  version: ResourceVersion;
  /** The loader was taken from a compatible sibling (Fabric on Quilt, Forge on NeoForge). */
  borrowedLoader: boolean;
}

/**
 * The version to install into a target: the newest release matching its Minecraft version
 * (and loader for mods), falling back to beta then alpha builds. Prefers exact version tags
 * over `1.21.x` ranges within one stability tier.
 */
export function selectInstallVersion(
  versions: readonly ResourceVersion[],
  target: InstallTarget,
  type: ResourceType,
  source?: SourceId,
): VersionChoice | undefined {
  const compatible = versions.filter((version) => {
    if (
      type === 'datapack' &&
      source === 'modrinth' &&
      !version.loaders.some((item) => item.toLowerCase() === 'datapack')
    )
      return false;
    return gameVersionMatches(version.game_versions, target.minecraftVersion) && loaderMatches(version, type, target);
  });
  const exact = (version: ResourceVersion) => version.game_versions.includes(target.minecraftVersion);
  const time = (version: ResourceVersion) => String(version.published_at ?? '');
  const best = [...compatible].sort(
    (a, b) =>
      rank[a.release_type] - rank[b.release_type] ||
      Number(exact(b)) - Number(exact(a)) ||
      time(b).localeCompare(time(a)),
  )[0];
  if (!best) return undefined;
  const loader = loaderOf(target);
  return {
    version: best,
    borrowedLoader: type === 'mod' && !best.loaders.some((item) => item.toLowerCase() === loader),
  };
}

/** Mirrors the host artifact target rule, including companion datapack files. */
export function requiresWorldTarget(version: ResourceVersion, kind: ResourceType): boolean {
  return kind === 'datapack' || !!version.files?.some((file) =>
    ['datapack', 'data-pack'].includes(file.role.trim().toLowerCase()));
}

/** Whether the installed row differs from what would be installed now. */
export function updateAvailable(
  installed: { remote_version_id: string } | undefined,
  choice: VersionChoice | undefined,
): boolean {
  return !!installed && !!choice && installed.remote_version_id !== choice.version.id;
}

/** Providers sometimes withhold the file (third-party downloads off); only the website can serve it. */
export const hasDownloadableArtifact = (version: Pick<ResourceVersion, 'download_url' | 'files'>) =>
  version.files?.length
    ? version.files.every((file) => !!file.url?.trim())
    : !!version.download_url?.trim();

export const projectKey = (platform: string, id: string) => `${platform}:${id}`;

/** Creator filter for a hit's owner (organisation first), as the old launcher did. */
export function creatorOf(project: ResourceProject): Creator | undefined {
  if (project.organization)
    return {
      kind: 'organization',
      id: project.organization.id,
      name: project.organization.name,
      icon_url: project.organization.icon_url,
    };
  const owner = project.author_details?.find((author) => author.is_owner) ?? project.author_details?.[0];
  if (!owner?.id) return undefined;
  return { kind: 'author', id: owner.id, name: owner.username, icon_url: owner.avatar_url };
}

export const ownerName = (project: ResourceProject) =>
  project.organization?.name ||
  project.author_details?.find((author) => author.is_owner)?.username ||
  project.author ||
  project.authors[0] ||
  '';

/* ---- Formatting ---- */

export function formatCompact(value: number, locale?: string): string {
  return new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(value);
}

const units: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 86_400_000],
  ['month', 30 * 86_400_000],
  ['week', 7 * 86_400_000],
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
];

/** "3 days ago" style text; empty when the date is missing or invalid. */
export function formatRelative(date: string | null | undefined, now: number, locale?: string): string {
  const time = date ? Date.parse(date) : NaN;
  if (!Number.isFinite(time)) return '';
  const diff = time - now;
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  for (const [unit, size] of units) if (Math.abs(diff) >= size) return format.format(Math.round(diff / size), unit);
  return format.format(0, 'minute');
}

export function initialOf(name: string): string {
  const match = name.match(/[\p{L}\p{N}]/u);
  return (match ? match[0] : name.charAt(0) || '?').toUpperCase();
}

/* ---- Install bookkeeping ---- */

const decodeBase64Url = (value: string): string | undefined => {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return undefined;
  try {
    const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
    return new TextDecoder().decode(Uint8Array.from(atob(padded), (char) => char.charCodeAt(0)));
  } catch {
    return undefined;
  }
};

/**
 * Whether a `resource-install-error` task id belongs to an install. Task ids are
 * `download|v2|<target>|<platform>|<projectB64>|<versionB64>`, the older pipe form, or the
 * legacy `download_<target>_<project>_<version>`; unknown shapes never match.
 */
export function taskMatchesInstall(
  taskId: string,
  install: { instanceId: string; platform: string; projectId: string; versionId: string },
): boolean {
  const target = `instance-${install.instanceId}`;
  if (taskId.startsWith('download|')) {
    const parts = taskId.split('|');
    const v2 = parts[1] === 'v2';
    const fields = v2 ? parts.slice(2) : parts.slice(1);
    // v2: target, platform, project, version. Earlier: target, project, version.
    const [where, platform, project, version] = v2 ? fields : [fields[0], undefined, fields[1], fields[2]];
    const decoded = [project, version].map((field) => (field === undefined ? undefined : decodeBase64Url(field)));
    return (
      where === target &&
      (!platform || platform === install.platform.toLowerCase()) &&
      decoded[0] === install.projectId &&
      decoded[1] === install.versionId
    );
  }
  return taskId === `download_${target}_${install.projectId}_${install.versionId}`;
}

/* ---- Project page: versions ---- */

/** Brand names, so not translated. Unknown loaders are title-cased. */
const loaderNames: Record<string, string> = {
  fabric: 'Fabric',
  forge: 'Forge',
  neoforge: 'NeoForge',
  quilt: 'Quilt',
  liteloader: 'LiteLoader',
  iris: 'Iris',
  optifine: 'OptiFine',
  canvas: 'Canvas',
  vanilla: 'Vanilla',
  bukkit: 'Bukkit',
  paper: 'Paper',
  spigot: 'Spigot',
  folia: 'Folia',
  purpur: 'Purpur',
  sponge: 'Sponge',
  velocity: 'Velocity',
  bungeecord: 'BungeeCord',
  waterfall: 'Waterfall',
};
export const loaderLabel = (id: string) =>
  loaderNames[id.toLowerCase()] ?? id.replace(/[-_]+/g, ' ').replace(/\b\p{L}/gu, (letter) => letter.toUpperCase());

/** Loader tags that only restate the resource type; they are not shown as loaders. */
const typeTags = new Set(['minecraft', 'datapack', 'mrpack']);
/** The loaders worth showing for a version, in provider order without duplicates. */
export const displayLoaders = (loaders: readonly string[]) => [
  ...new Set(loaders.map((loader) => loader.toLowerCase()).filter((loader) => !typeTags.has(loader))),
];

const notGameVersions = new Set(['client', 'server', 'vanilla', ...typeTags, ...loaderIds]);
const releaseLike = /^\d+\.\d+/;

/** Orders Minecraft versions; release numbers sort above snapshots and other labels. */
export function compareGameVersions(a: string, b: string): number {
  const releaseA = releaseLike.test(a);
  const releaseB = releaseLike.test(b);
  if (releaseA !== releaseB) return releaseA ? 1 : -1;
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

/** The Minecraft versions among a version's tags (providers mix in loaders and sides), newest first. */
export function minecraftVersionsOf(tags: readonly string[]): string[] {
  const list = tags.map((tag) => tag.trim()).filter((tag) => tag && !notGameVersions.has(tag.toLowerCase()));
  return [...new Set(list)].sort((a, b) => compareGameVersions(b, a));
}

/** "1.21.4", "1.21.4, 1.21.1" or "1.20.1 – 1.21.4" for a newest-first list. */
export function summarizeGameVersions(newestFirst: readonly string[]): string {
  if (newestFirst.length <= 2) return newestFirst.join(', ');
  return `${newestFirst[newestFirst.length - 1]} – ${newestFirst[0]}`;
}

export type VersionFit =
  | { kind: 'fits'; borrowedLoader: boolean }
  | { kind: 'vanilla' | 'game' | 'loader' };

/** Whether one specific version can go into a target, and if not, why. */
export function versionFit(
  version: ResourceVersion,
  target: InstallTarget,
  type: ResourceType,
  source?: SourceId,
): VersionFit {
  const vanilla = loaderOf(target) === 'vanilla';
  if (vanilla && (type === 'mod' || type === 'shader')) return { kind: 'vanilla' };
  const choice = selectInstallVersion([version], target, type, source);
  if (choice) return { kind: 'fits', borrowedLoader: choice.borrowedLoader };
  return gameVersionMatches(version.game_versions, target.minecraftVersion) ? { kind: 'loader' } : { kind: 'game' };
}

export type InstanceFit =
  | { kind: 'fits'; choice?: VersionChoice; warning?: 'fabric-on-quilt' | 'forge-on-neoforge' }
  | { kind: 'incompatible'; reason: 'vanilla' | 'loader' | 'game-version' | 'no-version' };

/**
 * Whether a project can go into an instance, shared by the Browse picker and Copy to. With a
 * pinned version that version decides; otherwise the project's categories, then (when given)
 * its version list. Without versions the answer stays optimistic, as the install retries them.
 */
export function instanceFit(
  target: InstallTarget,
  input: { project: Pick<ResourceProject, 'categories'>; kind: ResourceType; source?: SourceId; versions?: readonly ResourceVersion[]; pinned?: ResourceVersion },
): InstanceFit {
  const { project, kind, source, versions, pinned } = input;
  if (pinned) {
    const fit = versionFit(pinned, target, kind, source);
    if (fit.kind !== 'fits') return { kind: 'incompatible', reason: fit.kind === 'game' ? 'game-version' : fit.kind };
    if (!fit.borrowedLoader) return { kind: 'fits' };
    return { kind: 'fits', warning: loaderOf(target) === 'quilt' ? 'fabric-on-quilt' : 'forge-on-neoforge' };
  }
  const compatibility = projectCompatibility(project, kind, target);
  if (compatibility.kind === 'incompatible') return { kind: 'incompatible', reason: compatibility.reason };
  const warning = compatibility.kind === 'warning' ? compatibility.reason : undefined;
  if (!versions) return { kind: 'fits', warning };
  const choice = selectInstallVersion(versions, target, kind, source);
  return choice ? { kind: 'fits', choice, warning } : { kind: 'incompatible', reason: 'no-version' };
}

export type ChannelFilter = 'all' | ReleaseType;

export interface VersionFilter {
  text: string;
  gameVersion: string | null;
  loader: string | null;
  channel: ChannelFilter;
  /** Only versions that fit the target instance. */
  fits: boolean;
}

export const emptyVersionFilter: VersionFilter = { text: '', gameVersion: null, loader: null, channel: 'all', fits: false };

const publishedTime = (version: ResourceVersion) => {
  const time = version.published_at ? Date.parse(version.published_at) : NaN;
  return Number.isFinite(time) ? time : 0;
};

/** Newest first; providers mostly send that order already, so equal dates keep theirs. */
export const sortVersions = (versions: readonly ResourceVersion[]) =>
  versions
    .map((version, index) => ({ version, index, time: publishedTime(version) }))
    .sort((a, b) => b.time - a.time || a.index - b.index)
    .map((entry) => entry.version);

/** The versions the list shows for a filter; `target` only matters when `fits` is on. */
export function filterVersions(
  newestFirst: readonly ResourceVersion[],
  filter: VersionFilter,
  context: { target?: InstallTarget; type: ResourceType; source: SourceId },
): ResourceVersion[] {
  const needle = filter.text.trim().toLowerCase();
  const loader = filter.loader?.toLowerCase();
  return newestFirst.filter((version) => {
    if (filter.channel !== 'all' && version.release_type !== filter.channel) return false;
    if (loader && !version.loaders.some((item) => item.toLowerCase() === loader)) return false;
    if (filter.gameVersion && !version.game_versions.includes(filter.gameVersion)) return false;
    if (
      needle &&
      !version.version_number.toLowerCase().includes(needle) &&
      !version.file_name.toLowerCase().includes(needle) &&
      !version.game_versions.some((game) => game.toLowerCase() === needle)
    )
      return false;
    if (filter.fits && context.target)
      return versionFit(version, context.target, context.type, context.source).kind === 'fits';
    return true;
  });
}

/** Every Minecraft version and loader across a project's versions, for the filter menus. */
export function versionFacets(versions: readonly ResourceVersion[]) {
  const games = new Set<string>();
  const loaders = new Set<string>();
  for (const version of versions) {
    for (const game of minecraftVersionsOf(version.game_versions)) games.add(game);
    for (const loader of displayLoaders(version.loaders)) loaders.add(loader);
  }
  return {
    gameVersions: [...games].sort((a, b) => compareGameVersions(b, a)),
    loaders: [...loaders].sort((a, b) => loaderLabel(a).localeCompare(loaderLabel(b))),
  };
}

/** The file installs use: the one marked primary, else the first. */
export function primaryFile(version: ResourceVersion): ResourceVersionFile | undefined {
  const files = version.files ?? [];
  return files.find((file) => file.role.toLowerCase() === 'primary') ?? files[0];
}

/** The files to list for a version; legacy cache rows only know their download URL. */
export function versionFiles(version: ResourceVersion): ResourceVersionFile[] {
  if (version.files?.length) return version.files;
  if (!version.download_url) return [];
  return [
    {
      url: version.download_url,
      file_name: version.file_name,
      hash: version.hash,
      file_size: version.file_size ?? null,
      role: 'primary',
    },
  ];
}

const byteUnits = ['byte', 'kilobyte', 'megabyte', 'gigabyte'] as const;
export function formatBytes(bytes: number | null | undefined, locale?: string): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return '';
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < byteUnits.length - 1) {
    value /= 1024;
    unit++;
  }
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: byteUnits[unit],
    unitDisplay: 'short',
    maximumFractionDigits: unit < 2 ? 0 : 1,
  }).format(value);
}

/** Descriptions from CurseForge are HTML; Modrinth and Smithed write Markdown. */
export const descriptionFormat = (project: Pick<ResourceProject, 'source'>): 'markdown' | 'html' =>
  project.source === 'curseforge' ? 'html' : 'markdown';

/** The project banner: the featured gallery image, else the first one. */
export const bannerOf = (project: Pick<ResourceProject, 'gallery' | 'featured_gallery'>) =>
  project.featured_gallery || project.gallery[0] || undefined;
