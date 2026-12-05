// Copy or move resources between instances and servers. A resource with a provider identity is
// re-installed at the target in the version that fits it (the source's own version when it
// does), so the target keeps normal tracked metadata. Anything else is copied as a file: into
// an instance through the local resource import (datapacks go to a watched world folder), onto
// a server through the file upload. Pack resources are only ever copied.
import type { ResourceProject, ResourceType, ResourceVersion } from '../browse/browse-model';
import { selectInstallVersion } from '../browse/browse-model';
import { serverVersion, type ServerTarget } from '../browse/install-targets';
import type { InstalledResource } from './details';
import type { ServerContentEntry, ServerContentKind } from '../servers/native-content';

export type TransferMode = 'copy' | 'move';
export type TransferKind = 'mod' | 'plugin' | 'datapack' | 'resourcepack' | 'shader';
export type ConflictPolicy = 'skip' | 'replace' | 'keep';

/** Where an item's bytes are; native code resolves the actual file. */
export type TransferOrigin =
  | { kind: 'instance'; instanceId: number; resourceId: number }
  | { kind: 'server'; connectionId: string; path: string; sha256: string | null; contentKind: ServerContentKind };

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
}

/** What a target already holds, read from data the app has (no extra lookups per item). */
export type TransferTarget =
  | {
    kind: 'instance'; id: string; name: string; minecraftVersion: string; modloader: string;
    /** Installed rows with a provider identity, for conflicts. */
    installed: { id: number; platform: string; remoteId: string }[];
  }
  | {
    kind: 'server'; id: string; name: string; target: Pick<ServerTarget, 'minecraftVersion' | 'software'>;
    items: readonly ServerContentEntry[];
    accepts: { mod: boolean; plugin: boolean };
    /** The world folder datapacks go into; null when unknown. */
    world: string | null;
  };

export type SkipReason = 'unsupported' | 'no-world' | 'incompatible' | 'exists' | 'failed';
export interface ImportSummary { items: TransferItem[]; added: number; duplicates: number; skipped: number; failed: boolean }
export interface TransferResult {
  copied: TransferItem[];
  moved: TransferItem[];
  skipped: { item: TransferItem; reason: SkipReason }[];
  /** Files copied into an instance in one import; its counts are per batch, not per item. */
  imported?: ImportSummary;
}

const serverContentKinds: Record<TransferKind, ServerContentKind> = {
  mod: 'mod', plugin: 'plugin', datapack: 'datapack', resourcepack: 'resource_pack', shader: 'shader',
};
export const transferKindOf = (kind: ServerContentKind): TransferKind =>
  kind === 'resource_pack' ? 'resourcepack' : kind;

/** An instance's installed resource as a transfer item. */
export function instanceItem(instanceId: string, resource: InstalledResource, versionId?: string): TransferItem {
  return {
    key: `instance:${instanceId}:${resource.id}`, ref: resource.id, name: resource.name, filename: resource.filename, kind: resource.kind,
    project: resource.project, versionId, movable: !resource.bundled && !resource.readOnly,
    origin: { kind: 'instance', instanceId: Number(instanceId), resourceId: Number(resource.id) },
  };
}

/** A server content entry as a transfer item. Only verified provider identity is trusted. */
export function serverItem(connectionId: string, entry: ServerContentEntry, name?: string): TransferItem {
  return {
    key: `server:${connectionId}:${entry.path}`, ref: entry.path, name: name ?? entry.declared?.name ?? entry.filename, filename: entry.filename,
    kind: transferKindOf(entry.kind),
    project: entry.provider ? { source: entry.provider.provider, id: entry.provider.projectId } : undefined,
    versionId: entry.provider?.versionId, movable: !entry.modpackOwned,
    origin: { kind: 'server', connectionId, path: entry.path, sha256: entry.sha256, contentKind: entry.kind },
  };
}

export type Route = 'provider' | 'file';

/** How an item goes to this target before any lookup, or why it cannot. */
export function transferRoute(item: TransferItem, target: TransferTarget): Route | { skip: SkipReason } {
  const provider = !!item.project && item.project.source !== 'smithed';
  if (target.kind === 'instance') {
    if (item.kind === 'plugin') return { skip: 'unsupported' };
    // Datapacks belong to a world: the import asks which one and keeps it watched.
    if (item.kind === 'datapack') return 'file';
    return item.project ? 'provider' : 'file';
  }
  // Resource packs and shaders on a server need the pack hosting flow (VES-238).
  if (item.kind === 'resourcepack' || item.kind === 'shader') return { skip: 'unsupported' };
  if (item.kind === 'mod' && !target.accepts.mod) return { skip: 'unsupported' };
  if (item.kind === 'plugin' && !target.accepts.plugin) return { skip: 'unsupported' };
  if (item.kind === 'datapack' && !target.world) return { skip: 'no-world' };
  return provider ? 'provider' : 'file';
}

/** Where a file copy lands on a server. */
export function serverPath(item: TransferItem, target: Extract<TransferTarget, { kind: 'server' }>, filename = item.filename) {
  const folder = item.kind === 'datapack' ? `${target.world}/datapacks` : item.kind === 'plugin' ? 'plugins' : 'mods';
  return `${folder}/${filename}`;
}

