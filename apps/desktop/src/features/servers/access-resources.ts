// Reads for roles and Host access, shared by every screen that shows them.
//
// Roles and the ability catalog change rarely but are needed by many dialogs, so they're kept
// for this device between visits: a screen shows the remembered copy at once and the shared
// cache refreshes it in the background. The copy is tied to the server's Vesta version (a new
// version can bring new abilities) and is replaced by every successful read or write.
import type { ConnectionId, ServerSnapshot } from './native';
import type { RoleCapabilityInfo, RolesView, ServerEnabled } from './native-manage';
import type { HostMemberships, HostPeople, RolePresets } from './native-hosts';
import { hostCommand } from './hosts-store';
import { cancellableServerResource, peekServerResource, seedServerResource, serverResource, type ServerResourceDef } from './resources';
import { serverCommand } from './store';

/** The catalog only changes with the server's version, so it stays fresh as long as the cache keeps it. */
const CATALOG_FRESH_MS = 10 * 60_000;

/** Roles with the revision role edits are checked against. */
export const rolesViewResource = cancellableServerResource('roles-view', (id, _, signal) => serverCommand((client) => client.rolesView(id, signal)));
/** Every ability with its label, group, layer and description, as the server words them. */
export const roleCatalogResource = cancellableServerResource('role-catalog', (id, _, signal) => serverCommand((client) => client.roleCapabilities(id, signal)), CATALOG_FRESH_MS);
/** Whether the server is on (newer Vesta Servers). Readable while it is off. */
export const serverEnabledResource = serverResource('server-enabled', (id): Promise<ServerEnabled> => serverCommand((client) => client.serverEnabled(id)));
/** Host policy and the current set of safe roles for linked accounts. */
export const defaultAccessResource = cancellableServerResource('default-access', (id, _, signal) => serverCommand((client) => client.defaultAccess(id, signal)));

// Host reads use the same cache under a `host:` key, so they get the same freshness, sharing
// and quiet retries as server reads.
export const hostKey = (hostId: string) => `host:${hostId}` as ConnectionId;
const hostOf = (key: ConnectionId) => key.replace(/^host:/, '');
export const hostCatalogResource = cancellableServerResource('host-catalog', (key, _, signal): Promise<RoleCapabilityInfo[]> =>
  hostCommand((client) => client.capabilityCatalog(hostOf(key), signal)), CATALOG_FRESH_MS);
export const hostPeopleResource = cancellableServerResource('host-people', (key, _, signal): Promise<HostPeople> => hostCommand((client) => client.people(hostOf(key), signal)));
export const hostMembershipsResource = cancellableServerResource('host-memberships', (key, accountId: string, signal): Promise<HostMemberships> =>
  hostCommand((client) => client.personMemberships(hostOf(key), accountId, signal)));
export const hostPresetsResource = cancellableServerResource('host-presets', (key, _, signal): Promise<RolePresets> => hostCommand((client) => client.rolePresets(hostOf(key), signal)));
/** Any Host access write moves the Host version, which every one of these is checked against. */
export const HOST_ACCESS_RESOURCES = [hostPeopleResource.name, hostMembershipsResource.name, hostPresetsResource.name] as const;

// --------------------------------------------------------------- remembered

const STORE_KEY = 'vesta.roles-cache.v1';
const MAX_SAVED = 24;
interface Saved { tag: string; at: number; value: unknown }
type SavedMap = Record<string, Saved>;
/** What is remembered: the role list and catalog per server, the catalog per Host. */
const REMEMBERED = new Set([rolesViewResource.name, roleCatalogResource.name, hostCatalogResource.name]);

function readSaved(): SavedMap {
  try { return JSON.parse(globalThis.localStorage?.getItem(STORE_KEY) ?? '{}') as SavedMap; }
  catch { return {}; }
}
function writeSaved(map: SavedMap) {
  // Keep the newest few; this is a convenience, so a full or blocked storage is fine.
  const entries = Object.entries(map).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_SAVED);
  try { globalThis.localStorage?.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(entries))); }
  catch { /* Storage is optional. */ }
}
const savedKey = (id: ConnectionId, name: string) => `${id}|${name}`;

/** The version tag remembered data is tied to. A different Vesta version starts fresh. */
export const versionTag = (snapshot: Pick<ServerSnapshot, 'info'> | null | undefined) => snapshot?.info?.agentVersion ?? '';

/** Saves a value that was just read or written. */
export function rememberResource<T>(id: ConnectionId, def: ServerResourceDef<T, undefined>, tag: string, value: T) {
  if (!REMEMBERED.has(def.name)) return;
  const map = readSaved();
  map[savedKey(id, def.name)] = { tag, at: Date.now(), value };
  writeSaved(map);
}

/** Forget remembered copies, e.g. when a role write fails in a way that means ours is wrong. */
export function forgetRemembered(id: ConnectionId, names?: readonly string[]) {
  const map = readSaved();
  for (const key of Object.keys(map)) {
    const [owner, name] = key.split('|');
    if (owner === id && (!names || names.includes(name!))) delete map[key];
  }
  writeSaved(map);
}

/**
 * Shows the remembered copy at once when nothing is loaded yet, then marks it stale so the
 * mounted screen reads the server again in the background. Returns whether it seeded.
 */
export function warmRemembered<T>(id: ConnectionId, def: ServerResourceDef<T, undefined>, tag: string): boolean {
  if (!REMEMBERED.has(def.name) || peekServerResource(id, def) !== undefined) return false;
  const saved = readSaved()[savedKey(id, def.name)];
  if (!saved || saved.tag !== tag) return false;
  try { seedServerResource(id, def, saved.value as T, undefined, false); }
  catch { return false; }
  return true;
}

/** Remembered copy without touching the cache, for checks. */
export const rememberedValue = (id: ConnectionId, name: string): unknown => readSaved()[savedKey(id, name)]?.value;

/** Warms the role list and catalog for a server: remembered first, then a quiet read. */
export function warmRoles(snapshot: ServerSnapshot, read: (id: ConnectionId, def: ServerResourceDef<unknown, undefined>) => void) {
  const id = snapshot.connection.id;
  const tag = versionTag(snapshot);
  for (const def of [rolesViewResource, roleCatalogResource] as ServerResourceDef<unknown, undefined>[]) {
    warmRemembered(id, def, tag);
    read(id, def);
  }
}

export type { RolesView };
