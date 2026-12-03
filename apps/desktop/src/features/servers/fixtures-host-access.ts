// Fixture Host access for browser previews and checks: the people on a Host with their Host
// abilities, their role on each server, and role presets. It keeps the machine's rules that
// matter to the UI: owners can't be changed, a delegated manager can only give abilities they
// hold, Owner and Administrator can't be set from here, and every write checks the version.
//
// Preview scenario (localStorage, then reload):
//   vesta.fixtures.hostaccess = 'delegate' (you are not an owner, you manage people's server roles)
import type { HostMemberships, HostPeople, HostPerson, HostServer, RolePreset, RolePresetPatch, RolePresets } from './native-hosts';
import type { RoleCapabilityInfo, RoleSummary } from './native-manage';
import { fixtureCapabilityCatalog } from './fixtures-manage';

const reject = (code: string, reason?: string): never => { throw { code, ...(reason ? { reason } : {}), retryAfterMs: null }; };
const clone = <T,>(value: T): T => structuredClone(value);

/** What the signed-in account may do on the whole Host in each scenario. */
export const DELEGATE_ABILITIES = ['host.view', 'host.memberships.manage', 'host.presets.manage'];
const OWNER_ROLES = new Set(['primary_owner', 'owner']);
const RESERVED_ROLES = new Set(['owner', 'administrator']);
const ROLE_RANK: Record<string, number> = { owner: 100, administrator: 90, maintainer: 60, moderator: 40, viewer: 20, 'pack-user': 10 };

interface HostAccessState {
  version: number;
  people: HostPerson[];
  /** account -> server -> role id */
  memberships: Map<string, Map<string, string | null>>;
  presets: RolePreset[];
}

export interface HostAccessDeps {
  servers: (hostId: string) => HostServer[];
  /** The signed-in account on that Host. */
  self: (hostId: string) => string;
  delegate: boolean;
  wait: (ms?: number) => Promise<unknown>;
}

