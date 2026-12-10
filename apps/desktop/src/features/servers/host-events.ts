// One events stream per machine, shared by every window (native owns the connection,
// the cursor and reconnecting). This keeps cards, the machine's server list and cached
// server settings current, and tells pollers when they can slow down.
import { createEffect, createSignal, onCleanup, untrack } from 'solid-js';
import { activeAccount } from '../accounts/accounts';
import { FILE_LISTING_RESOURCE } from './file-listing';
import { setHostStreamHealth } from './host-stream-health';
import { applyHostServerState, hostCommand, hosts, hostServers, loadHostInfo, loadHostServers } from './hosts-store';
import type { HostServer, HostStreamMessage } from './native-hosts';
import { invalidateServerResources } from './resources';

/** The launcher's cached reads behind each resource name the machine reports. */
const CACHED: Record<string, readonly string[]> = {
  appearance: ['branding', 'game-icon'],
  accessSources: ['access-sources'],
  roles: ['roles'],
  members: ['roles', 'invitations'],
  properties: ['properties'],
  sleep: ['sleep-policy'],
  motd: ['motd-policy'],
  backupSettings: ['backup-config', 'backup-storage'],
  backups: ['backups', 'backup-history', 'backup-snapshots'],
  software: ['software', 'software-jobs'],
  java: ['java', 'startup'],
  pack: ['pack-workspace', 'server-modpack-link'],
  content: ['content'],
  players: ['whitelist', 'operators', 'bans'],
  worlds: ['world'],
  files: [FILE_LISTING_RESOURCE],
};
/** Cache names for a resource the machine says changed. Unknown names refresh everything for that server. */
export const cachedReadsFor = (resource: string): readonly string[] | undefined => CACHED[resource];

/** The latest `host.update` the machine sent: an `update.*` or `host.restarting` event name and its data. */
export interface HostUpdateNotice { event: string; data: Record<string, unknown> | null }
const [notices, setNotices] = createSignal<Record<string, HostUpdateNotice>>({}, { name: 'vestaHostUpdateNotices' });
/** The latest update event for one machine, or undefined before any arrived on this stream. Each event is a new object. */
export const hostUpdateNotice = (hostId: string): HostUpdateNotice | undefined => notices()[hostId];
function forgetNotice(hostId: string) {
  setNotices((current) => {
    if (!(hostId in current)) return current;
    const copy = { ...current };
    delete copy[hostId];
    return copy;
  });
}

const LIST_COALESCE_MS = 250;
const listReads = new Map<string, ReturnType<typeof setTimeout>>();
/** Servers came or went: read the machine's list once, however many events arrive together. */
function reloadList(hostId: string) {
  if (listReads.has(hostId)) return;
  listReads.set(hostId, setTimeout(() => {
    listReads.delete(hostId);
    void loadHostServers(hostId).catch(() => { /* Polling catches up. */ });
  }, LIST_COALESCE_MS));
}

const connectionsOf = (hostId: string) => untrack(() => hostServers(hostId)).map((server) => `${hostId}:${server.serverId}`);

/** The machine could not replay what was missed: forget cached reads and read the list again. */
function resync(hostId: string, permissions: boolean) {
  for (const id of connectionsOf(hostId)) invalidateServerResources(id);
  reloadList(hostId);
  if (permissions) void loadHostInfo(hostId).catch(() => undefined);
}

/** Apply one delivered event. `fresh` is true for a `ready` that did not resume. */
export function applyHostEvent(hostId: string, kind: string, data: Record<string, unknown> | null, fresh = false) {
  const serverId = typeof data?.serverId === 'string' ? data.serverId : undefined;
  switch (kind) {
    case 'ready':
      if (fresh) resync(hostId, false);
      break;
    case 'reset':
      resync(hostId, data?.reason === 'permissions');
      break;
    case 'server.added':
    case 'server.removed':
      reloadList(hostId);
      break;
    case 'server.state':
      // Native applies the card itself; this keeps the machine's own list in step.
      if (serverId) applyHostServerState(hostId, { ...(data as Partial<HostServer>), serverId });
      break;
    case 'resource.changed':
      // Native refreshes linked local instances from this invalidation.
      if (data?.resource === 'packSync') break;
      if (serverId) {
        const names = typeof data?.resource === 'string' ? cachedReadsFor(data.resource) : undefined;
        invalidateServerResources(`${hostId}:${serverId}`, names);
      }
      break;
    case 'host.update':
      // The machine page reads the latest one through `hostUpdateNotice`.
      if (typeof data?.event === 'string') {
        const notice: HostUpdateNotice = { event: data.event, data: (data.data ?? null) as HostUpdateNotice['data'] };
        setNotices((current) => ({ ...current, [hostId]: notice }));
      }
      break;
    // operation.* reach the open workspace through native, which reads the full operation.
  }
}

interface Listener { close?: () => void; closed: boolean; readies: number }

/** Listen to every known machine while the app runs. */
export function useHostEvents() {
  const listeners = new Map<string, Listener>();
  const stop = (hostId: string) => {
    const listener = listeners.get(hostId);
    if (!listener) return;
    listener.closed = true;
    listener.close?.();
    listeners.delete(hostId);
    setHostStreamHealth(hostId, undefined);
    forgetNotice(hostId);
  };
  const start = (hostId: string) => {
    const listener: Listener = { closed: false, readies: 0 };
    listeners.set(hostId, listener);
    const onMessage = (message: HostStreamMessage) => {
      if (listener.closed) return;
      if (message.type === 'health') {
        setHostStreamHealth(hostId, message.health);
        return;
      }
      // The first `ready` follows reads the app already made; a later one that
      // did not resume means something may have been missed.
      const fresh = message.kind === 'ready' && listener.readies++ > 0 && message.data?.resumed !== true;
      applyHostEvent(hostId, message.kind, message.data, fresh);
    };
    void hostCommand((client) => client.events(hostId, onMessage)).then((close) => {
      if (listener.closed) close();
      else listener.close = close;
    }, () => {
      // Not signed in to that machine as this account, or it is gone: keep polling.
      if (!listener.closed) setHostStreamHealth(hostId, undefined);
    });
  };
  let account = untrack(activeAccount)?.uuid;
  createEffect(() => [activeAccount()?.uuid, hosts().map((host) => host.id)] as const, ([selected, ids]) => {
    // A different account gets its own streams; native already stopped the old ones.
    if (selected !== account) {
      account = selected;
      for (const id of listeners.keys()) stop(id);
    }
    const wanted = new Set(ids);
    for (const id of listeners.keys()) if (!wanted.has(id)) stop(id);
    for (const id of ids) if (!listeners.has(id)) start(id);
  }, { name: 'host-events:listen' });
  onCleanup(() => { for (const id of listeners.keys()) stop(id); });
}
