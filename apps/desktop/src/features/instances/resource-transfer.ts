// Copy or move resources between instances and servers. A resource with a provider identity is
// re-installed at the target in the version that fits it (the source's own version when it
// does), so the target keeps normal tracked metadata. Anything else is copied as a file: into
// an instance through the local resource import (datapacks go to a watched world folder), onto
// a server through the file upload. Pack resources are only ever copied.
//
// Whether something fits a destination uses the same checks as installing from Browse:
// `instanceFit` for instances and `targetStates` for servers.
import type { ResourceProject, ResourceType, ResourceVersion, SourceId } from '../browse/browse-model';
import { instanceFit } from '../browse/browse-model';
import { serverVersion, targetStates, type ServerTarget } from '../browse/install-targets';
import type { InstalledResource } from './details';
import type { ServerContentEntry, ServerContentKind } from '../servers/native-content';
import type { MessageId } from '../../localization/messages';

export type TransferMode = 'copy' | 'move';
export type TransferKind = 'mod' | 'plugin' | 'datapack' | 'resourcepack' | 'shader';
export type ConflictPolicy = 'skip' | 'replace' | 'keep';

/** Where an item's bytes are; native code resolves the actual file. */
export type TransferOrigin =
  | { kind: 'instance'; instanceId: number; resourceId: number }
  | { kind: 'server'; connectionId: string; path: string; sha256: string | null; contentKind: ServerContentKind };

/** What the checks read about a project: its categories (loaders) and sides. */
export type ProjectFacts = Pick<ResourceProject, 'categories' | 'environment'> & Record<string, unknown>;

export interface TransferItem {
  key: string;
  /** The id the source knows it by: an instance resource id or a server path. */
  ref: string;
  name: string;
  filename: string;
  kind: TransferKind;
  project?: { source: 'modrinth' | 'curseforge' | 'smithed'; id: string };
  /** The source's own version, preferred at the target when it fits. */
  versionId?: string;
  /** Move takes only what the user added; pack resources stay and are copied. */
  movable: boolean;
  origin: TransferOrigin;
  /** What is known about an untracked file without its project (a server's declared loader). */
  facts?: ProjectFacts;
  /** For comparing with what a target already has: the version shown, size and server hash. */
  version?: string;
  sizeKb?: number;
  sha256?: string | null;
}

/** One file's side of a conflict, as shown. */
export interface ConflictSide { version?: string; versionId?: string; filename: string; sizeKb?: number }

/** Provider data for an item, loaded once per dialog; missing while loading or offline. */
export interface ItemInfo { project?: ResourceProject; versions?: ResourceVersion[] }
export type InfoMap = ReadonlyMap<string, ItemInfo>;

/** A destination. Conflict data (`installed`, `items`, `world`) is read once it is chosen. */
export type TransferTarget =
  | {
    kind: 'instance'; id: string; name: string; minecraftVersion: string; modloader: string;
    /** What the instance has installed, for conflicts. */
    installed?: InstanceInstalled[];
  }
  | {
    kind: 'server'; id: string; name: string; server: ServerTarget;
    items?: readonly ServerContentEntry[];
    /** The world folder datapacks go into; null when the server has none. */
    world?: string | null;
  };

/** An instance's installed resource as conflicts see it; fields beyond the id may be unknown. */
export interface InstanceInstalled {
  id: number; platform: string; remoteId: string;
  versionId?: string; version?: string; filename?: string; kind?: string; sizeKb?: number;
}

export type Route = 'provider' | 'file';
/** Whether an item can go, how, and what to tell the user. */
export type ItemCheck =
  | { ok: true; route: Route; warning?: MessageId }
  | { ok: false; reason: MessageId };

export interface ImportSummary { items: TransferItem[]; added: number; duplicates: number; skipped: number; failed: boolean }
export interface TransferResult {
  copied: TransferItem[];
  moved: TransferItem[];
  skipped: { item: TransferItem; reason: MessageId }[];
  /** Files copied into an instance in one import; its counts are per batch, not per item. */
  imported?: ImportSummary;
}

