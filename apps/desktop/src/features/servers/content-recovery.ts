import type { ServerContentEntry } from './native-content';

/** Read-only catalogue identity; mutation code must use the verified provider instead. */
export const displayIdentity = (entry: Pick<ServerContentEntry, 'provider' | 'displayProvider'>) => entry.provider ?? entry.displayProvider ?? null;

/**
 * Bounded, cancellable recovery of catalogue identities for every unidentified mod or plugin jar
 * (bundled with a pack, uploaded, or brought over by an import), so the Resources tab shows
 * names, icons and updates without a click per file. Identity is always resolved from the
 * server's file bytes, never a filename.
 */
/** One try per file version: a jar replaced at the same path is tried again. */
const attemptKey = (item: Pick<ServerContentEntry, 'path' | 'size' | 'sha256'>) => JSON.stringify([item.path, item.sha256 ?? item.size]);

export async function recoverBundledIdentities(items: readonly ServerContentEntry[], attempted: Set<string>, current: () => boolean,
  identify: (entry: ServerContentEntry) => Promise<unknown>): Promise<boolean> {
  const pending = items.filter(item => {
    const size = Number(item.size);
    return !item.provider && !item.displayProvider
      && !item.pending && /\.jar(?:\.disabled)?$/.test(item.path) && (item.kind === 'mod' || item.kind === 'plugin')
      && /^\d+$/.test(item.size) && Number.isSafeInteger(size) && size <= 16 * 1024 * 1024
      && !attempted.has(attemptKey(item));
  });
  let cursor = 0, found = false;
  const worker = async () => {
    while (current() && cursor < pending.length) {
      const item = pending[cursor++];
      attempted.add(attemptKey(item));
      try { if (await identify(item)) found = true; } catch { /* Metadata is optional. */ }
    }
  };
  await Promise.all([worker(), worker()]);
  return found;
}
