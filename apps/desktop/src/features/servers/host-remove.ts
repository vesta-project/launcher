// Removing a server from a Vesta Server machine, from the launcher. Owners only. The machine
// stops the server first and keeps it for a while, so it can be brought back there. Pure rules
// here: who sees it, and a short line for each refusal.
import type { MessageId } from '../../localization/messages';
import { roleKey } from './capabilities';
import { toServerError } from './errors';

/** Machine owners (the first owner is `primary_owner`) can remove a machine's servers. */
export const canRemoveFromMachine = (role: string | null | undefined) => roleKey(role) === 'owner';

export type RemoveProblem = 'busy' | 'forbidden' | 'gone' | 'older' | 'other';

/** Why the machine said no, in one word the dialog turns into a line. */
export function removeProblem(reason: unknown): RemoveProblem {
  const error = toServerError(reason);
  const code = error.reason ?? '';
  if (code === 'server_busy' || error.code === 'server_busy') return 'busy';
  if (code === 'forbidden' || error.code === 'forbidden') return 'forbidden';
  // Remove is only offered when the machine lists it, so not found means the server is already gone.
  if (error.code === 'not_found' || code === 'not_found') return 'gone';
  if (error.code === 'unsupported') return 'older';
  return 'other';
}

export const removeProblemLines: Record<RemoveProblem, MessageId> = {
  busy: 'servers.host-remove.error-busy',
  forbidden: 'servers.host-remove.error-forbidden',
  // Never shown: the dialog finishes as removed.
  gone: 'servers.host-remove.error-other',
  older: 'servers.host-remove.error-older',
  other: 'servers.host-remove.error-other',
};

/**
 * One idempotency key per attempt: asking again after a failure that may not have reached the
 * machine reuses it, so the machine answers with the same receipt. A different `name` (what
 * the attempt is for) starts a new attempt.
 */
export function attemptKeys(make: () => string = () => crypto.randomUUID()) {
  let current: { name: string; key: string } | null = null;
  return {
    for(name: string) {
      if (!current || current.name !== name) current = { name, key: make() };
      return current.key;
    },
    reset() { current = null; },
  };
}