/** What the target already has in this item's place, if anything. */
export function transferConflict(item: TransferItem, target: TransferTarget):
  | { kind: 'instance'; resourceId: number }
  | { kind: 'server'; entry: ServerContentEntry }
  | undefined {
  if (target.kind === 'instance') {
    const project = item.project;
    if (!project || transferRoute(item, target) !== 'provider') return undefined;
    const row = target.installed.find((entry) => entry.platform === project.source && entry.remoteId === project.id);
    return row ? { kind: 'instance', resourceId: row.id } : undefined;
  }
  const path = serverPath(item, target);
  const kind = serverContentKinds[item.kind];
  const entry = target.items.find((entry) => entry.path === path) ?? (item.project
    ? target.items.find((entry) => entry.kind === kind && entry.provider?.projectId === item.project!.id && entry.provider.provider === item.project!.source)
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

/** The version to install at the target: the source's own when it fits, else the best that does. */
export function transferVersion(
  versions: readonly ResourceVersion[], item: Pick<TransferItem, 'kind' | 'project'>, target: TransferTarget, preferredId?: string,
): ResourceVersion | undefined {
  const type = item.kind as ResourceType;
  const source = item.project?.source;
  const fits = (list: readonly ResourceVersion[]) => target.kind === 'instance'
    ? selectInstallVersion(list, { minecraftVersion: target.minecraftVersion, modloader: target.modloader || 'vanilla' }, type, source)?.version
    : serverVersion(list, target.target, type, source);
  const preferred = preferredId ? versions.find((version) => version.id === preferredId) : undefined;
  if (preferred && fits([preferred])) return preferred;
  return fits(versions);
}

export interface ImportOutcome { added: number; duplicates: number; skipped: number; cancelled: boolean; error: string | null }

export interface TransferPorts {
  versions: (source: string, projectId: string) => Promise<ResourceVersion[]>;
  project: (source: string, projectId: string) => Promise<ResourceProject>;
  /** Resolves once the resource is really installed. */
  installInstance: (instanceId: string, project: ResourceProject, version: ResourceVersion, type: ResourceType, replaceId?: number) => Promise<unknown>;
  installServer: (connectionId: string, request: { provider: 'modrinth' | 'curseforge'; projectId: string; versionId: string; kind: ServerContentKind; path?: string; expectedSha256?: string }) => Promise<unknown>;
  /** Copies files into an instance in one import and resolves with its result. */
  importFiles: (instanceId: string, origins: TransferOrigin[]) => Promise<ImportOutcome>;
  /** Uploads one item's file to a server path; `expectedSha256` null creates only. */
  uploadFile: (connectionId: string, origin: TransferOrigin, path: string, expectedSha256: string | null) => Promise<unknown>;
  /** Removes moved items from where they came from. */
  remove: (items: TransferItem[]) => Promise<unknown> | unknown;
}

export async function runTransfer(
  items: readonly TransferItem[], target: TransferTarget, mode: TransferMode, ports: TransferPorts, policy: ConflictPolicy = 'skip',
): Promise<TransferResult> {
  const result: TransferResult = { copied: [], moved: [], skipped: [] };
  const landed: TransferItem[] = [];
  const skip = (item: TransferItem, reason: SkipReason) => result.skipped.push({ item, reason });
  const imports: TransferItem[] = [];
  const taken = new Set(target.kind === 'server' ? target.items.map((entry) => entry.path) : []);
  for (const item of items) {
    const route = transferRoute(item, target);
    if (typeof route === 'object') { skip(item, route.skip); continue; }
    const conflict = transferConflict(item, target);
    if (conflict && (policy === 'skip' || (policy === 'keep' && route === 'provider'))) { skip(item, 'exists'); continue; }
    try {
      if (target.kind === 'instance') {
        if (route === 'file') { imports.push(item); continue; }
        const project = item.project!;
        const version = transferVersion(await ports.versions(project.source, project.id), item, target, item.versionId);
        if (!version) { skip(item, 'incompatible'); continue; }
        await ports.installInstance(target.id, await ports.project(project.source, project.id), version, item.kind as ResourceType,
          conflict?.kind === 'instance' ? conflict.resourceId : undefined);
      } else {
        const existing = conflict?.kind === 'server' ? conflict.entry : undefined;
        if (existing && policy === 'replace' && !existing.sha256) { skip(item, 'exists'); continue; }
        if (route === 'provider') {
          const project = item.project!;
          const version = transferVersion(await ports.versions(project.source, project.id), item, target, item.versionId);
          if (!version) { skip(item, 'incompatible'); continue; }
          // An update keeps the existing file name; the server checks the hash it replaces.
          await ports.installServer(target.id, {
            provider: project.source as 'modrinth' | 'curseforge', projectId: project.id, versionId: version.id, kind: serverContentKinds[item.kind],
            ...(existing ? { path: existing.path, expectedSha256: existing.sha256! } : {}),
          });
        } else {
          let path = existing && policy === 'replace' ? existing.path : serverPath(item, target);
          if (existing && policy === 'keep') {
            const name = keepBothName(item.filename, (name) => taken.has(serverPath(item, target, name)));
            if (!name) { skip(item, 'exists'); continue; }
            path = serverPath(item, target, name);
          }
          await ports.uploadFile(target.id, item.origin, path, existing && policy === 'replace' ? existing.sha256 : null);
          taken.add(path);
        }
      }
      landed.push(item);
    } catch {
      skip(item, 'failed');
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
  for (const item of landed) (mode === 'move' && item.movable ? result.moved : result.copied).push(item);
  if (result.moved.length) await ports.remove(result.moved);
  return result;
}
