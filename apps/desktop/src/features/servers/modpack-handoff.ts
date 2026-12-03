// Browse → server Modpack area: a provider modpack chosen while Browse targets a server. The
// Modpack area picks it up and offers "use as the modpack" (provider pointer, not hosted) and
// "install on the server" (packInstallPlan/packInstallApply), so both share one review.
import { createEffect, createRoot, createSignal, untrack } from 'solid-js';
import { currentPath } from '../../app/router';
import { modpackPath, serverModpackPath } from './modpack-area-model';
import type { ServerErrorCode } from './native';
import type { ContentProvider } from './native-content';

export interface ModpackPick {
  destination?: 'server' | 'modpack';
  serverId: string;
  provider: ContentProvider['provider'];
  projectId: string;
  /** The exact release picked on a version page; otherwise the area chooses with the user. */
  versionId: string | null;
  name: string;
  iconUrl: string | null;
}

const [pick, setPick] = createSignal<ModpackPick | undefined>(undefined, { name: 'servers:modpack-pick' });
const destinationPath = (value: ModpackPick) =>
  value.destination === 'modpack' ? modpackPath(value.serverId, 'overview') : serverModpackPath(value.serverId);

// A pick belongs to the current visit. Confirmed reviews and jobs have their own store.
createRoot(() => {
  createEffect(currentPath, (path) => {
    const value = untrack(pick);
    if (value && path !== destinationPath(value)) setPick(undefined);
  }, { name: 'servers:discard-abandoned-modpack-pick' });
});

/** Hands a modpack to the server's Software or client-pack page. */
export function offerModpack(value: ModpackPick) {
  setPick(value);
}

/** The pending pick for this server, reactive. */
export const modpackPick = (serverId: string) => {
  const value = pick();
  return value && value.serverId === serverId && currentPath() === destinationPath(value) ? value : undefined;
};

export function clearModpackPick(serverId: string) {
  if (untrack(pick)?.serverId === serverId) setPick(undefined);
}

export function discardUnavailableModpackPick(serverId: string, code: ServerErrorCode | null | undefined) {
  if (code === 'not_found' || code === 'unsupported' || code === 'forbidden') clearModpackPick(serverId);
}