const serverContentKinds: Record<TransferKind, ServerContentKind> = {
  mod: 'mod', plugin: 'plugin', datapack: 'datapack', resourcepack: 'resource_pack', shader: 'shader',
};
const kb = (bytes: string | number) => (Number.isFinite(Number(bytes)) ? Math.ceil(Number(bytes) / 1024) : undefined);
const withoutDisabled = (name: string) => name.replace(/\.disabled$/i, '');

export const transferKindOf = (kind: ServerContentKind): TransferKind =>
  kind === 'resource_pack' ? 'resourcepack' : kind;

/** An instance's installed resource as a transfer item. */
export function instanceItem(instanceId: string, resource: InstalledResource, versionId?: string): TransferItem {
  return {
    key: `instance:${instanceId}:${resource.id}`, ref: resource.id, name: resource.name, filename: resource.filename, kind: resource.kind,
    project: resource.project, versionId, movable: !resource.bundled && !resource.readOnly,
    origin: { kind: 'instance', instanceId: Number(instanceId), resourceId: Number(resource.id) },
    version: resource.version || undefined, sizeKb: resource.sizeKb,
  };
}

/** A server content entry as a transfer item. Only verified provider identity is trusted. */
export function serverItem(connectionId: string, entry: ServerContentEntry, name?: string): TransferItem {
  const loader = entry.declared?.loader?.toLowerCase();
  return {
    key: `server:${connectionId}:${entry.path}`, ref: entry.path, name: name ?? entry.declared?.name ?? entry.filename, filename: entry.filename,
    kind: transferKindOf(entry.kind),
    project: entry.provider ? { source: entry.provider.provider, id: entry.provider.projectId } : undefined,
    versionId: entry.provider?.versionId, movable: !entry.modpackOwned,
    origin: { kind: 'server', connectionId, path: entry.path, sha256: entry.sha256, contentKind: entry.kind },
    version: entry.declared?.version ?? undefined, sizeKb: kb(entry.size), sha256: entry.sha256,
    // The jar's own loader declaration stands in for project categories.
    facts: loader ? { categories: [loader], environment: undefined } : undefined,
  };
}

const unchecked: MessageId = 'transfer.warning-unchecked';
const noFacts: ProjectFacts = { categories: [], environment: undefined };

/**
 * Whether an item can go to this target, using the Browse install checks. Tracked items are
 * checked against their project and versions; untracked files only by type and any loader the
 * file declares, and a mod without one is copied with a warning.
 */
export function checkItem(item: TransferItem, target: TransferTarget, info?: ItemInfo): ItemCheck {
  const tracked = !!item.project;
  const facts: ProjectFacts = info?.project ?? item.facts ?? noFacts;
  const warn = (warning?: MessageId) => (warning ? { warning } : {});
  if (target.kind === 'instance') {
    if (item.kind === 'plugin') return { ok: false, reason: 'transfer.reason-plugin' };
    const place = { minecraftVersion: target.minecraftVersion, modloader: target.modloader || 'vanilla' };
    // Datapacks belong to a world: the import asks which one and keeps it watched.
    const route: Route = tracked && item.kind !== 'datapack' ? 'provider' : 'file';
    const fit = instanceFit(place, {
      project: facts, kind: item.kind, source: item.project?.source,
      versions: route === 'provider' ? info?.versions : undefined,
    });
    if (fit.kind === 'incompatible') return { ok: false, reason: `browse.reason-${fit.reason}` };
    const knownFacts = tracked || !!item.facts;
    return { ok: true, route, ...warn(fit.warning ? `browse.reason-${fit.warning}` : !knownFacts && item.kind === 'mod' ? unchecked : undefined) };
  }
  // Resource packs and shaders on a server need the pack hosting flow (VES-238).
  if (item.kind === 'resourcepack' || item.kind === 'shader') return { ok: false, reason: 'transfer.reason-unsupported' };
  const route: Route = tracked && item.project!.source !== 'smithed' ? 'provider' : 'file';
  const state = targetStates(target.server, {
    project: { ...facts, source: (item.project?.source ?? 'modrinth') as SourceId },
    kind: item.kind,
    versions: route === 'provider' ? info?.versions : undefined,
  }).server;
  if (!state.available) return { ok: false, reason: `browse.target-reason-${state.reason}` as MessageId };
  if (item.kind === 'datapack' && target.world === null) return { ok: false, reason: 'transfer.reason-no-world' };
  return { ok: true, route, ...warn(!tracked && !item.facts && item.kind === 'mod' ? unchecked : undefined) };
}

