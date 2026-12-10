// What this server's Host can do natively, from the capabilities it advertises.
import { hostIdOf } from './host-model';
import { hostInfo } from './hosts-store';
import type { ServerSnapshot } from './native';

const advertises = (snapshot: ServerSnapshot, capability: string) => {
  const host = hostIdOf(snapshot);
  return !!host && !!hostInfo(host)?.capabilities?.includes(capability);
};

/** Native backups: restore in place in one step with Undo, and delete a backup. */
export const backupsNative = (snapshot: ServerSnapshot) => advertises(snapshot, 'server-backups-v1');

/** Native worlds: switch back to a kept world, the Undo of a new world. */
export const worldsNative = (snapshot: ServerSnapshot) => advertises(snapshot, 'server-worlds-v1');

/** Native players: one-request moderation (operators too), list removals run with Undo. */
export const playersNative = (snapshot: ServerSnapshot) => advertises(snapshot, 'server-players-v1');