export function createHostAccessFixtures(deps: HostAccessDeps) {
  const states = new Map<string, HostAccessState>();
  const state = (hostId: string): HostAccessState => {
    let value = states.get(hostId);
    if (value) return value;
    const self = deps.self(hostId);
    // The delegated scenario signs in as Rae; PlayerOne is the primary owner either way.
    const owner = deps.delegate ? 'acc-playerone' : self;
    const rae = deps.delegate ? self : 'acc-rae';
    value = {
      version: 1,
      people: [
        { accountId: owner, name: 'PlayerOne', role: 'primary_owner', capabilities: [] },
        { accountId: 'acc-sam', name: 'SamTheBuilder', role: 'owner', capabilities: [] },
        { accountId: rae, name: 'RedstoneRae', role: null, capabilities: [...DELEGATE_ABILITIES] },
        { accountId: 'acc-kai', name: 'Kai_builds', role: null, capabilities: ['host.view'] },
        { accountId: 'acc-mia', name: null, role: null, capabilities: [] },
      ],
      memberships: new Map([
        [rae, new Map([['srv-lobby', 'maintainer'], ['srv-creative', 'moderator']])],
        ['acc-kai', new Map([['srv-lobby', 'moderator']])],
        ['acc-mia', new Map([['srv-lobby', 'pack-user']])],
      ]),
      presets: [
        { id: 'preset-helpers', name: 'Helpers', rank: 30, capabilities: ['status.view', 'players.view', 'players.moderate', 'console.read'].map((capability) => ({ capability, scope: '*' })), defaultForNewServers: true, applicable: true },
        { id: 'preset-builders', name: 'Builders', rank: 25, capabilities: ['status.view', 'files.list', 'files.read', 'files.create'].map((capability) => ({ capability, scope: '*' })), defaultForNewServers: false, applicable: true },
        { id: 'preset-old-admin', name: 'Old admin copy', rank: 90, capabilities: [{ capability: 'credentials.manage', scope: '*' }], defaultForNewServers: false, applicable: false },
      ],
    };
    states.set(hostId, value);
    return value;
  };
  const me = (hostId: string) => state(hostId).people.find((person) => person.accountId === deps.self(hostId));
  const isOwner = (hostId: string) => OWNER_ROLES.has(me(hostId)?.role ?? '');
  const holds = (hostId: string, ability: string) => isOwner(hostId) || (me(hostId)?.capabilities.includes(ability) ?? false);
  const need = (hostId: string, ...abilities: string[]) => { if (!abilities.some((ability) => holds(hostId, ability))) reject('forbidden', 'management_forbidden'); };
  const check = (current: HostAccessState, expected: string) => { if (String(current.version) !== expected) reject('stale_target', 'precondition_failed'); };
  const bump = (current: HostAccessState) => String(++current.version);
  const person = (current: HostAccessState, accountId: string) => current.people.find((entry) => entry.accountId === accountId) ?? reject('not_found', 'not_found');
  const servers = (hostId: string) => deps.servers(hostId);
  const myRank = (hostId: string, serverId: string) => isOwner(hostId) ? 100 : ROLE_RANK[state(hostId).memberships.get(deps.self(hostId))?.get(serverId) ?? ''] ?? 0;
  const fits = (preset: Pick<RolePreset, 'rank' | 'capabilities'>) => preset.rank >= 1 && preset.rank <= 79
    && preset.capabilities.every((grant) => fixtureCapabilityCatalog.some((entry) => entry.id === grant.capability && entry.layer === 'server' && entry.delegable));

  return {
    async capabilityCatalog(hostId: string): Promise<RoleCapabilityInfo[]> {
      await deps.wait();
      need(hostId, 'host.view');
      return clone(fixtureCapabilityCatalog);
    },
    async people(hostId: string): Promise<HostPeople> {
      await deps.wait();
      need(hostId, 'host.access.manage', 'host.memberships.manage');
      const current = state(hostId);
      return { version: String(current.version), people: clone(current.people) };
    },
    async setPersonCapabilities(hostId: string, accountId: string, capabilities: string[], expectedVersion: string, _intentId: string) {
      await deps.wait();
      need(hostId, 'host.access.manage');
      const current = state(hostId);
      check(current, expectedVersion);
      const target = person(current, accountId);
      if (target.role) reject('forbidden', 'management_forbidden');
      for (const id of capabilities) {
        const entry = fixtureCapabilityCatalog.find((row) => row.id === id) ?? reject('invalid_input', 'invalid_request');
        if (entry.layer !== 'host') reject('forbidden', 'management_forbidden');
      }
      // A delegated manager must already hold everything the person has now and would get.
      if (!isOwner(hostId) && [...target.capabilities, ...capabilities].some((id) => !holds(hostId, id))) reject('forbidden', 'management_forbidden');
      target.capabilities = [...new Set(capabilities)];
      return { version: bump(current), person: clone(target) };
    },
    async personMemberships(hostId: string, accountId: string): Promise<HostMemberships> {
      await deps.wait();
      need(hostId, 'host.memberships.manage');
      const current = state(hostId);
      const target = person(current, accountId);
      const owner = OWNER_ROLES.has(target.role ?? '');
      const visible = servers(hostId).filter((server) => isOwner(hostId) || myRank(hostId, server.serverId) > 0);
      return {
        version: String(current.version),
        memberships: visible.map((server) => ({
          serverId: server.serverId, name: server.name, inherited: owner,
          roleId: owner ? 'owner' : current.memberships.get(accountId)?.get(server.serverId) ?? null,
        })),
      };
    },
    async setPersonMembership(hostId: string, accountId: string, serverId: string, roleId: string | null, expectedVersion: string, _intentId: string) {
      await deps.wait();
      need(hostId, 'host.memberships.manage');
      const current = state(hostId);
      check(current, expectedVersion);
      const target = person(current, accountId);
      if (OWNER_ROLES.has(target.role ?? '')) reject('forbidden', 'management_forbidden');
      if (!servers(hostId).some((server) => server.serverId === serverId)) reject('not_found', 'not_found');
      const before = current.memberships.get(accountId)?.get(serverId) ?? null;
      const rank = myRank(hostId, serverId);
      // The same per-server rank checks as the server's own people list.
      if ((roleId && (RESERVED_ROLES.has(roleId) || (ROLE_RANK[roleId] ?? 30) >= rank)) || (before && (ROLE_RANK[before] ?? 30) >= rank)) reject('forbidden', 'management_forbidden');
      const rows = current.memberships.get(accountId) ?? new Map<string, string | null>();
      rows.set(serverId, roleId);
      current.memberships.set(accountId, rows);
      return { version: bump(current), serverId, roleId };
    },
    async rolePresets(hostId: string): Promise<RolePresets> {
      await deps.wait();
      need(hostId, 'host.presets.manage');
      const current = state(hostId);
      return { version: String(current.version), presets: clone(current.presets) };
    },
    async createRolePreset(hostId: string, serverId: string, roleId: string, defaultForNewServers: boolean | null, expectedVersion: string, _intentId: string, role?: RoleSummary) {
      await deps.wait();
      need(hostId, 'host.presets.manage');
      const current = state(hostId);
      check(current, expectedVersion);
      if (defaultForNewServers && !isOwner(hostId)) reject('forbidden', 'management_forbidden');
      if (!servers(hostId).some((server) => server.serverId === serverId)) reject('not_found', 'not_found');
      const source = role ?? { id: roleId, name: roleId.replace(/^./, (letter) => letter.toUpperCase()), rank: ROLE_RANK[roleId] ?? 30, capabilities: [] };
      const draft = { id: `preset-${roleId}`, name: source.name, rank: source.rank, capabilities: clone(source.capabilities), defaultForNewServers: !!defaultForNewServers };
      const preset: RolePreset = { ...draft, applicable: fits(draft) };
      current.presets = [...current.presets.filter((entry) => entry.id !== preset.id), preset];
      return { version: bump(current), preset: clone(preset) };
    },
    async updateRolePreset(hostId: string, presetId: string, patch: RolePresetPatch, expectedVersion: string, _intentId: string) {
      await deps.wait();
      need(hostId, 'host.presets.manage');
      const current = state(hostId);
      check(current, expectedVersion);
      const preset = current.presets.find((entry) => entry.id === presetId) ?? reject('not_found', 'not_found');
      if (!Object.keys(patch).length) reject('invalid_input', 'invalid_request');
      if ((patch.defaultForNewServers !== undefined || preset.defaultForNewServers) && !isOwner(hostId)) reject('forbidden', 'management_forbidden');
      if (patch.name !== undefined && !patch.name.trim()) reject('invalid_input', 'invalid_request');
      const next = { ...preset, ...clone(patch) };
      if (next.defaultForNewServers && !fits(next)) reject('forbidden', 'management_forbidden');
      Object.assign(preset, next, { applicable: fits(next) });
      return { version: bump(current), preset: clone(preset) };
    },
    async deleteRolePreset(hostId: string, presetId: string, expectedVersion: string, _intentId: string) {
      await deps.wait();
      need(hostId, 'host.presets.manage');
      const current = state(hostId);
      check(current, expectedVersion);
      const preset = current.presets.find((entry) => entry.id === presetId) ?? reject('not_found', 'not_found');
      if (preset.defaultForNewServers && !isOwner(hostId)) reject('forbidden', 'management_forbidden');
      current.presets = current.presets.filter((entry) => entry.id !== presetId);
      return { version: bump(current), id: presetId };
    },
    async applyRolePreset(hostId: string, presetId: string, serverId: string, expectedVersion: string, _intentId: string) {
      await deps.wait();
      need(hostId, 'host.presets.manage');
      const current = state(hostId);
      check(current, expectedVersion);
      const preset = current.presets.find((entry) => entry.id === presetId) ?? reject('not_found', 'not_found');
      if (!preset.applicable) reject('forbidden', 'management_forbidden');
      if (preset.rank >= myRank(hostId, serverId)) reject('forbidden', 'management_forbidden');
      const role: RoleSummary = { id: preset.id, name: preset.name, rank: preset.rank, builtin: false, editable: true, modified: false, capabilities: clone(preset.capabilities) };
      return { version: bump(current), role };
    },
    /** The account's own Host abilities, as GET /v1/host reports them. */
    hostCapabilities(hostId: string): string[] {
      return isOwner(hostId) ? fixtureCapabilityCatalog.filter((entry) => entry.layer === 'host').map((entry) => entry.id) : clone(me(hostId)?.capabilities ?? []);
    },
    role(hostId: string): string {
      return me(hostId)?.role ?? 'member';
    },
  };
}
