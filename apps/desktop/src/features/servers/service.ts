// One API for the server UI: the native manager in Tauri, the fixture server in a browser preview.
import { Channel } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { nativeServers, retireNativeServerReads, serversNative, SERVERS_CHANGED_EVENT, type ConnectionId, type ServerEvent, type ServerTopic, type ServersNative } from './native';

export type Unsubscribe = () => void;

export interface ServersApi extends Omit<ServersNative, 'subscribe' | 'unsubscribe'> {
  /** Resolves once the subscription is open; the returned function closes it. */
  subscribe(connectionId: ConnectionId, topic: ServerTopic, onEvent: (event: ServerEvent) => void): Promise<Unsubscribe>;
  /** Saved connections or any snapshot changed. */
  onChanged(listener: () => void): Unsubscribe;
}

function nativeApi(): ServersApi {
  const { subscribe, unsubscribe, ...commands } = serversNative;
  return {
    ...commands,
    async subscribe(connectionId, topic, onEvent) {
      const channel = new Channel<ServerEvent>();
      channel.onmessage = onEvent;
      const handle = await subscribe(connectionId, topic, channel);
      let open = true;
      return () => {
        if (!open) return;
        open = false;
        channel.onmessage = () => {};
        void unsubscribe(handle).catch(() => {});
      };
    },
    onChanged(listener) {
      let stop: (() => void) | undefined;
      let closed = false;
      void listen(SERVERS_CHANGED_EVENT, () => listener()).then((unlisten) => {
        if (closed) unlisten();
        else stop = unlisten;
      });
      return () => { closed = true; stop?.(); };
    },
  };
}

/**
 * Preview only: `localStorage['vesta.fixtures.backups'] = 'off'` starts the owner server without backups.
 * A Vesta Server scenario with no servers yet (`vesta.fixtures.hosts`, see host-fixtures.ts) starts the list empty.
 */
const fixtureOptions = () => ({
  defaultAccess: globalThis.localStorage?.getItem('vesta.fixtures.defaultaccess'),
  ...(globalThis.localStorage?.getItem('vesta.fixtures.backups') === 'off' ? { backupsConfigured: false } : {}),
  ...(['none', 'one', 'offline'].includes(globalThis.localStorage?.getItem('vesta.fixtures.hosts') ?? '') ? { seeded: false } : {}),
  // A machine with servers also lists one of them, opened as its owner.
  ...(['servers', 'two'].includes(globalThis.localStorage?.getItem('vesta.fixtures.hosts') ?? 'servers') ? { machineServer: true } : {}),
});

let fixtureApi: Promise<ServersApi> | undefined;
const fixtures = () => (fixtureApi ??= Promise.all([import('./fixtures'), import('./modpack-preview'), import('./hosts-store')]).then(([module, preview, hostStore]) =>
  // Preview only: `localStorage['vesta.fixtures.modpack']` picks a Modpack area scenario (see modpack-preview.ts).
  preview.withModpackScenario(module.createFixtureServers({ ...fixtureOptions(), hostInventory: () => hostStore.hosts().map((host) => ({ host, servers: hostStore.hostServers(host.id) })) }), globalThis.localStorage?.getItem('vesta.fixtures.modpack'))));

const native = nativeServers ? nativeApi() : undefined;

/** Resolves the API for this environment. Fixtures are loaded only in browser previews. */
export const serversApi = (): Promise<ServersApi> => (native ? Promise.resolve(native) : fixtures());
export const usingFixtures = !nativeServers;

/** Browser fixtures have no native projection cache. Await this before a forced reread. */
export const retireServerReads = (connectionId: ConnectionId): Promise<void> =>
  nativeServers ? retireNativeServerReads(connectionId) : Promise.resolve();
