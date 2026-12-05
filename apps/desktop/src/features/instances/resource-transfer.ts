// Copy or move instance resources to another instance or a server. Resources are re-installed
// at the target from their provider, in the version that fits it (the source's own version when
// compatible), so the target keeps normal tracked metadata. Pack resources are only ever copied.
import type { ResourceProject, ResourceType, ResourceVersion } from '../browse/browse-model';
import { selectInstallVersion } from '../browse/browse-model';
import { serverVersion, type ServerTarget } from '../browse/install-targets';
import type { InstalledResource, ResourceKind } from './details';
import type { ServerContentKind } from '../servers/native-content';

export type TransferMode = 'copy' | 'move';
export type TransferTarget =
  | { kind: 'instance'; id: string; name: string; minecraftVersion: string; modloader: string }
  | { kind: 'server'; id: string; name: string; target: Pick<ServerTarget, 'minecraftVersion' | 'software'> };

export type SkipReason = 'local' | 'unsupported' | 'incompatible' | 'failed';
export interface TransferItem { resource: InstalledResource; versionId?: string }
export interface TransferResult { copied: InstalledResource[]; moved: InstalledResource[]; skipped: { resource: InstalledResource; reason: SkipReason }[] }

const serverKinds: Partial<Record<ResourceKind, ServerContentKind>> = { mod: 'mod', datapack: 'datapack' };

/** Why an item cannot go to this target before any lookup, or undefined when it may. */
export function transferBlocker(resource: InstalledResource, target: TransferTarget): SkipReason | undefined {
  if (!resource.project) return 'local';
  // Datapacks live in a world; an instance as a whole cannot take one.
  if (target.kind === 'instance' && resource.kind === 'datapack') return 'unsupported';
  if (target.kind === 'server') {
    if (resource.project.source === 'smithed') return 'unsupported';
    if (!serverKinds[resource.kind]) return 'unsupported';
  }
  return undefined;
}

/** The version to install at the target: the source's own when it fits, else the best that does. */
export function transferVersion(
  versions: readonly ResourceVersion[], resource: InstalledResource, target: TransferTarget, preferredId?: string,
): ResourceVersion | undefined {
  const type = resource.kind as ResourceType;
  const source = resource.project?.source;
  const fits = (list: readonly ResourceVersion[]) => target.kind === 'instance'
    ? selectInstallVersion(list, { minecraftVersion: target.minecraftVersion, modloader: target.modloader || 'vanilla' }, type, source)?.version
    : serverVersion(list, target.target, type, source);
  const preferred = preferredId ? versions.find((version) => version.id === preferredId) : undefined;
  if (preferred && fits([preferred])) return preferred;
  return fits(versions);
}

/** Move only takes resources the user added; pack resources stay and are copied. */
export const movable = (resource: InstalledResource) => !resource.bundled && !resource.readOnly;

export interface TransferPorts {
  versions: (source: string, projectId: string) => Promise<ResourceVersion[]>;
  project: (source: string, projectId: string) => Promise<ResourceProject>;
  installInstance: (instanceId: string, project: ResourceProject, version: ResourceVersion, type: ResourceType) => Promise<unknown>;
  installServer: (connectionId: string, request: { provider: 'modrinth' | 'curseforge'; projectId: string; versionId: string; kind: ServerContentKind }) => Promise<unknown>;
  remove: (resources: InstalledResource[]) => Promise<unknown> | unknown;
}

export async function runTransfer(items: readonly TransferItem[], target: TransferTarget, mode: TransferMode, ports: TransferPorts): Promise<TransferResult> {
  const result: TransferResult = { copied: [], moved: [], skipped: [] };
  for (const { resource, versionId } of items) {
    const blocked = transferBlocker(resource, target);
    if (blocked) { result.skipped.push({ resource, reason: blocked }); continue; }
    const project = resource.project!;
    try {
      const version = transferVersion(await ports.versions(project.source, project.id), resource, target, versionId);
      if (!version) { result.skipped.push({ resource, reason: 'incompatible' }); continue; }
      if (target.kind === 'instance') {
        await ports.installInstance(target.id, await ports.project(project.source, project.id), version, resource.kind as ResourceType);
      } else {
        await ports.installServer(target.id, { provider: project.source as 'modrinth' | 'curseforge', projectId: project.id, versionId: version.id, kind: serverKinds[resource.kind]! });
      }
      if (mode === 'move' && movable(resource)) result.moved.push(resource);
      else result.copied.push(resource);
    } catch {
      result.skipped.push({ resource, reason: 'failed' });
    }
  }
  if (result.moved.length) await ports.remove(result.moved);
  return result;
}
