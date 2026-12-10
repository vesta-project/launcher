// Fixture backups, access and pack management for browser previews and checks. It keeps
// the agent's rules that matter to the UI: capability checks, rank-limited role changes,
// optimistic versions, two-step in-place restore that needs a stopped server, one-time
// invitation codes, and monotonic pack revisions.
import type { ConnectionId, ServerCommandError, ServerOperation } from './native';
import type {
  AccessSources, BackupJob, BackupOverview, BackupSnapshot, BackupStorage, DefaultAccess, DefaultAccessSettings, Invitation, IssuedInvitation,
  PackOutcome, RoleCapabilityInfo, RoleDraft, RoleOverride, RolePatch, RoleSummary, ServerDevice, ServerUser,
} from './native-manage';
import { capabilitiesForRole, gate, roleKey } from './capabilities';
import type { BackupConfiguration, BackupConfigDraft, BackupConfigOutcome, BackupPolicy, BackupPolicyDraft, BackupPolicyOutcome, BackupProfileConfig } from './native-backups-config';
import type { BackupHistory, BackupPoint } from './native-backup-history';

export interface ManageHost {
  /** Throws `not_found` for unknown connections. */
  server(id: ConnectionId): {
    snapshot: { backupsConfigured?: boolean | null; capabilities: import('./native').CapabilityView; status: { state: string } | null; pack: { hostedRevision: string | null; minimumRevision: string | null; status: 'published' | 'unpublished' } | null; connection: { role: string | null; signInMethod?: string } };
  };
  requireOnline(target: ReturnType<ManageHost['server']>): void;
  requireCapability(target: ReturnType<ManageHost['server']>, capability: string): void;
  record(target: ReturnType<ManageHost['server']>, intent: string, summary?: ServerOperation['summary']): ServerOperation;
  publish(target: ReturnType<ManageHost['server']>): void;
  backupFailed(id: ConnectionId, profile: string, errorCode: string): void;
  wait(ms?: number): Promise<unknown>;
}

