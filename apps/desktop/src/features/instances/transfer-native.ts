import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { fetchInstalled, installResourceAndWait, type InstalledRow } from '../browse/browse-api';
import type { SourceId } from '../browse/browse-model';
import { loadProject, loadVersions } from '../browse/browse-projects';
import { newIntentId } from '../servers/model';
import type { UploadCandidate } from '../servers/native';
import { readServerResource } from '../servers/resources';
import { contentResource, worldResource } from '../servers/server-resources';
import { serverCommand } from '../servers/store';
import type { NativeResource } from './native-details-model';
import { nativeInstances } from './native-service';
import type { ImportOutcome, ItemInfo, TransferItem, TransferOrigin, TransferPorts, TransferTarget } from './resource-transfer';

/** Native wire shape of a transfer source; paths on this machine never leave Rust. */
const wireSource = (origin: TransferOrigin) => origin.kind === 'instance'
  ? { kind: 'instance', instanceId: origin.instanceId, resourceId: origin.resourceId }
  : { kind: 'server', connectionId: origin.connectionId, path: origin.path };

interface ImportFinished extends ImportOutcome { operationId: string }

/** Copies files into an instance and waits for `core://resource-import-finished`. */
async function importFiles(instanceId: string, origins: TransferOrigin[]): Promise<ImportOutcome> {
  if (!nativeInstances) return { added: origins.length, duplicates: 0, skipped: 0, cancelled: false, error: null };
  // Listen first: a quick import can finish before its id comes back.
  const finished = new Map<string, ImportOutcome>();
  let waiting: { id: string; resolve: (outcome: ImportOutcome) => void } | undefined;
  const stop = await listen<ImportFinished>('core://resource-import-finished', ({ payload }) => {
    if (waiting?.id === payload.operationId) waiting.resolve(payload);
    else finished.set(payload.operationId, payload);
  });
  try {
    const id = await invoke<string>('resource_transfer_import', { instanceId: Number(instanceId), sources: origins.map(wireSource) });
    return await new Promise<ImportOutcome>((resolve) => {
      const done = finished.get(id);
      if (done) resolve(done);
      else waiting = { id, resolve };
    });
  } finally {
    stop();
  }
}

/** Stages one file natively, then sends it through the usual resumable upload. */
async function uploadFile(connectionId: string, origin: TransferOrigin, path: string, expectedSha256: string | null) {
  if (!nativeInstances) return;
  const staged = await invoke<UploadCandidate>('resource_transfer_stage', { source: wireSource(origin) });
  let active: string | null = null;
  try {
    const begun = await serverCommand((client) => client.uploadBegin(connectionId, staged.localId, path, expectedSha256, newIntentId()));
    active = begun.uploadId;
    let offset = Number(begun.offset);
    const size = Number(begun.totalSize);
    while (offset < size) offset = Number((await serverCommand((client) => client.uploadChunk(connectionId, begun.uploadId))).offset);
    await serverCommand((client) => client.uploadFinish(connectionId, begun.uploadId));
    active = null;
  } finally {
    if (active) { const uploadId = active; void serverCommand((client) => client.uploadAbort(connectionId, uploadId)).catch(() => {}); }
  }
}

export const transferPorts = (remove: TransferPorts['remove']): TransferPorts => ({
  versions: (source, id) => loadVersions(source as SourceId, id),
  project: (source, id) => loadProject(source as SourceId, id),
  // Wait for each copy to really land; a move removes the original afterwards.
  installInstance: (instanceId, project, version, type, replacementResourceId) =>
    installResourceAndWait({ instanceId, project, version, type, replacementResourceId }),
  installServer: async (id, request) => {
    const change = await serverCommand((api) => api.contentInstall(id, request, newIntentId()));
    if (change.error || change.state === 'cancelled') throw new Error(change.error ?? 'cancelled');
    // A running server queues the install until its next stop: not landed yet.
    return change.state === 'applied';
  },
  importFiles,
  uploadFile,
  remove,
});

/** Removes server content that was moved elsewhere; the hash keeps a changed file in place. */
export async function removeServerItems(connectionId: string, origins: TransferOrigin[]) {
  for (const origin of origins) {
    if (origin.kind !== 'server' || !origin.sha256) continue;
    const request = { action: 'remove' as const, kind: origin.contentKind, path: origin.path, expectedSha256: origin.sha256 };
    await serverCommand((client) => client.contentMutate(connectionId, request, newIntentId())).catch(() => undefined);
  }
}

/**
 * Adds what the target already holds, from data the app already reads (the instance's rows,
 * the server's cached inventory), so conflicts are known before anything is sent. The server
 * still checks each write against the hash it expects.
 */
export async function loadTargetState(target: TransferTarget): Promise<TransferTarget> {
  if (target.kind === 'instance') {
    // Natively these are full resource rows; fixtures only carry the identity fields.
    const rows = (await fetchInstalled(target.id).catch(() => [])) as (InstalledRow & Partial<NativeResource>)[];
    return {
      ...target,
      installed: rows.map((row) => ({
        id: row.id, platform: row.platform, remoteId: row.remote_id,
        versionId: row.remote_version_id || undefined, version: row.current_version || undefined,
        filename: row.local_path?.split(/[\\/]/).at(-1) || undefined, kind: row.resource_type || undefined,
        sizeKb: row.file_size === undefined ? undefined : Math.ceil(row.file_size / 1024),
      })),
    };
  }
  const inventory = await readServerResource(target.id, contentResource);
  const fromPaths = inventory.items.find((entry) => entry.kind === 'datapack')?.path.split('/datapacks/')[0];
  const world = fromPaths ?? await readServerResource(target.id, worldResource)
    .then((view) => (view.exists ? view.name : null), () => null);
  return {
    ...target,
    // The inventory is the authority on software and version, as in Browse.
    server: { ...target.server, software: inventory.software, minecraftVersion: inventory.minecraftVersion || target.server.minecraftVersion },
    items: inventory.items,
    world,
  };
}

/** Project and versions for each tracked item, through the Browse caches; failures stay unknown. */
export async function loadItemInfo(items: readonly TransferItem[]): Promise<Map<string, ItemInfo>> {
  const info = new Map<string, ItemInfo>();
  await Promise.all(items.map(async (item) => {
    const project = item.project;
    if (!project) return;
    const source = project.source as SourceId;
    const [details, versions] = await Promise.all([
      loadProject(source, project.id).catch(() => undefined),
      loadVersions(source, project.id).catch(() => undefined),
    ]);
    info.set(item.key, { project: details, versions });
  }));
  return info;
}
