// Moving several server files and folders to the trash, one result per path.

/** The one client call the adapter needs today (fixtures and native both have it). */
export interface TrashClient {
  fileDelete(connectionId: string, path: string, expectedSha256: string | null, intentId: string): Promise<{ trashId: string }>;
}

export type TrashResult =
  | { path: string; ok: true; trashId: string }
  | { path: string; ok: false; reason: unknown };

/** How many single deletes run at once while there is no bulk endpoint. */
const PARALLEL = 4;

/**
 * Moves every path to the server trash and reports each one, in the order given. A failure
 * never stops the others, so one locked file doesn't leave the rest behind.
 *
 * TODO(server-bulk-delete): Vesta Server is gaining a bulk delete endpoint with per-path
 * results, and recursive folder delete into the trash. When it ships, send `paths` in one
 * request here and map its per-path results to `TrashResult`. Until then each path is a
 * single `fileDelete`, and folders fail with the server's own error until it supports them.
 */
export async function trashPaths(client: TrashClient, connectionId: string, paths: readonly string[], intentId: () => string): Promise<TrashResult[]> {
  const results: TrashResult[] = [];
  let next = 0;
  const worker = async () => {
    while (next < paths.length) {
      const index = next++;
      const path = paths[index]!;
      try { results[index] = { path, ok: true, trashId: (await client.fileDelete(connectionId, path, null, intentId())).trashId }; }
      catch (reason) { results[index] = { path, ok: false, reason }; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, paths.length) }, worker));
  return results;
}