const fail = (code: ServerCommandError['code'], reason?: string): never => { throw { code, reason, retryAfterMs: null } satisfies ServerCommandError; };
const hex = (length: number) => Array.from({ length }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
const clone = <T,>(value: T): T => structuredClone(value);
const version = () => `v${hex(8)}`;

/** Owner and Administrator mark reserved authority; Player and Public are older fixed roles. */
const LOCKED_ROLES = new Set(['owner', 'administrator', 'player', 'public']);
const builtinRoles: RoleSummary[] = [
  ['owner', 'Owner', 100], ['administrator', 'Administrator', 90], ['maintainer', 'Maintainer', 60],
  ['moderator', 'Moderator', 40], ['viewer', 'Viewer', 20], ['pack-user', 'Pack user', 10], ['player', 'Player', 5], ['public', 'Public', 1],
].map(([id, name, rank]) => ({
  id: id as string, name: name as string, rank: rank as number, builtin: true, editable: !LOCKED_ROLES.has(id as string), modified: false,
  capabilities: (capabilitiesForRole(id as string) ?? ['public.info']).map((capability) => ({ capability, scope: '*' })),
}));
const roleById = (roles: RoleSummary[], id: string) => roles.find((role) => role.id === id) ?? fail('not_found');
const SAFE_DEFAULT_ABILITIES = new Set(['public.info', 'pack.download', 'pack.realtime', 'pack.access']);
const safeDefaultRole = (role: RoleSummary) => role.capabilities.every(({ capability, scope }) =>
  scope === '*' && (SAFE_DEFAULT_ABILITIES.has(capability) || (role.id === 'pack-user' && capability === 'status.view')));
/** Abilities that cover the whole Host, worded like the machine words them. */
const HOST_ABILITIES: [string, string, string, boolean][] = [
  ['host.view', 'See the Host', 'See this Host and the servers you belong to.', true],
  ['host.access.manage', 'Manage Host access', 'Give and take away Host abilities, and see linked devices.', true],
  ['host.memberships.manage', 'Manage server roles for people', "Set or clear a person's role on each server.", true],
  ['host.presets.manage', 'Manage role presets', 'Save, edit and apply role presets.', true],
  ['host.servers.create', 'Create servers', 'Create new servers on this Host.', true],
  ['host.servers.remove', 'Remove servers', 'Remove a server you can access. It can be brought back.', true],
  ['host.servers.purge', 'Delete removed servers', 'Delete removed servers for good. Removing alone keeps a server restorable.', true],
  ['host.settings.edit', 'Change Host settings', 'Rename the Host and change its settings.', true],
  ['owner.recovery', 'Owner recovery', 'Recover ownership of this Host.', false],
  ['agent.install', 'Install Vesta Server', 'Install or update Vesta Server.', false],
];
/** Every ability, Host and server. Server role editors use `layer: 'server'` only. */
export const fixtureCapabilityCatalog: RoleCapabilityInfo[] = [
  ...HOST_ABILITIES.map(([id, label, description, delegable]): RoleCapabilityInfo => ({ id, label, description, group: 'Host', layer: 'host', delegable })),
  ...(capabilitiesForRole('owner') ?? []).map((id): RoleCapabilityInfo => {
    const [group, action = id] = id.split('.');
    const label = action.replaceAll('_', ' ').replace(/^./, (letter) => letter.toUpperCase());
    const title = group!.replaceAll('-', ' ').replace(/^./, (letter) => letter.toUpperCase());
    return { id, label, group: title, layer: 'server', description: `${label} in ${title.toLowerCase()}.`, delegable: !['credentials.manage', 'security.manage', 'backups.configure', 'backups.restore', 'recovery.export', 'access-sources.manage', 'devices.revoke'].includes(id) };
  }),
];
const roleCatalog = fixtureCapabilityCatalog;
/** Preview only: servers that are off, by connection id. The Host fixtures list them as disabled. */
export const fixtureDisabled = new Set<string>(['host-people:srv-creative']);
/** On and off per server: the version each switch is checked against. */
const enabledVersions = new Map<ConnectionId, number>();

interface ManageState {
  profiles: BackupProfileConfig[];
  backupRevision: number | null;
  repositoryInitialized: boolean;
  backupLimits: BackupStorage['limits'];
  configReceipts: Map<string, { payload: string; result: BackupConfigOutcome }>;
  jobs: BackupJob[];
  snapshots: Record<string, BackupSnapshot[]>;
  /** Branches: which point each one descends from, its name and whether retention may drop it. */
  lineage: Map<string, { parentId: string | null; label: string | null; kept: boolean }>;
  /** Safety snapshots taken before a restore: the tips of branches left behind. */
  safetyPoints: (BackupSnapshot & { profile: string })[];
  /** The point the live world descends from. */
  head: string | null;
  recoveryRequired: boolean;
  pendingRestore: Map<string, { expiresAtMs: number }>;
  roles: RoleSummary[];
  roleVersion: number;
  users: ServerUser[];
  devices: ServerDevice[];
  invitations: Invitation[];
  access: AccessSources;
  defaultAccess: DefaultAccessSettings;
}

function seed(): ManageState {
  const now = Date.now();
  const day = 86_400_000;
  const roles = clone(builtinRoles);
  const user = (id: string, name: string, roleId: string, devices: number): ServerUser => ({
    id, displayName: name, minecraftAccounts: [{ uuid: crypto.randomUUID(), name }],
    roles: [{ role: roleById(roles, roleId), expiresAtMs: null }], overrides: [], rank: roleById(roles, roleId).rank, deviceCount: devices, version: '1',
  });
  return {
    backupRevision: null,
    repositoryInitialized: true,
    backupLimits: { maxSnapshots: 60, maxRepositoryBytes: 20_000_000_000, minFreeBytes: 5_000_000_000 },
    configReceipts: new Map(),
    profiles: [
      { name: 'daily', mode: 'online', keepTotal: 30, keepHourly: 0, keepLast: 7, keepDaily: 7, keepWeekly: 4, keepMonthly: 3, onMutation: 'fail-world', warnSeconds: 60, maxSnapshots: 30, include: [], exclude: [] },
      { name: 'before-updates', mode: 'stopped', keepTotal: 5, keepHourly: 0, keepLast: 5, keepDaily: 0, keepWeekly: 0, keepMonthly: 0, onMutation: 'fail-any', warnSeconds: 0, maxSnapshots: 5, include: [], exclude: ['logs/'] },
    ],
    jobs: [
      { id: `job-${hex(6)}`, profile: 'daily', kind: 'backup', state: 'succeeded', requestedBy: 'Nightly backup', snapshotId: hex(32), errorCode: null,
        createdAtMs: now - day / 3, startedAtMs: now - day / 3, finishedAtMs: now - day / 3 + 94_000,
        result: { filesNew: 128, filesChanged: 412, filesUnmodified: 9_812, dataAdded: 184_320_000, consistency: 'world_save_consistent', worldChanged: true } },
      { id: `job-${hex(6)}`, profile: 'daily', kind: 'verify', state: 'succeeded', requestedBy: 'PlayerOne', snapshotId: null, errorCode: null,
        createdAtMs: now - day, startedAtMs: now - day, finishedAtMs: now - day + 40_000, result: { verified: true } },
      { id: `job-${hex(6)}`, profile: 'before-updates', kind: 'backup', state: 'failed', requestedBy: 'RedstoneRae', snapshotId: null, errorCode: 'backup_requires_stopped_server',
        createdAtMs: now - 2 * day, startedAtMs: now - 2 * day, finishedAtMs: now - 2 * day + 2_000, result: null },
    ],
    // A world restored two and a half days ago to the point from four days ago: the days in
    // between stay as a branch, its tip the safety snapshot taken before the restore.
    ...(() => {
      const daily = Array.from({ length: 7 }, (_, index) => ({ id: hex(32), time: new Date(now - index * day - day / 3).toISOString(), safety: false }));
      const updates = { id: hex(32), time: new Date(now - 6 * day).toISOString(), safety: false };
      const safety = { id: hex(32), time: new Date(now - 2.6 * day).toISOString(), safety: true, profile: 'daily' };
      const [d0, d1, d2, d3, d4, d5, d6] = daily.map((point) => point.id) as [string, string, string, string, string, string, string];
      const lineage = new Map<string, { parentId: string | null; label: string | null; kept: boolean }>([
        [d6, { parentId: null, label: null, kept: false }],
        [updates.id, { parentId: d6, label: 'Before 1.21.4', kept: true }],
        [d5, { parentId: updates.id, label: null, kept: false }],
        [d4, { parentId: d5, label: null, kept: false }],
        [d3, { parentId: d4, label: null, kept: false }],
        [safety.id, { parentId: d3, label: 'Nether portal attempt', kept: true }],
        [d2, { parentId: d4, label: null, kept: false }],
        [d1, { parentId: d2, label: null, kept: false }],
        [d0, { parentId: d1, label: null, kept: false }],
      ]);
      return { snapshots: { daily, 'before-updates': [updates] }, lineage, safetyPoints: [safety], head: d0 };
    })(),
    recoveryRequired: false,
    pendingRestore: new Map(),
    roles,
    roleVersion: 1,
    users: [user('p-self', 'PlayerOne', 'owner', 2), user('p-rae', 'RedstoneRae', 'maintainer', 1), user('p-kai', 'Kai_builds', 'moderator', 1), user('p-alex', 'Alex', 'player', 1), user('p-mia', 'MiaCrafts', 'pack-user', 1), user('p-oak', 'OakLeaf', 'pack-user', 2), user('p-zed', 'zed_mines', 'pack-user', 1)],
    devices: [
      { id: 'd-self', name: 'This computer', revoked: false, current: true, userId: 'p-self', userName: 'PlayerOne', lastSeenAtMs: now },
      { id: 'd-laptop', name: 'Travel laptop', revoked: false, current: false, userId: 'p-self', userName: 'PlayerOne', lastSeenAtMs: now - 5 * day },
      { id: 'd-rae', name: "Rae's laptop", revoked: false, current: false, userId: 'p-rae', userName: 'RedstoneRae', lastSeenAtMs: now - 900_000 },
      { id: 'd-kai', name: 'Kai PC', revoked: false, current: false, userId: 'p-kai', userName: 'Kai_builds', lastSeenAtMs: now - 3 * day },
      { id: 'd-kai-old', name: 'Old laptop', revoked: true, current: false, userId: 'p-kai', userName: 'Kai_builds', lastSeenAtMs: now - 40 * day },
      { id: 'd-alex', name: 'Alex desktop', revoked: false, current: false, userId: 'p-alex', userName: 'Alex', lastSeenAtMs: now - 2 * day },
      { id: 'd-mia', name: 'Mia gaming PC', revoked: false, current: false, userId: 'p-mia', userName: 'MiaCrafts', lastSeenAtMs: now - 6 * 3_600_000 },
      { id: 'd-oak-1', name: 'OakLeaf desktop', revoked: false, current: false, userId: 'p-oak', userName: 'OakLeaf', lastSeenAtMs: now - day },
      { id: 'd-oak-2', name: 'OakLeaf laptop', revoked: false, current: false, userId: 'p-oak', userName: 'OakLeaf', lastSeenAtMs: now - 9 * day },
      { id: 'd-zed', name: 'zed steam deck', revoked: false, current: false, userId: 'p-zed', userName: 'zed_mines', lastSeenAtMs: now - 4 * day },
    ],
    invitations: [{ id: `inv-${hex(6)}`, role: roleById(roles, 'moderator'), createdAtMs: now - 600_000, expiresAtMs: now + 2_400_000, createdBy: 'PlayerOne' }],
    access: { anonymous: 'public', newUser: 'public', whitelist: 'player', whitelistEnabled: true, password: 'player', autoWhitelistRoles: ['owner', 'administrator'], version: version() },
    defaultAccess: { defaultRoleId: null, visibility: 'private' },
  };
}

export function createManageFixtures(host: ManageHost, defaultAccessScenario?: string | null) {
  const states = new Map<ConnectionId, ManageState>();
  const state = (id: ConnectionId) => {
    const target = host.server(id);
    let value = states.get(id);
    if (!value) {
      value = seed();
      if (!target.snapshot.backupsConfigured) {
        value.profiles = []; value.jobs = []; value.snapshots = {}; value.lineage = new Map(); value.safetyPoints = []; value.head = null; value.repositoryInitialized = false;
        value.backupLimits = { maxSnapshots: null, maxRepositoryBytes: null, minFreeBytes: 1_073_741_824 };
      }
      // On a Vesta Server, the machine's owner is marked and counts every device it linked to the machine.
      if (target.snapshot.connection.signInMethod === 'host') {
        if (roleKey(target.snapshot.connection.role) === 'owner') value.users = value.users.map((user) => (user.id === 'p-self' ? { ...user, machineOwner: true, deviceCount: 3 } : user));
        if (defaultAccessScenario === 'public' || defaultAccessScenario === 'delegate') value.defaultAccess = { defaultRoleId: 'pack-user', visibility: 'public' };
      }
      states.set(id, value);
    }
    return value;
  };
  const callerRank = (id: ConnectionId) => {
    const role = roleKey(host.server(id).snapshot.connection.role ?? 'public');
    return builtinRoles.find((entry) => entry.id === role)?.rank ?? 1;
  };
  const job = (id: ConnectionId, profile: string, kind: BackupJob['kind'], requestedBy = 'PlayerOne'): BackupJob => {
    const created: BackupJob = { id: `job-${hex(6)}`, profile, kind, state: 'queued', requestedBy, snapshotId: null, errorCode: null, createdAtMs: Date.now(), startedAtMs: null, finishedAtMs: null, result: null };
    state(id).jobs.unshift(created);
    return created;
  };
  const progress = (created: BackupJob, onDone?: () => void) => {
    setTimeout(() => { created.state = 'running'; created.startedAtMs = Date.now(); }, 400);
    setTimeout(() => { created.state = 'succeeded'; created.finishedAtMs = Date.now(); onDone?.(); }, 2400);
  };
  const knownProfile = (id: ConnectionId, profile: string) => { if (!state(id).profiles.some((entry) => entry.name === profile)) fail('not_found'); };
  const bumpRoles = (current: ManageState) => {
    const revision = String(++current.roleVersion);
    for (const user of current.users) user.version = revision;
    return revision;
  };
  const defaultAccessView = (id: ConnectionId): DefaultAccess => {
    const target = host.server(id);
    if (target.snapshot.connection.signInMethod !== 'host' || defaultAccessScenario === 'old') fail('unsupported');
    host.requireCapability(target, 'access-sources.manage');
    const current = state(id);
    return {
      ...current.defaultAccess,
      version: String(current.roleVersion),
      canManageVisibility: roleKey(target.snapshot.connection.role) === 'owner',
      eligibleRoles: current.roles.filter(safeDefaultRole).map(({ id, name }) => ({ id, name })),
    };
  };
  const viewRoles = (id: ConnectionId) => {
    const target = host.server(id);
    if (!['principals.view', 'roles.create', 'roles.manage', 'roles.assign', 'roles.revoke'].some((cap) => gate(target.snapshot.capabilities, cap) === 'allowed')) fail('forbidden', 'management_forbidden');
    return state(id);
  };
  const editable = (connectionId: ConnectionId, current: ManageState, expected: string, role?: RoleSummary) => {
    const target = host.server(connectionId);
    host.requireOnline(target);
    if (!role || gate(target.snapshot.capabilities, 'roles.manage') !== 'allowed') host.requireCapability(target, 'roles.create');
    if (String(current.roleVersion) !== expected) fail('stale_target', 'precondition_failed');
    if (role && (role.editable === false || role.rank >= callerRank(connectionId))) fail('forbidden', 'management_forbidden');
  };
  const validateGrants = (connectionId: ConnectionId, grants: readonly { capability: string }[]) => {
    if (new Set(grants.map((grant) => grant.capability)).size !== grants.length) fail('invalid_input', 'invalid_request');
    for (const { capability } of grants) {
      const entry = roleCatalog.find((row) => row.id === capability) ?? fail('invalid_input', 'invalid_request');
      if (!entry.delegable || entry.layer !== 'server') fail('forbidden', 'management_forbidden');
      host.requireCapability(host.server(connectionId), capability);
    }
  };
  const validateRole = (connectionId: ConnectionId, role: RoleSummary) => {
    if (!role.name.trim() || !Number.isInteger(role.rank) || role.rank < 1 || role.rank > 79 || role.capabilities.some((grant) => grant.scope !== '*')) fail('invalid_input', 'invalid_request');
    if (role.rank >= callerRank(connectionId)) fail('forbidden', 'management_forbidden');
    validateGrants(connectionId, role.capabilities);
  };
  const collectionBytes = (current: ManageState, name: string) => (current.snapshots[name]?.length ?? 0) * 41_200_000;

  return {
    async backupPolicy(connectionId: ConnectionId): Promise<BackupPolicy> {
      await host.wait();
      host.requireCapability(host.server(connectionId), 'backups.view');
      const current = state(connectionId);
      return clone({ source: current.backupRevision === null ? 'host_config' : 'stored', revision: current.backupRevision, profiles: current.profiles, limits: current.backupLimits });
    },
    async backupPolicyUpdate(connectionId: ConnectionId, draft: BackupPolicyDraft, expectedRevision: number | null, intentId: string): Promise<BackupPolicyOutcome> {
      const limits = draft.limits ?? { maxSnapshots: null, maxRepositoryBytes: null, minFreeBytes: 1_073_741_824 };
      const { revision } = await this.backupConfigure(connectionId, { profiles: draft.profiles, limits, initializeRepository: false }, expectedRevision, intentId);
      return { source: 'stored', revision };
    },
    async backupConfiguration(connectionId: ConnectionId): Promise<BackupConfiguration> {
      await host.wait();
      const target = host.server(connectionId);
      host.requireOnline(target); host.requireCapability(target, 'backups.configure');
      const current = state(connectionId);
      return clone({ source: current.backupRevision === null ? 'host_config' : 'stored', revision: current.backupRevision,
        profiles: current.profiles, limits: current.backupLimits, backupsConfigured: current.profiles.length > 0,
        repository: { kind: 'local', location: 'C:\\Vesta\\instances\\riverside\\backups\\repository', initialized: current.repositoryInitialized }, scheduleOwner: 'automation' });
    },
    async backupConfigure(connectionId: ConnectionId, draft: BackupConfigDraft, expectedRevision: number | null, intentId: string): Promise<BackupConfigOutcome> {
      await host.wait();
      const target = host.server(connectionId);
      host.requireOnline(target); host.requireCapability(target, 'backups.configure');
      const current = state(connectionId);
      const payload = JSON.stringify({ draft, expectedRevision });
      const receipt = current.configReceipts.get(intentId);
      if (receipt) { if (receipt.payload !== payload) fail('conflict'); return clone(receipt.result); }
      if (!intentId || draft.profiles.length > 16 || new Set(draft.profiles.map((p) => p.name)).size !== draft.profiles.length) fail('invalid_input');
      const bounded = (n: number, max: number) => Number.isSafeInteger(n) && n >= 0 && n <= max;
      const relative = (p: string) => p.length > 0 && p.length <= 512 && !p.startsWith('/') && !/[\\:*?\[\]{}\x00-\x1f]/.test(p) && p.split('/').every((s) => s && s !== '.' && s !== '..');
      for (const p of draft.profiles) {
        if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(p.name) || !['online', 'stopped'].includes(p.mode)
          || !['warn', 'fail-world', 'fail-any'].includes(p.onMutation)
          || ![p.keepTotal ?? 0, p.keepHourly ?? 0, p.keepLast, p.keepDaily, p.keepWeekly, p.keepMonthly].every((v) => bounded(v, 1000))
          || !bounded(p.warnSeconds, 600) || (p.maxSnapshots !== null && (!bounded(p.maxSnapshots, 4294967295) || p.maxSnapshots === 0))
          || [p.maxSnapshotBytes, p.maxCollectionBytes].some((v) => v != null && (!Number.isSafeInteger(v) || v <= 0))
          || p.include.length > 64 || !p.include.every(relative) || p.exclude.length > 64
          || p.exclude.some((s) => !s || s.length > 512 || /[\x00-\x1f]/.test(s) || /^[!#\\]/.test(s) || s.split('/').includes('..'))) fail('invalid_input');
      }
      if (![draft.limits.maxSnapshots, draft.limits.maxRepositoryBytes].every((v) => v === null || (bounded(v, Number.MAX_SAFE_INTEGER) && v > 0)) || !bounded(draft.limits.minFreeBytes, Number.MAX_SAFE_INTEGER)) fail('invalid_input');
      if (current.backupRevision !== expectedRevision) fail('stale_target');
      current.profiles = clone(draft.profiles); current.backupLimits = clone(draft.limits);
      if (draft.initializeRepository) current.repositoryInitialized = true;
      current.backupRevision = (current.backupRevision ?? 0) + 1;
      target.snapshot.backupsConfigured = current.profiles.length > 0;
      const result = { revision: current.backupRevision };
      current.configReceipts.set(intentId, { payload, result });
      host.publish(target);
      return clone(result);
    },
    async backups(connectionId: ConnectionId, before: string | null): Promise<BackupOverview> {
      await host.wait();
      host.requireCapability(host.server(connectionId), 'backups.view');
      const current = state(connectionId);
      const start = before ? Number(before) : 0;
      return clone({ profiles: current.profiles, jobs: current.jobs.slice(start, start + 50), nextBefore: start + 50 < current.jobs.length ? String(start + 50) : null, recoveryRequired: current.recoveryRequired });
    },
    async backupSnapshots(connectionId: ConnectionId, profile: string): Promise<BackupSnapshot[]> {
      await host.wait(300);
      host.requireCapability(host.server(connectionId), 'backups.view');
      knownProfile(connectionId, profile);
      return clone(state(connectionId).snapshots[profile] ?? []);
    },
    async backupStorage(connectionId: ConnectionId): Promise<BackupStorage> {
      await host.wait();
      host.requireCapability(host.server(connectionId), 'backups.view');
      const current = state(connectionId);
      const restorePoints = Object.values(current.snapshots).flat().filter((entry) => !entry.safety).length;
      return { repositoryBytes: current.repositoryInitialized ? 3_410_000_000 : 0, restorePoints, safetySnapshots: Object.values(current.snapshots).flat().filter((entry) => entry.safety).length,
        freeBytes: 182_000_000_000, limits: clone(current.backupLimits), stopped: null,
        profiles: current.profiles.map(({ name, maxSnapshotBytes, maxCollectionBytes }) => ({ name, collectionBytes: collectionBytes(current, name), maxSnapshotBytes: maxSnapshotBytes ?? null, maxCollectionBytes: maxCollectionBytes ?? null })) };
    },
    async backupRun(connectionId: ConnectionId, profile: string, _intentId: string): Promise<BackupJob> {
      await host.wait();
      const target = host.server(connectionId);
      host.requireOnline(target);
      host.requireCapability(target, 'backups.create');
      knownProfile(connectionId, profile);
      const created = job(connectionId, profile, 'backup');
      const current = state(connectionId);
      const settings = current.profiles.find((entry) => entry.name === profile)!;
      const errorCode = settings.mode === 'stopped' && target.snapshot.status?.state !== 'stopped' ? 'backup_requires_stopped_server'
        : settings.maxSnapshotBytes != null && settings.maxSnapshotBytes < 184_320_000 ? 'backup_snapshot_size_limit_reached'
        : settings.maxCollectionBytes != null && settings.maxCollectionBytes < 41_200_000 ? 'backup_collection_limit_reached'
        : null;
      if (errorCode) {
        setTimeout(() => {
          created.state = 'failed'; created.errorCode = errorCode; created.finishedAtMs = Date.now();
          host.backupFailed(connectionId, profile, errorCode);
        }, 600);
        return clone(created);
      }
      progress(created, () => {
        created.snapshotId = hex(32);
        created.result = { filesNew: 12, filesChanged: 96, filesUnmodified: 10_204, dataAdded: 41_200_000, consistency: 'world_save_consistent', worldChanged: true };
        state(connectionId).snapshots[profile] = [{ id: created.snapshotId, time: new Date().toISOString(), safety: false }, ...(state(connectionId).snapshots[profile] ?? [])];
        const current = state(connectionId); current.lineage.set(created.snapshotId, { parentId: current.head, label: null, kept: false }); current.head = created.snapshotId;
      });
      return clone(created);
    },
    async backupVerify(connectionId: ConnectionId, profile: string, _intentId: string): Promise<BackupJob> {
      await host.wait();
      const target = host.server(connectionId);
      host.requireOnline(target);
      host.requireCapability(target, 'backups.verify');
      knownProfile(connectionId, profile);
      const created = job(connectionId, profile, 'verify');
      progress(created, () => { created.result = { verified: true }; });
      return clone(created);
    },
    async backupRestoreCopy(connectionId: ConnectionId, profile: string, snapshot: string, _paths: string[], _intentId: string): Promise<BackupJob> {
      await host.wait();
      const target = host.server(connectionId);
      host.requireOnline(target);
      host.requireCapability(target, 'backups.restore');
      if (!(state(connectionId).snapshots[profile] ?? []).some((entry) => entry.id === snapshot)) fail('not_found');
      const created = job(connectionId, profile, 'restore');
      created.snapshotId = snapshot;
      progress(created);
      return clone(created);
    },
    async backupRestorePrepare(connectionId: ConnectionId, profile: string, snapshot: string, _paths: string[], skipSafetySnapshot: boolean, _intentId: string) {
      await host.wait();
      const target = host.server(connectionId);
      host.requireOnline(target);
      host.requireCapability(target, 'backups.restore');
      if (target.snapshot.status?.state !== 'stopped') fail('stale_target');
      // Like the agent: the profile's restore points, or the safety snapshots its own restores took.
      if (![...(state(connectionId).snapshots[profile] ?? []), ...state(connectionId).safetyPoints.filter((entry) => entry.profile === profile)].some((entry) => entry.id === snapshot)) fail('not_found');
      const created = job(connectionId, profile, 'restore_in_place');
      created.state = 'awaiting_confirmation';
      created.snapshotId = snapshot;
      created.result = { safetySnapshotId: skipSafetySnapshot ? null : hex(32) };
      const expiresAtMs = Date.now() + 120_000;
      state(connectionId).pendingRestore.set(created.id, { expiresAtMs });
      return { job: clone(created), expiresAtMs };
    },
    async backupRestoreConfirm(connectionId: ConnectionId, jobId: string): Promise<BackupJob> {
      await host.wait();
      const target = host.server(connectionId);
      host.requireCapability(target, 'backups.restore');
      const current = state(connectionId);
      const pending = current.pendingRestore.get(jobId);
      const created = current.jobs.find((entry) => entry.id === jobId) ?? fail('not_found');
      if (!pending) fail('conflict');
      current.pendingRestore.delete(jobId);
      if (pending!.expiresAtMs < Date.now()) { created.state = 'failed'; created.errorCode = 'backup_confirmation_expired'; fail('confirmation_expired'); }
      if (target.snapshot.status?.state !== 'stopped') { created.state = 'failed'; created.errorCode = 'backup_requires_stopped_server'; fail('stale_target'); }
      created.state = 'queued';
      progress(created, () => {
        created.result = { ...created.result, filesWritten: 3_204, filesRemoved: 18 };
        // The world now descends from the restored point; what it was before is kept as a branch tip.
        const safetyId = created.result.safetySnapshotId;
        if (safetyId) {
          current.safetyPoints.unshift({ id: safetyId, time: new Date().toISOString(), safety: true, profile: created.profile });
          current.lineage.set(safetyId, { parentId: current.head, label: null, kept: true });
        }
        current.head = created.snapshotId;
      });
      return clone(created);
    },
    /** GET backups/history: every restore point with its parent, newest first, and the live head. */
    async backupHistory(connectionId: ConnectionId): Promise<BackupHistory> {
      await host.wait(200);
      host.requireCapability(host.server(connectionId), 'backups.view');
      const current = state(connectionId);
      const points: BackupPoint[] = [
        ...Object.entries(current.snapshots).flatMap(([profile, list]) => list.map((entry) => ({ ...entry, profile }))),
        ...current.safetyPoints,
      ].map((entry) => { const line = current.lineage.get(entry.id); return { id: entry.id, time: entry.time, profile: entry.profile, safety: entry.safety, parentId: line?.parentId ?? null, label: line?.label ?? null, kept: line?.kept ?? false }; })
        .sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
      return clone({ head: current.head, points });
    },
    async backupPointMetadata(connectionId: ConnectionId, pointId: string) {
      await host.wait(200);
      host.requireCapability(host.server(connectionId), 'backups.view');
      const line = state(connectionId).lineage.get(pointId) ?? fail('not_found');
      return { label: line.label, kept: line.kept, revision: JSON.stringify(line) };
    },
    /** Update the metadata revision the caller read. */
    async backupPointUpdate(connectionId: ConnectionId, pointId: string, request: { label?: string | null; kept?: boolean }, expectedRevision: string, _intentId: string): Promise<BackupPoint> {
      await host.wait(200);
      const target = host.server(connectionId);
      host.requireOnline(target);
      host.requireCapability(target, 'backups.restore');
      const current = state(connectionId);
      const line = current.lineage.get(pointId) ?? fail('not_found');
      if (JSON.stringify(line) !== expectedRevision) fail('stale_target');
      if (request.label !== undefined) {
        const label = request.label?.trim() || null;
        if (label && label.length > 60) fail('invalid_input');
        line.label = label;
      }
      if (request.kept !== undefined) line.kept = request.kept;
      return (await this.backupHistory(connectionId)).points.find((point) => point.id === pointId) ?? fail('not_found');
    },
    /** One-step restore in place, as `server-backups-v1` Hosts take it: safety snapshot, then restore. */
    async backupRestoreNow(connectionId: ConnectionId, snapshot: string, _paths: string[], _intentId: string): Promise<BackupJob> {
      await host.wait();
      const target = host.server(connectionId);
      host.requireOnline(target);
      host.requireCapability(target, 'backups.restore');
      if (target.snapshot.status?.state !== 'stopped') fail('stale_target');
      const current = state(connectionId);
      const point = [...Object.entries(current.snapshots).flatMap(([profile, list]) => list.map((entry) => ({ ...entry, profile }))), ...current.safetyPoints]
        .find((entry) => entry.id === snapshot) ?? fail('not_found');
      const created = job(connectionId, point.profile, 'restore_in_place');
      created.snapshotId = snapshot;
      const safetyId = hex(32);
      progress(created, () => {
        created.result = { safetySnapshotId: safetyId, filesWritten: 3_204, filesRemoved: 18 };
        current.safetyPoints.unshift({ id: safetyId, time: new Date().toISOString(), safety: true, profile: point.profile });
        current.lineage.set(safetyId, { parentId: current.head, label: null, kept: false });
        current.head = snapshot;
      });
      return clone(created);
    },
    async backupDelete(connectionId: ConnectionId, snapshot: string, _intentId: string): Promise<void> {
      await host.wait(200);
      const target = host.server(connectionId);
      host.requireOnline(target);
      host.requireCapability(target, 'backups.configure');
      const current = state(connectionId);
      if (current.lineage.get(snapshot)?.kept) fail('conflict');
      const before = current.safetyPoints.length + Object.values(current.snapshots).flat().length;
      current.safetyPoints = current.safetyPoints.filter((entry) => entry.id !== snapshot);
      for (const profile of Object.keys(current.snapshots)) current.snapshots[profile] = current.snapshots[profile]!.filter((entry) => entry.id !== snapshot);
      if (current.safetyPoints.length + Object.values(current.snapshots).flat().length === before) fail('not_found');
      current.lineage.delete(snapshot);
    },
    async backupResolveRecovery(connectionId: ConnectionId, jobId: string): Promise<BackupJob> {
      await host.wait();
      host.requireCapability(host.server(connectionId), 'backups.restore');
      const current = state(connectionId);
      const found = current.jobs.find((entry) => entry.id === jobId) ?? fail('not_found');
      found.state = 'failed';
      current.recoveryRequired = false;
      return clone(found);
    },

    async users(connectionId: ConnectionId, offset: number) {
      await host.wait();
      host.requireCapability(host.server(connectionId), 'principals.view');
      const all = state(connectionId).users;
      return clone({ users: all.slice(offset, offset + 50), nextOffset: offset + 50 < all.length ? offset + 50 : null });
    },
    async roles(connectionId: ConnectionId) {
      await host.wait(60);
      host.requireCapability(host.server(connectionId), 'principals.view');
      return clone(state(connectionId).roles);
    },
    async rolesView(connectionId: ConnectionId) {
      await host.wait();
      const current = viewRoles(connectionId);
      return { roles: clone(current.roles), version: String(current.roleVersion) };
    },
    async roleCapabilities(connectionId: ConnectionId) {
      await host.wait();
      viewRoles(connectionId);
      return clone(roleCatalog);
    },
    async roleCreate(connectionId: ConnectionId, draft: RoleDraft, expectedVersion: string, _intentId: string) {
      await host.wait();
      const current = state(connectionId);
      editable(connectionId, current, expectedVersion);
      const role: RoleSummary = { ...clone(draft), id: crypto.randomUUID(), builtin: false };
      validateRole(connectionId, role);
      current.roles.push(role);
      return { role: clone(role), version: bumpRoles(current) };
    },
    async roleUpdate(connectionId: ConnectionId, roleId: string, patch: RolePatch, expectedVersion: string, _intentId: string) {
      await host.wait();
      const current = state(connectionId);
      const role = roleById(current.roles, roleId);
      editable(connectionId, current, expectedVersion, role);
      const updated = { ...role, ...clone(patch), ...(role.builtin ? { modified: true } : {}) };
      validateRole(connectionId, updated);
      if (current.defaultAccess.defaultRoleId === roleId && !safeDefaultRole(updated)) fail('forbidden', 'management_forbidden');
      Object.assign(role, updated);
      for (const user of current.users) if (user.roles.some((assignment) => assignment.role.id === roleId)) user.rank = role.rank;
      return { role: clone(role), version: bumpRoles(current) };
    },
    async roleDelete(connectionId: ConnectionId, roleId: string, expectedVersion: string, _intentId: string) {
      await host.wait();
      const current = state(connectionId);
      const doomed = roleById(current.roles, roleId);
      editable(connectionId, current, expectedVersion, doomed);
      if (doomed.builtin) fail('forbidden', 'management_forbidden');
      if (current.defaultAccess.defaultRoleId === roleId || current.users.some((user) => user.roles.some((assignment) => assignment.role.id === roleId))) fail('conflict', 'role_in_use');
      current.roles = current.roles.filter((role) => role.id !== roleId);
      return { id: roleId, version: bumpRoles(current) };
    },
    async roleReset(connectionId: ConnectionId, roleId: string, expectedVersion: string, _intentId: string) {
      await host.wait();
      const current = state(connectionId);
      const role = roleById(current.roles, roleId);
      editable(connectionId, current, expectedVersion, role);
      const shipped = builtinRoles.find((entry) => entry.id === roleId) ?? fail('forbidden', 'management_forbidden');
      Object.assign(role, clone(shipped));
      for (const user of current.users) if (user.roles.some((assignment) => assignment.role.id === roleId)) user.rank = role.rank;
      return { role: clone(role), version: bumpRoles(current) };
    },
    async serverEnabled(connectionId: ConnectionId) {
      await host.wait();
      const target = host.server(connectionId);
      return { version: String(enabledVersions.get(connectionId) ?? 1), enabled: !fixtureDisabled.has(connectionId), canManage: gate(target.snapshot.capabilities, 'lifecycle.enable') === 'allowed' };
    },
    async setServerEnabled(connectionId: ConnectionId, enabled: boolean, expectedVersion: string, _intentId: string) {
      await host.wait(enabled ? 900 : 600);
      const target = host.server(connectionId);
      host.requireCapability(target, 'lifecycle.enable');
      const version = enabledVersions.get(connectionId) ?? 1;
      if (String(version) !== expectedVersion) fail('stale_target', 'precondition_failed');
      // A running backup keeps the server on, as the machine would.
      if (!enabled && state(connectionId).jobs.some((entry) => entry.kind === 'backup' && (entry.state === 'running' || entry.state === 'queued'))) fail('conflict', 'backup_job_active');
      enabledVersions.set(connectionId, version + 1);
      if (enabled) fixtureDisabled.delete(connectionId); else fixtureDisabled.add(connectionId);
      if (!enabled && target.snapshot.status) target.snapshot.status.state = 'stopped';
      host.publish(target);
      return { version: String(version + 1), enabled };
    },
    async userOverrides(connectionId: ConnectionId, userId: string, overrides: RoleOverride[], expectedVersion: string, _intentId: string) {
      await host.wait();
      const target = host.server(connectionId);
      host.requireOnline(target);
      host.requireCapability(target, 'roles.manage');
      const current = state(connectionId);
      const user = current.users.find((entry) => entry.id === userId) ?? fail('not_found');
      if (user.version !== expectedVersion) fail('stale_target', 'precondition_failed');
      if (!user.roles.length || user.rank >= callerRank(connectionId)) fail('forbidden', 'management_forbidden');
      if (overrides.some((override) => !['allow', 'deny'].includes(override.effect))) fail('invalid_input', 'invalid_request');
      validateGrants(connectionId, overrides);
      user.overrides = clone(overrides);
      bumpRoles(current);
      return clone(user);
    },
    async userRoles(connectionId: ConnectionId, userId: string, add: string[], remove: string[], expectedVersion: string, _intentId: string): Promise<ServerUser> {
      await host.wait();
      const target = host.server(connectionId);
      host.requireCapability(target, 'principals.manage');
      const current = state(connectionId);
      const user = current.users.find((entry) => entry.id === userId) ?? fail('not_found');
      if (user.version !== expectedVersion) fail('stale_target');
      const rank = callerRank(connectionId);
      // Remote changes only reach users and roles strictly below the caller; Owner/Administrator are local-only grants.
      if (user.rank >= rank) fail('forbidden');
      for (const id of [...add, ...remove]) {
        const role = roleById(current.roles, id);
        if (role.rank >= rank || id === 'owner' || id === 'administrator') fail('forbidden');
      }
      if (add.length > 1 || remove.length > 1) fail('invalid_input', 'invalid_request');
      const role = add[0] ? roleById(current.roles, add[0]) : null;
      if (user.roles[0]?.role.id !== role?.id) user.overrides = [];
      user.roles = role ? [{ role, expiresAtMs: null }] : [];
      user.rank = role?.rank ?? 0;
      bumpRoles(current);
      host.record(target, 'access.roles');
      return clone(user);
    },
    async devices(connectionId: ConnectionId) {
      await host.wait();
      host.requireCapability(host.server(connectionId), 'devices.revoke');
      return clone(state(connectionId).devices);
    },
    async revokeDevice(connectionId: ConnectionId, deviceId: string, _intentId: string) {
      await host.wait();
      host.requireCapability(host.server(connectionId), 'devices.revoke');
      const device = state(connectionId).devices.find((entry) => entry.id === deviceId) ?? fail('not_found');
      if (device.current) fail('invalid_input');
      device.revoked = true;
    },
    async invitations(connectionId: ConnectionId) {
      await host.wait();
      host.requireCapability(host.server(connectionId), 'invitations.create');
      const now = Date.now();
      return clone(state(connectionId).invitations.filter((entry) => entry.expiresAtMs > now));
    },
    async createInvitation(connectionId: ConnectionId, roleId: string, expiresMinutes: number, _intentId: string): Promise<IssuedInvitation> {
      await host.wait(400);
      host.requireCapability(host.server(connectionId), 'invitations.create');
      if (!Number.isInteger(expiresMinutes) || expiresMinutes < 1 || expiresMinutes > 60) fail('invalid_input');
      const current = state(connectionId);
      const role = roleById(current.roles, roleId);
      if (role.rank >= callerRank(connectionId) || roleId === 'owner' || roleId === 'administrator') fail('forbidden');
      const id = `inv-${hex(6)}`;
      const expiresAtMs = Date.now() + expiresMinutes * 60_000;
      current.invitations.unshift({ id, role, createdAtMs: Date.now(), expiresAtMs, createdBy: 'PlayerOne' });
      const code = Array.from({ length: 43 }, () => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'[Math.floor(Math.random() * 64)]).join('');
      return { id, code, pairingLink: `vesta://pair?endpoint=${encodeURIComponent('https://play.riverside.example:8443/')}&code=${code}&fp=${'a'.repeat(64)}&sid=srv_riverside`, role: roleId, expiresAtMs };
    },
    async revokeInvitation(connectionId: ConnectionId, invitationId: string, _intentId: string) {
      await host.wait();
      host.requireCapability(host.server(connectionId), 'invitations.create');
      const current = state(connectionId);
      if (!current.invitations.some((entry) => entry.id === invitationId)) fail('not_found');
      current.invitations = current.invitations.filter((entry) => entry.id !== invitationId);
    },
    async accessSources(connectionId: ConnectionId) {
      await host.wait();
      host.requireCapability(host.server(connectionId), 'access-sources.manage');
      return clone(state(connectionId).access);
    },
    async updateAccessSources(connectionId: ConnectionId, patch: Partial<Omit<AccessSources, 'version'>>, expectedVersion: string, _intentId: string) {
      await host.wait();
      host.requireCapability(host.server(connectionId), 'access-sources.manage');
      const current = state(connectionId);
      if (current.access.version !== expectedVersion) fail('stale_target');
      // Automatic sources may only hold public and pack capabilities.
      for (const key of ['anonymous', 'newUser', 'whitelist', 'password'] as const) {
        const value = patch[key];
        if (value !== undefined && !['public', 'player', 'pack-user'].includes(value)) fail('forbidden');
        if (value === 'pack-user') fail('forbidden');
      }
      const { syncWhitelist, ...settings } = patch;
      if (syncWhitelist !== undefined) {
        settings.autoWhitelistRoles = syncWhitelist ? ['*'] :
          (current.access.autoWhitelistRoles ?? []).filter((role) => role !== '*' && role !== 'owner');
      }
      current.access = { ...current.access, ...settings, version: version() };
      return clone(current.access);
    },
    async updateAutoWhitelistRoles(connectionId: ConnectionId, roles: string[], expectedVersion: string, _intentId: string) {
      await host.wait();
      host.requireCapability(host.server(connectionId), 'access-sources.manage');
      const current = state(connectionId);
      if (current.access.version !== expectedVersion) fail('stale_target');
      for (const role of roles) if (role !== '*') roleById(current.roles, role);
      current.access = { ...current.access, autoWhitelistRoles: roles.includes('*') ? ['*'] : [...new Set(roles)], version: version() };
      return clone(current.access);
    },
    async defaultAccess(connectionId: ConnectionId) {
      await host.wait();
      return defaultAccessView(connectionId);
    },
    async setDefaultAccess(connectionId: ConnectionId, settings: DefaultAccessSettings, expectedVersion: string, _intentId: string) {
      await host.wait();
      const before = defaultAccessView(connectionId);
      if (before.version !== expectedVersion) fail('stale_target', 'precondition_failed');
      if (before.visibility !== settings.visibility && !before.canManageVisibility) fail('forbidden', 'management_forbidden');
      if (settings.visibility === 'public' && settings.defaultRoleId === null) fail('invalid_input', 'invalid_request');
      const current = state(connectionId);
      if (settings.defaultRoleId !== null && !safeDefaultRole(roleById(current.roles, settings.defaultRoleId))) fail('forbidden', 'management_forbidden');
      if (before.visibility !== settings.visibility || before.defaultRoleId !== settings.defaultRoleId) {
        current.defaultAccess = { ...settings };
        bumpRoles(current);
      }
      return defaultAccessView(connectionId);
    },

    async packPublish(connectionId: ConnectionId, expectedRevision: string, _intentId: string): Promise<PackOutcome> {
      await host.wait(800);
      const target = host.server(connectionId);
      host.requireCapability(target, 'pack.publish');
      const pack = target.snapshot.pack ?? fail('unsupported');
      if ((pack.hostedRevision ?? '0') !== expectedRevision) fail('stale_target');
      pack.hostedRevision = String(Number(expectedRevision) + 1);
      pack.minimumRevision ??= pack.hostedRevision;
      pack.status = 'published';
      host.publish(target);
      return { hostedRevision: pack.hostedRevision, minimumRevision: pack.minimumRevision };
    },
    async packMinimum(connectionId: ConnectionId, expectedRevision: string, minimumRevision: string, _intentId: string): Promise<PackOutcome> {
      await host.wait();
      const target = host.server(connectionId);
      host.requireCapability(target, 'pack.force_update');
      const pack = target.snapshot.pack ?? fail('unsupported');
      if (pack.hostedRevision !== expectedRevision) fail('stale_target');
      if (Number(minimumRevision) < Number(pack.minimumRevision ?? 0) || Number(minimumRevision) > Number(pack.hostedRevision)) fail('invalid_input');
      pack.minimumRevision = minimumRevision;
      host.publish(target);
      return { hostedRevision: pack.hostedRevision!, minimumRevision };
    },
  };
}
