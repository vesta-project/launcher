// What on and off means for one server, without any UI: whether the Host can do it, whether it
// is off now, and how to word the switch and its failures.
import type { MessageId } from '../../localization/messages';
import { serverEnabledResource } from './access-resources';
import { errorMessage, toServerError } from './errors';
import { hostIdOf } from './host-model';
import { hostInfo, hostServers } from './hosts-store';
import type { ServerSnapshot } from './native';
import { peekServerResource } from './resources';

/** Whether this server's Host can turn servers on and off. */
export const powerSupported = (snapshot: ServerSnapshot) => {
  const host = hostIdOf(snapshot);
  return !!host && !!hostInfo(host)?.capabilities?.includes('server-enablement');
};

/** The Host lists a turned off server as `disabled`. */
export function hostListsOff(snapshot: ServerSnapshot): boolean {
  const host = hostIdOf(snapshot);
  if (!host) return false;
  const listed = hostServers(host).find((server) => server.serverId === snapshot.connection.serverId);
  return listed?.state === 'disabled' || listed?.enabled === false;
}

/** Off as best known now: the server's own answer when read, else the Host's list. */
export function serverOff(snapshot: ServerSnapshot): boolean {
  const known = peekServerResource(snapshot.connection.id, serverEnabledResource);
  return known ? !known.enabled : hostListsOff(snapshot);
}

/** Whether turning off would also stop a game that is running (or on its way up or down). */
export const turnOffStopsGame = (snapshot: Pick<ServerSnapshot, 'status'>): boolean =>
  !!snapshot.status && snapshot.status.state !== 'stopped';

/** Turning off a running game also stops it, and the button says so. */
export const turnOffLabel = (snapshot: Pick<ServerSnapshot, 'status'>): MessageId =>
  turnOffStopsGame(snapshot) ? 'servers.power.turn-off-stop' : 'servers.power.turn-off';

/** The Host refuses a switch for a moment while automation applies an action or a job is admitted. */
export function powerBusy(reason: unknown): boolean {
  const error = toServerError(reason);
  return error.reason === 'server_busy' && !error.localPressure;
}

const busyDelaysMs = [500, 1000, 2000, 3000, 4000];

/** Tries a switch again while the Host says it is briefly busy, then gives up with that answer. */
export async function retryWhileBusy<T>(
  attempt: () => Promise<T>,
  wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms)),
): Promise<T> {
  for (const delay of busyDelaysMs) {
    try {
      return await attempt();
    } catch (reason) {
      if (!powerBusy(reason)) throw reason;
      await wait(delay);
    }
  }
  return attempt();
}

/** Why switching failed, in words. */
export function powerFailure(reason: unknown): MessageId {
  const error = toServerError(reason);
  if (error.reason === 'worker_unavailable') return 'servers.power.error-worker';
  if (error.reason === 'server_busy') return 'servers.power.error-busy';
  if (error.code === 'stale_target') return 'servers.power.error-pending';
  return errorMessage(error);
}
