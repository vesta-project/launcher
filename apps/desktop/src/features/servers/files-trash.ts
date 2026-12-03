import { isServerCommandError, type FileDeleteItem } from './native';
import type { ServersApi } from './service';

export type TrashClient = Pick<ServersApi, 'fileDelete' | 'fileDeleteBatch' | 'fileSha256'>;
export interface TrashTarget { path: string; directory: boolean; expectedSha256?: string }

export type TrashResult =
  | { path: string; ok: true; trashId: string }
  | { path: string; ok: false; reason: unknown };

/** Reports one result per selection in input order, including failures to read a validator. */
export async function trashPaths(client: TrashClient, connectionId: string, paths: readonly TrashTarget[], intentId: () => string): Promise<TrashResult[]> {
  const results: TrashResult[] = [];
  let batch: { index: number; item: FileDeleteItem }[] = [];
  let bytes = 12; // {"items":[]} without the rows.
  let legacy = false;
  let interrupted: unknown;
  const encoder = new TextEncoder();
  const flush = async () => {
    if (!batch.length) return;
    if (!legacy) {
      try {
        const receipt = await client.fileDeleteBatch(connectionId, batch.map(({ item }) => item), intentId());
        for (const [position, { index, item }] of batch.entries()) {
          const row = receipt.results[position]!;
          results[index] = row.trashId !== null
            ? { path: item.path, ok: true, trashId: row.trashId }
            : { path: item.path, ok: false, reason: { code: 'invalid_input', reason: row.errorCode } };
        }
      } catch (reason) {
        legacy = isServerCommandError(reason) && (reason.code === 'not_found' || reason.reason === 'not_supported');
        if (!legacy) {
          for (const { index, item } of batch) results[index] = { path: item.path, ok: false, reason };
          if (isServerCommandError(reason) && (reason.code === 'outcome_unknown' || reason.code === 'timeout')) interrupted = reason;
        }
      }
    }
    if (legacy) {
      for (const { index, item } of batch) {
        try {
          const { trashId } = await client.fileDelete(connectionId, item.path, item.expectedSha256 ?? null, intentId());
          results[index] = { path: item.path, ok: true, trashId };
        } catch (reason) {
          results[index] = { path: item.path, ok: false, reason };
        }
      }
    }
    batch = [];
    bytes = 12;
  };
  for (const [index, target] of paths.entries()) {
    try {
      if (interrupted) throw interrupted;
      const { path } = target;
      const item: FileDeleteItem = target.directory
        ? { path, recursive: true }
        : { path, expectedSha256: target.expectedSha256 ?? await client.fileSha256(connectionId, path) };
      const row = item.recursive ? item : { path, expected_sha256: item.expectedSha256 };
      const cost = encoder.encode(JSON.stringify(row)).length + 1;
      if (batch.length === 100 || bytes + cost > 65_536) await flush();
      if (interrupted) throw interrupted;
      batch.push({ index, item });
      bytes += cost;
    } catch (reason) {
      results[index] = { path: target.path, ok: false, reason };
    }
  }
  await flush();
  return results;
}

/** Try every receipt from the delete, reporting restores that need individual attention. */
export async function restoreTrashBatch(client: Pick<ServersApi, 'trashRestore'>, connectionId: string, results: readonly TrashResult[], intentId: () => string): Promise<TrashResult[]> {
  const failures: TrashResult[] = [];
  // If a parent and descendant were selected, restore the parent first.
  for (const row of [...results].reverse()) {
    if (!row.ok) continue;
    try { await client.trashRestore(connectionId, row.trashId, intentId()); }
    catch (reason) { failures.push({ path: row.path, ok: false, reason }); }
  }
  return failures;
}