/** Where a file copy lands on a server. */
export function serverPath(item: TransferItem, target: Extract<TransferTarget, { kind: 'server' }>, filename = item.filename) {
  const folder = item.kind === 'datapack' ? `${target.world ?? 'world'}/datapacks` : item.kind === 'plugin' ? 'plugins' : 'mods';
  return `${folder}/${filename}`;
}

/** What the target already has in this item's place, if anything. */
export type TransferConflict =
  | { kind: 'instance'; resourceId: number; row: InstanceInstalled }
  | { kind: 'server'; entry: ServerContentEntry };

/**
 * What the target already has in this item's place: the same project, or for an untracked
 * file the same file name. Datapacks go into a world the import picks, so they never clash here.
 */
export function transferConflict(item: TransferItem, target: TransferTarget): TransferConflict | undefined {
  if (target.kind === 'instance') {
    if (item.kind === 'datapack' || item.kind === 'plugin') return undefined;
    const project = item.project;
    const name = withoutDisabled(item.filename).toLowerCase();
    const row = (project ? target.installed?.find((entry) => entry.platform === project.source && entry.remoteId === project.id) : undefined)
      ?? target.installed?.find((entry) => (!entry.kind || entry.kind === item.kind) && !!entry.filename
        && withoutDisabled(entry.filename).toLowerCase() === name);
    return row ? { kind: 'instance', resourceId: row.id, row } : undefined;
  }
  const items = target.items ?? [];
  const path = serverPath(item, target);
  const kind = serverContentKinds[item.kind];
  const entry = items.find((entry) => entry.path === path) ?? (item.project
    ? items.find((entry) => entry.kind === kind && entry.provider?.projectId === item.project!.id && entry.provider.provider === item.project!.source)
    : undefined);
  return entry ? { kind: 'server', entry } : undefined;
}

/** `name (2).ext`, the first one the server does not have. */
export function keepBothName(filename: string, taken: (name: string) => boolean) {
  const dot = filename.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [filename.slice(0, dot), filename.slice(dot)] : [filename, ''];
  for (let n = 2; n < 1000; n++) {
    const name = `${stem} (${n})${ext}`;
    if (!taken(name)) return name;
  }
  return undefined;
}

/**
 * Both sides of a conflict and whether they are the same: an exact hash match when both hashes
 * are known, else the same provider version, else the same version text, and only when no
 * version is known the same file name and size.
 */
export function compareConflict(item: TransferItem, conflict: TransferConflict): { here: ConflictSide; there: ConflictSide; same: boolean } {
  const here: ConflictSide = { version: item.version, versionId: item.versionId, filename: item.filename, sizeKb: item.sizeKb };
  const there: ConflictSide = conflict.kind === 'server'
    ? { version: conflict.entry.declared?.version ?? undefined, versionId: conflict.entry.provider?.versionId, filename: conflict.entry.filename, sizeKb: kb(conflict.entry.size) }
    : { version: conflict.row.version, versionId: conflict.row.versionId, filename: conflict.row.filename ?? item.filename, sizeKb: conflict.row.sizeKb };
  const theirs = conflict.kind === 'server' ? conflict.entry.sha256 : undefined;
  if (item.sha256 && theirs) return { here, there, same: item.sha256 === theirs };
  if (here.versionId && there.versionId) return { here, there, same: here.versionId === there.versionId };
  if (here.version && there.version) return { here, there, same: here.version === there.version };
  return { here, there, same: sameFile(here, there) };
}
const sameFile = (a: ConflictSide, b: ConflictSide) =>
  withoutDisabled(a.filename).toLowerCase() === withoutDisabled(b.filename).toLowerCase()
  && a.sizeKb !== undefined && a.sizeKb === b.sizeKb;

/**
 * What can be done about a conflict. Tracked items install a version, so there is no second
 * copy to keep. An instance keeps both of a plain file by importing it as "name (2).jar" and
 * can't swap one in place yet. A server file without a hash can't be safely replaced.
 */
export function conflictChoices(target: TransferTarget, route: Route, conflict: TransferConflict): ConflictPolicy[] {
  if (route === 'provider') return ['skip', 'replace'];
  if (target.kind === 'instance') return ['skip', 'keep'];
  return conflict.kind === 'server' && conflict.entry.sha256 ? ['skip', 'replace', 'keep'] : ['skip', 'keep'];
}

/** The version to install at the target: the source's own when it fits, else the best that does. */
export function transferVersion(
  versions: readonly ResourceVersion[], item: Pick<TransferItem, 'kind' | 'project'>, target: TransferTarget, preferredId?: string,
): ResourceVersion | undefined {
  const type = item.kind as ResourceType;
  const source = item.project?.source;
  const fits = (list: readonly ResourceVersion[]) => {
    if (target.kind === 'server') return serverVersion(list, target.server, type, source);
    const fit = instanceFit(
      { minecraftVersion: target.minecraftVersion, modloader: target.modloader || 'vanilla' },
      { project: noFacts, kind: type, source, versions: list },
    );
    return fit.kind === 'fits' ? fit.choice?.version : undefined;
  };
  const preferred = preferredId ? versions.find((version) => version.id === preferredId) : undefined;
  if (preferred && fits([preferred])) return preferred;
  return fits(versions);
}

/** Counts of items that cannot go, and the reason most of them share, for a destination row. */
export function targetSummary(items: readonly TransferItem[], target: TransferTarget, info: InfoMap) {
  const reasons = new Map<MessageId, number>();
  for (const item of items) {
    const check = checkItem(item, target, info.get(item.key));
    if (!check.ok) reasons.set(check.reason, (reasons.get(check.reason) ?? 0) + 1);
  }
  const blocked = [...reasons.values()].reduce((sum, count) => sum + count, 0);
  const reason = [...reasons.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  return { blocked, reason };
}

export interface ImportOutcome { added: number; duplicates: number; skipped: number; cancelled: boolean; error: string | null }

export interface TransferPorts {
  versions: (source: string, projectId: string) => Promise<ResourceVersion[]>;
  project: (source: string, projectId: string) => Promise<ResourceProject>;
  /** Resolves once the resource is really installed. */
  installInstance: (instanceId: string, project: ResourceProject, version: ResourceVersion, type: ResourceType, replaceId?: number) => Promise<unknown>;
  /**
   * Resolves once the server has accepted the install. `false` means it is only queued (it
   * applies when the game next stops), so a move keeps the original until then.
   */
  installServer: (connectionId: string, request: { provider: 'modrinth' | 'curseforge'; projectId: string; versionId: string; kind: ServerContentKind; path?: string; expectedSha256?: string }) => Promise<boolean | void>;
  /** Copies files into an instance in one import and resolves with its result. */
  importFiles: (instanceId: string, origins: TransferOrigin[]) => Promise<ImportOutcome>;
  /** Uploads one item's file to a server path; `expectedSha256` null creates only. */
  uploadFile: (connectionId: string, origin: TransferOrigin, path: string, expectedSha256: string | null) => Promise<unknown>;
  /** Removes moved items from where they came from. */
  remove: (items: TransferItem[]) => Promise<unknown> | unknown;
}

export async function runTransfer(
  items: readonly TransferItem[], target: TransferTarget, mode: TransferMode, ports: TransferPorts,
  policy: ConflictPolicy | ((item: TransferItem) => ConflictPolicy) = 'skip', info: InfoMap = new Map(),
): Promise<TransferResult> {
  const choose = typeof policy === 'function' ? policy : () => policy;
  const result: TransferResult = { copied: [], moved: [], skipped: [] };
  const landed: TransferItem[] = [];
  // Accepted but not written yet: counted as copied, so a move never removes their originals.
  const queued = new Set<TransferItem>();
  const skip = (item: TransferItem, reason: MessageId) => result.skipped.push({ item, reason });
  const imports: TransferItem[] = [];
  const taken = new Set(target.kind === 'server' ? (target.items ?? []).map((entry) => entry.path) : []);
  for (const item of items) {
    const known = info.get(item.key);
    const check = checkItem(item, target, known);
    if (!check.ok) { skip(item, check.reason); continue; }
    const route = check.route;
    const conflict = transferConflict(item, target);
    // A choice this conflict doesn't offer counts as skip.
    const picked = conflict ? choose(item) : 'skip';
    if (conflict && (picked === 'skip' || !conflictChoices(target, route, conflict).includes(picked))) {
      skip(item, 'transfer.reason-exists'); continue;
    }
    try {
      const pickVersion = async () => {
        const project = item.project!;
        return transferVersion(known?.versions ?? await ports.versions(project.source, project.id), item, target, item.versionId);
      };
      if (target.kind === 'instance') {
        if (route === 'file') { imports.push(item); continue; }
        const project = item.project!;
        const version = await pickVersion();
        if (!version) { skip(item, 'browse.reason-no-version'); continue; }
        await ports.installInstance(target.id, known?.project ?? await ports.project(project.source, project.id), version, item.kind as ResourceType,
          conflict?.kind === 'instance' ? conflict.resourceId : undefined);
      } else {
        const existing = conflict?.kind === 'server' ? conflict.entry : undefined;
        if (route === 'provider') {
          const project = item.project!;
          const version = await pickVersion();
          if (!version) { skip(item, 'browse.target-reason-no-version'); continue; }
          // An update keeps the existing file name; the server checks the hash it replaces.
          const applied = await ports.installServer(target.id, {
            provider: project.source as 'modrinth' | 'curseforge', projectId: project.id, versionId: version.id, kind: serverContentKinds[item.kind],
            ...(existing ? { path: existing.path, expectedSha256: existing.sha256! } : {}),
          });
          if (applied === false) queued.add(item);
        } else {
          let path = existing && picked === 'replace' ? existing.path : serverPath(item, target);
          if (existing && picked === 'keep') {
            const name = keepBothName(item.filename, (name) => taken.has(serverPath(item, target, name)));
            if (!name) { skip(item, 'transfer.reason-exists'); continue; }
            path = serverPath(item, target, name);
          }
          await ports.uploadFile(target.id, item.origin, path, existing && picked === 'replace' ? existing.sha256 : null);
          taken.add(path);
        }
      }
      landed.push(item);
    } catch {
      skip(item, 'transfer.reason-failed');
    }
  }
  if (imports.length && target.kind === 'instance') {
    const outcome = await ports.importFiles(target.id, imports.map((item) => item.origin))
      .catch((): ImportOutcome => ({ added: 0, duplicates: 0, skipped: 0, cancelled: false, error: 'failed' }));
    const failed = !!outcome.error || outcome.cancelled;
    result.imported = { items: imports, added: outcome.added, duplicates: outcome.duplicates, skipped: outcome.skipped, failed };
    // Identical files already there count as copied. Per-file results are only known as
    // counts, so a move removes these originals only when every one landed.
    if (!failed && outcome.added + outcome.duplicates === imports.length) landed.push(...imports);
  }
  for (const item of landed) (mode === 'move' && item.movable && !queued.has(item) ? result.moved : result.copied).push(item);
  if (result.moved.length) await ports.remove(result.moved);
  return result;
}
