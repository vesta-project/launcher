// Browser preview stand in for the native Vesta Server commands. One machine on the LAN is
// ready to set up (code K7Q4-MX29-P3AB), another is already set up by someone else.
//
// Preview scenarios (localStorage, then reload):
//   vesta.fixtures.hosts  = 'none' (nothing yet) | 'one' (a machine, no servers) | 'servers' (a machine
//                           and servers) | 'two' (two machines) | 'offline' (a machine that isn't answering)
//   vesta.fixtures.import = 'none' (nothing found automatically)
//   vesta.fixtures.signin = 'no-access' (the account has no role on attic-pc) | 'approval' (attic-pc wants a link code)
//   vesta.fixtures.create = see fixtures-create.ts
//   vesta.fixtures.remove = 'busy' (the server has a job running, so removing it waits) | 'old' (a machine that can't remove from here)
//                           | 'basic' (removes, but has no removed list, deleting for good or storage yet)
//                           | 'typed' (before API v1: removing asks for the typed name, no storage cleanup)
//   vesta.fixtures.hostaccess = 'delegate' (you are not an owner of people-server; see fixtures-host-access.ts)
//   vesta.fixtures.defaultaccess = 'old' (feature absent), 'public' (already public), or 'delegate' (role only)
import { createCreateFixtures, realFixtureClock, type FixtureClock } from './fixtures-create';
import { createHostAccessFixtures } from './fixtures-host-access';
import { fixtureDisabled } from './fixtures-manage';
import type { OnAgentStart } from './native-presence';
import type { hostsNative, Folder, FolderCheck, HostDevice, HostDiscovery, HostInfo, HostServer, HostStorage, ImportJob, ImportReview, LinkResult, NewDeviceSignIn, RemovedServer, ServerRestored, StorageCleaned, StoragePlan, StoragePlanChange, StoragePlanTarget, VestaHost } from './native-hosts';

export type HostsApi = typeof hostsNative;

/** What a current machine advertises to an owner. */
const CAPABILITIES = ['folders', 'import-inspect', 'resource-plan', 'import-jobs'];

/** A folder on the pretend machine. `has` lists the server parts inside; `files` are plain files. */
interface FixtureDir { dirs?: Record<string, FixtureDir>; files?: string[]; has?: ('server_properties' | 'server_jar' | 'world')[]; locked?: boolean; hidden?: boolean; protected?: boolean }

const SERVER = (extra: Record<string, FixtureDir> = {}): FixtureDir => ({
  has: ['server_properties', 'server_jar', 'world'], files: ['server.properties', 'server.jar', 'eula.txt'],
  dirs: { world: {}, logs: {}, config: {}, mods: {}, ...extra },
});

const MACHINE: FixtureDir = {
  dirs: {
    proc: { hidden: true }, sys: { hidden: true }, dev: { hidden: true }, boot: { hidden: true },
    etc: { dirs: { systemd: {}, ssh: { locked: true } } },
    home: {
      dirs: {
        eatham: {
          dirs: {
            'h12-import-test': { dirs: { Minecraft: SERVER() } },
            servers: { dirs: { Survival: SERVER({ plugins: {} }), Creative: SERVER(), backups: { dirs: { 'old-world': { has: ['world'], dirs: { region: {}, data: {} } } } } } },
            Downloads: { files: ['fabric-installer.jar'] },
          },
        },
        games: { locked: true, dirs: { Modded: SERVER() } },
      },
    },
    opt: { dirs: {} },
    srv: { dirs: { minecraft: { dirs: { lobby: { locked: true, dirs: {} } } } } },
    var: { dirs: { lib: { dirs: { vesta: { protected: true } } }, log: {} } },
  },
};
const SAVED_ROOT = '/home/eatham/h12-import-test/Minecraft';

const pathParts = (path: string) => path.split('/').filter(Boolean);
/**
 * Walks a path: the folder, or why it stops (a locked folder on the way, a file, nothing).
 * `granted` holds locked folders a local admin has since opened up with `vesta import-root add`.
 */
function walk(path: string, granted: ReadonlySet<string> = new Set()): { dir: FixtureDir } | { stop: 'missing' | 'file' | 'protected' } | { stop: 'locked'; at: string } {
  let dir = MACHINE;
  const names = pathParts(path);
  const locked = (index: number) => dir.locked && !granted.has(`/${names.slice(0, index).join('/')}`);
  for (const [index, name] of names.entries()) {
    if (locked(index)) return { stop: 'locked', at: `/${names.slice(0, index).join('/')}` };
    const next = dir.dirs?.[name];
    if (!next || next.hidden) return { stop: index === names.length - 1 && dir.files?.includes(name) ? 'file' : 'missing' };
    if (next.protected) return { stop: 'protected' };
    dir = next;
  }
  return locked(names.length) ? { stop: 'locked', at: `/${names.join('/')}` } : { dir };
}
const looksLikeServer = (dir: FixtureDir) => !!dir.has?.some((part) => part === 'server_properties' || part === 'server_jar');
const missingParts = (dir: FixtureDir) => (['server_properties', 'server_jar', 'world'] as const).filter((part) => !dir.has?.includes(part));
const commandFor = (path: string) => `sudo vesta import-root add '${path}'`;
const tokenPath = (token: string) => token.replace(/^token:/, '') || '/';
const joinFixture = (base: string, name: string) => (base === '/' ? `/${name}` : `${base}/${name}`);

const SETUP_CODE = 'K7Q4MX29P3AB';
const reject = (code: string, reason?: string) => Promise.reject({ code, ...(reason ? { reason } : {}) });
const clean = (code: string) => code.toUpperCase().replace(/[^0-9A-Z]/g, '');

interface FixtureJob extends ImportJob { startedAt: number; folder: string; name: string; port: number | null; memory: number | null; checks: number }

export function createHostFixtures(options: { hosts?: string | null; found?: string | null; signin?: string | null; create?: string | null; remove?: string | null; hostaccess?: string | null; defaultAccess?: string | null } = {}, clock: FixtureClock = realFixtureClock): HostsApi {
  const removals = new Map<string, { serverId: string; removedAt: string; restoreUntil: string }>();
  /** Servers removed in this session, so restoring brings back what was there. */
  const parked = new Map<string, HostServer>();
  // An older machine doesn't list removal, so the launcher never offers it there.
  const capabilities = () => (options.remove === 'old' ? CAPABILITIES
    : options.remove === 'basic' ? [...CAPABILITIES, 'server-remove']
    : [...CAPABILITIES, 'server-remove', 'removed-servers', 'server-purge', 'storage', 'removed-server-retention', 'host-access', 'role-presets', 'server-enablement',
      'server-power-v1', 'server-operations-v1', 'server-settings-v1', 'server-files-v1', 'server-backups-v1', 'server-worlds-v1',
      ...(options.remove === 'typed' ? [] : ['removed-servers-v1', 'storage-cleanup-v1']),
      ...(options.defaultAccess === 'old' ? [] : ['public-access'])]);
  // `removed-servers-v1`: each removal's revision, and the storage cleanup plans handed out.
  let removalCount = 0;
  const revisions = new Map<string, string>();
  const revisionOf = (serverId: string) => {
    if (!revisions.has(serverId)) revisions.set(serverId, (++removalCount).toString(16).padStart(32, '0'));
    return revisions.get(serverId)!;
  };
  const plans = new Map<string, { hostId: string; plan: StoragePlan; result: StorageCleaned | null }>();
  /** Trash per server, and logs older than the plan's cutoff; cleaning sets them to 0. */
  const trashBytes = new Map<string, number>([['Lobby', 240 * 1024 ** 2], ['Survival', 1.2 * 1024 ** 3]]);
  const oldLogBytes = new Map<string, number>([['Lobby', 96 * 1024 ** 2], ['Survival', 310 * 1024 ** 2]]);
  const retention = new Map<string, number>();
  const restores = new Map<string, ServerRestored>();
  const GB = 1024 ** 3;
  // Waiting in the retention window: one two days from going, one whose name is taken again
  // (it comes back as "Lobby (restored)"), and one already being deleted.
  const removed = new Map<string, RemovedServer[]>();
  const seedRemoved = (hostId: string): RemovedServer[] => {
    const day = 86_400_000;
    const at = (ms: number) => new Date(clock.now() + ms).toISOString();
    return [
      { serverId: '00000000-0000-4000-8000-0000000000a1', name: 'Old Survival', removedAt: at(-5 * day), restoreUntil: at(2 * day + 3_600_000), removedBy: 'fixture-account', state: 'restorable', bytes: 3.4 * GB, minecraftVersion: '1.20.1', software: { kind: 'fabric', version: '0.15.11' } },
      { serverId: '00000000-0000-4000-8000-0000000000a2', name: 'Lobby', removedAt: at(-1 * day), restoreUntil: at(6 * day), removedBy: 'fixture-account', state: 'restorable', bytes: 820 * 1024 ** 2, minecraftVersion: '1.21.4', software: { kind: 'paper', version: '1.21.4-130' } },
      { serverId: '00000000-0000-4000-8000-0000000000a3', name: 'Skyblock test', removedAt: at(-7 * day), restoreUntil: at(-60_000), removedBy: null, state: 'purging', bytes: null, minecraftVersion: '1.21.1', software: null },
    ].filter((server) => hostId === 'host-people' || server.state !== 'purging') as RemovedServer[];
  };
  const removedOf = (hostId: string) => {
    if (!removed.has(hostId)) removed.set(hostId, seedRemoved(hostId));
    return removed.get(hostId)!;
  };
  let measuring = 0;
  const storageOf = (hostId: string): HostStorage => {
    const list = servers.get(hostId) ?? [];
    const named = list.length ? list.map((server) => server.name) : ['Lobby', 'Survival'];
    const sizes = [6.2, 2.1, 1.3, 0.6];
    const gone = removedOf(hostId);
    return {
      measuredAt: new Date(clock.now() - 14 * 60_000).toISOString(),
      measuring: measuring > clock.now(),
      volumes: [
        { volumeId: 'data', label: 'Data drive', displayPath: '/var/lib/vesta', totalBytes: 256 * GB, freeBytes: 21 * GB, holds: ['servers', 'backups', 'state'], lowAt: 10 * GB },
        { volumeId: 'cache', label: 'System drive', displayPath: '/', totalBytes: 64 * GB, freeBytes: 5 * GB, holds: ['caches'], lowAt: 8 * GB },
      ],
      servers: named.map((name, index) => {
        const bytes = (sizes[index] ?? 0.4) * GB;
        return { serverId: list[index]?.serverId ?? (name === 'Lobby' ? 'srv-lobby' : `srv-${index}`), name, volumeId: 'data', bytes,
          parts: { worlds: bytes * 0.5, backups: bytes * 0.3, content: bytes * 0.12, logs: bytes * 0.03, software: bytes * 0.03, trash: trashBytes.get(name) ?? 0, other: bytes * 0.02 } };
      }),
      removed: { count: gone.length, bytes: gone.reduce((sum, server) => sum + (server.bytes ?? 0), 0) },
      backups: { bytes: 4.8 * GB, outsideServers: 1 },
      caches: [{ kind: 'java', bytes: 1.1 * GB, removable: false }, { kind: 'software_downloads', bytes: 640 * 1024 ** 2, removable: true }],
      other: 120 * 1024 ** 2,
    };
  };
  const lan: HostDiscovery[] = [
    { hostId: 'host-people', name: 'people-server', fingerprint: 'a'.repeat(64), address: '192.168.1.67:25500', state: 'unclaimed' },
    { hostId: 'host-attic', name: 'attic-pc', fingerprint: 'b'.repeat(64), address: '192.168.1.80:25500', state: 'claimed' },
  ];
  const hosts: VestaHost[] = [];
  const servers = new Map<string, HostServer[]>();
  const devices = new Map<string, HostDevice[]>();
  const seeded = options.hosts && options.hosts !== 'none' ? (options.hosts === 'two' ? lan : lan.slice(0, 1)) : [];
  for (const found of seeded) {
    found.state = 'claimed';
    hosts.push({ id: found.hostId, name: found.name ?? found.address, fingerprint: found.fingerprint, endpoints: [found.address], deviceId: 'device-self', keyReference: 'fixture', accountId: 'fixture-account', authRevision: '1' });
    // A machine with servers also has one that is turned off.
    servers.set(found.hostId, options.hosts === 'servers' && found.hostId === 'host-people' && options.hostaccess !== undefined
      ? [{ serverId: 'srv-lobby', name: 'Lobby', gamePort: 25565, state: 'running', role: 'owner', minecraftVersion: '1.21.4', software: { kind: 'paper', version: '1.21.4-130' } },
        { serverId: 'srv-creative', name: 'Creative', gamePort: 25566, state: 'disabled', enabled: false, role: 'owner', minecraftVersion: '1.21.4', software: { kind: 'paper', version: '1.21.4-130' } }]
      : []);
    devices.set(found.hostId, [{ deviceId: 'device-self', name: 'Windows PC', accountId: 'fixture-account', revoked: false, createdAt: new Date(clock.now()).toISOString() }]);
  }
  const offline = options.hosts === 'offline';
  const signInPolicy = new Map<string, NewDeviceSignIn>();
  const startupDefaults = new Map<string, OnAgentStart>();
  const jobs = new Map<string, FixtureJob>();
  const links = new Map<string, { state: string; polls: number }>();
  let checks = 0;
  // Locked folders open up once "Check again" is pressed a second time, as if the admin ran the command.
  const granted = new Set<string>();
  const permissionAsks = new Map<string, number>();
  const creating = createCreateFixtures(options.create ?? null, { servers: (id) => servers.get(id), exists: (id) => hosts.some((entry) => entry.id === id) }, clock);

  const host = (id: string) => hosts.find((entry) => entry.id === id);
  /** Servers as the machine lists them now: a turned off one reads as disabled. */
  const listed = (hostId: string): HostServer[] => (servers.get(hostId) ?? []).map((server) => {
    const off = fixtureDisabled.has(`${hostId}:${server.serverId}`);
    return { ...server, role: options.defaultAccess === 'delegate' ? 'maintainer' : server.role, enabled: !off, state: off ? 'disabled' : server.state === 'disabled' ? 'stopped' : server.state };
  });
  const access = createHostAccessFixtures({
    servers: (hostId) => listed(hostId),
    self: (hostId) => host(hostId)?.accountId ?? 'fixture-account',
    delegate: options.hostaccess === 'delegate' || options.defaultAccess === 'delegate',
    wait: (ms = 180) => clock.wait(ms),
  });
  const hostCapabilities = (hostId: string) => options.defaultAccess === 'delegate'
    ? [...access.hostCapabilities(hostId), 'access-sources.manage'] : access.hostCapabilities(hostId);
  const need = (id: string) => (host(id) ? Promise.resolve(host(id)!) : reject('not_found'));
  const find = (address: string) => lan.find((entry) => entry.address.startsWith(address.replace(/:25500$/, '')) || entry.name === address);

  const review = (job: FixtureJob): ImportReview => {
    const found = walk(job.folder, granted);
    const notServer = 'dir' in found && !looksLikeServer(found.dir);
    const blockers = notServer ? ['not_minecraft_server'] : job.checks === 0 ? ['source_running'] : job.port === 25565 ? ['game_port_in_use'] : [];
    return {
      planId: `plan-${job.jobId}-${job.checks}`, confirmation: blockers.length ? null : `confirm-${job.jobId}`,
      expiresAt: new Date(clock.now() + 600_000).toISOString(), blockers, warnings: blockers.length ? [] : ['disable_amp_auto_restart'],
      source: { displayPath: job.folder, snapshot: 'f'.repeat(64), files: 1200, bytes: 1_843_200_000 },
      detected: { kind: 'minecraft', instanceName: job.name, minecraftVersion: '1.21.1', loader: 'fabric' },
      runtime: { requiredMajor: 21, downloadRequired: true, verified: true },
      destination: { serverId: `srv-${job.jobId}`, displayPath: '/var/lib/vesta/servers/new/game', freeBytes: 64_000_000_000 },
      resources: { gamePort: job.port ?? 25566, memoryMiB: job.memory ?? 4096 },
      processes: [], ports: [], inspection: { processes: 'complete', ports: 'complete', ...(notServer && 'dir' in found ? { missing: missingParts(found.dir) } : {}) },
    };
  };

  /** Moves a fixture job along by wall clock time, as the machine would. */
  const advance = (hostId: string, job: FixtureJob): FixtureJob => {
    const age = clock.now() - job.startedAt;
    if (job.state === 'planning' && age > 1200) {
      job.review = review(job);
      job.state = job.review.blockers.length ? 'blocked' : 'review';
    } else if (job.state === 'applying') {
      const total = job.review!.source.bytes;
      const done = Math.min(total, Math.round((age / 6000) * total));
      job.progress = { filesDone: Math.round((done / total) * 1200), filesTotal: 1200, bytesDone: done, bytesTotal: total };
      job.phase = done < total ? 'copy' : 'register';
      if (done >= total) {
        job.state = 'ready';
        servers.get(hostId)?.push({ serverId: job.serverId!, name: job.name, gamePort: job.review!.resources.gamePort, state: 'stopped', role: 'owner' });
      }
    } else if (job.state === 'starting' && age > 2500) {
      job.state = 'online';
      job.phase = 'start';
      const server = servers.get(hostId)?.find((entry) => entry.serverId === job.serverId);
      if (server) server.state = 'running';
    }
    return { ...job, review: job.review };
  };

  const jobFor = (hostId: string, id: string) => {
    const job = jobs.get(id);
    return job && host(hostId) ? Promise.resolve(advance(hostId, job)) : reject('not_found', 'import_job_not_found');
  };

  // `storage-cleanup-v1`: what the targets would free right now, server by server.
  const planChanges = (hostId: string, targets: StoragePlanTarget[]): StoragePlanChange[] => {
    const storage = storageOf(hostId);
    const pick = <T extends { serverId: string }>(list: T[], id: string) => (id === 'all' ? list : list.filter((entry) => entry.serverId === id));
    return targets.flatMap((target): StoragePlanChange[] => {
      if (target.kind === 'cache') {
        const cache = storage.caches.find((entry) => entry.kind.replace(/_(.)/g, (_, letter: string) => letter.toUpperCase()) === target.cache);
        return [{ target, bytes: cache?.removable ? cache.bytes : 0, ...(cache && !cache.removable ? { skipped: 'inUse' as const } : {}) }];
      }
      if (target.kind === 'trash') return pick(storage.servers, target.serverId).map(({ serverId, name }) => ({ target: { kind: 'trash', serverId }, name, bytes: trashBytes.get(name) ?? 0 }));
      if (target.kind === 'logs') return pick(storage.servers, target.serverId).map(({ serverId, name }) => ({ target: { ...target, serverId }, name, bytes: oldLogBytes.get(name) ?? 0 }));
      return pick(removedOf(hostId).filter((server) => server.state === 'restorable'), target.serverId).map(({ serverId, name, bytes }) => ({ target: { kind: 'removed', serverId }, name, bytes: bytes ?? 0 }));
    });
  };
  /** Stands in for the machine's SHA-256: the same changes give the same digest. */
  const digestOf = (changes: StoragePlanChange[]) => {
    const text = JSON.stringify(changes);
    let a = 0x811c9dc5, b = 0x01000193;
    for (let index = 0; index < text.length; index++) { a = Math.imul(a ^ text.charCodeAt(index), 16777619) >>> 0; b = Math.imul(b + text.charCodeAt(index), 2654435761) >>> 0; }
    return (a.toString(16) + b.toString(16)).padStart(16, '0').repeat(4);
  };

  const api: HostsApi = {
    discover: async () => { await clock.wait(700); return lan.map((entry) => ({ ...entry })); },
    probe: async (address) => { await clock.wait(400); return find(address) ?? reject('unreachable'); },
    list: async () => hosts.map((entry) => ({ ...entry, endpoints: [...entry.endpoints] })),
    // The pretend machines have no events stream, so previews keep today's polling.
    events: async (_hostId, onMessage) => { onMessage({ type: 'health', health: 'unsupported' }); return () => {}; },
    remove: async (hostId) => {
      const index = hosts.findIndex((entry) => entry.id === hostId);
      if (index < 0) return reject('not_found');
      hosts.splice(index, 1);
    },
    verifyCode: async (address, code, purpose) => {
      await clock.wait(700);
      const found = find(address);
      if (!found) return reject('unreachable');
      if (purpose === 'claim' && found.state === 'claimed') return reject('conflict', 'host_already_claimed');
      if (purpose === 'claim' ? clean(code) !== SETUP_CODE : clean(code).length !== 12) return reject('credentials_rejected', 'pairing_failed');
      return { verificationId: 'verified-' + clock.now(), hostId: found.hostId, name: found.name };
    },
    claim: async (address, code, accountUuid, deviceName) => {
      await clock.wait(900);
      const found = find(address);
      if (!found) return reject('unreachable');
      if (found.state === 'claimed') return reject('conflict', 'host_already_claimed');
      if (clean(code) !== SETUP_CODE) return reject('credentials_rejected', 'pairing_failed');
      found.state = 'claimed';
      const added: VestaHost = { id: found.hostId, name: found.name ?? address, fingerprint: found.fingerprint, endpoints: [found.address], deviceId: 'device-self', keyReference: 'fixture', accountId: accountUuid, authRevision: '1' };
      hosts.push(added);
      devices.set(added.id, [{ deviceId: 'device-self', name: deviceName, accountId: accountUuid, revoked: false, createdAt: new Date(clock.now()).toISOString() }]);
      servers.set(added.id, []);
      return { ...added };
    },
    signIn: async (hostId) => {
      const found = await need(hostId);
      return { hostId, name: found.name, fingerprint: found.fingerprint, endpoints: found.endpoints, authGeneration: '1', capabilities: capabilities(), role: access.role(hostId), revision: '1', hostCapabilities: hostCapabilities(hostId) };
    },
    signInWithAccount: async (address, hostId, accountUuid, deviceName) => {
      await clock.wait(900);
      const found = find(address);
      if (!found) return reject('unreachable');
      if (hostId && found.hostId !== hostId) return reject('fingerprint_mismatch', 'host_identity_changed');
      if (found.state !== 'claimed') return reject('credentials_rejected', 'account_proof_failed');
      if (options.signin === 'no-access') return reject('forbidden', 'account_has_no_access');
      if (options.signin === 'approval' || signInPolicy.get(found.hostId) === 'approval') return reject('forbidden', 'device_approval_required');
      const added: VestaHost = { id: found.hostId, name: found.name ?? address, fingerprint: found.fingerprint, endpoints: [found.address], deviceId: 'device-self', keyReference: 'fixture', accountId: accountUuid, authRevision: '2' };
      hosts.splice(0, hosts.length, ...hosts.filter((entry) => entry.id !== added.id), added);
      devices.set(added.id, [
        { deviceId: 'device-owner', name: 'ATTIC-PC', accountId: 'owner-account', revoked: false, createdAt: new Date(clock.now() - 86_400_000).toISOString() },
        { deviceId: 'device-self', name: deviceName, accountId: accountUuid, revoked: false, createdAt: new Date(clock.now()).toISOString() },
      ]);
      servers.set(added.id, [{ serverId: 'srv-attic', name: 'Attic Survival', gamePort: 25565, state: 'running', role: 'admin' }]);
      return { ...added };
    },
    linkStart: async (address, code) => {
      await clock.wait(700);
      if (!find(address)) return reject('unreachable');
      if (clean(code).length !== 12) return reject('credentials_rejected', 'pairing_failed');
      const linkId = `link-${clock.now()}`;
      links.set(linkId, { state: 'requested', polls: 0 });
      return { linkId, state: 'requested', requestHash: 'hash' };
    },
    linkPoll: async (linkId) => {
      const link = links.get(linkId);
      if (!link) return reject('not_found');
      link.polls += 1;
      return { linkId, state: link.polls > 3 ? 'denied' : 'requested', requestHash: 'hash' } satisfies LinkResult;
    },
    servers: async (hostId) => {
      await need(hostId);
      if (offline) { await clock.wait(600); return reject('unreachable'); }
      return { servers: listed(hostId), nextCursor: null };
    },
    info: async (hostId): Promise<HostInfo> => {
      const found = await need(hostId);
      const role = access.role(hostId);
      if (role !== 'primary_owner' && role !== 'owner') return { hostId, name: found.name, fingerprint: found.fingerprint, endpoints: found.endpoints, authGeneration: '1', capabilities: capabilities(), role, revision: '1', hostCapabilities: hostCapabilities(hostId) };
      return { hostId, name: found.name, fingerprint: found.fingerprint, endpoints: found.endpoints, authGeneration: '1', capabilities: capabilities(), role, revision: '1', hostCapabilities: hostCapabilities(hostId), newDeviceSignIn: signInPolicy.get(hostId) ?? 'account', defaultOnAgentStart: startupDefaults.get(hostId) ?? 'restore_previous',
        ...(capabilities().includes('removed-server-retention') ? { removedServerRetentionDays: retention.get(hostId) ?? 7 } : {}) };
    },
    update: async (hostId, body) => {
      const found = await need(hostId);
      await clock.wait(300);
      if (body.defaultOnAgentStart !== undefined && !['restore_previous', 'stay_stopped', 'sleep', 'start'].includes(body.defaultOnAgentStart)) return reject('invalid_input', 'invalid_request');
      if (body.name !== undefined) {
        const name = body.name.replace(/\s+/g, ' ').trim();
        if (!name || new TextEncoder().encode(name).length > 63) return reject('invalid_input', 'invalid_request');
        found.name = name;
        const listed = lan.find((entry) => entry.hostId === hostId);
        if (listed) listed.name = name;
      }
      if (body.newDeviceSignIn) signInPolicy.set(hostId, body.newDeviceSignIn);
      if (body.removedServerRetentionDays !== undefined) {
        const days = body.removedServerRetentionDays;
        if (!Number.isInteger(days) || days < 1 || days > 365) return reject('invalid_input', 'invalid_request');
        retention.set(hostId, days);
      }
      if (body.defaultOnAgentStart !== undefined) startupDefaults.set(hostId, body.defaultOnAgentStart);
      return { hostId, name: found.name, newDeviceSignIn: signInPolicy.get(hostId) ?? 'account', defaultOnAgentStart: startupDefaults.get(hostId) ?? 'restore_previous', revision: '2' };
    },
    owners: async (hostId) => {
      const found = await need(hostId);
      return { items: [{ accountId: found.accountId, role: 'primary_owner', name: 'PlayerOne' }, { accountId: 'owner-rae', role: 'owner', name: null }], next: null };
    },
    devices: async (hostId) => { await need(hostId); return { items: [...(devices.get(hostId) ?? [])], next: null }; },
    linkCode: async (hostId) => { await need(hostId); const linkId = `issued-${clock.now()}`; links.set(linkId, { state: 'waiting', polls: 0 }); return { linkId, code: 'R2D2C3P0BB8X', expiresAt: new Date(clock.now() + 600_000).toISOString() }; },
    linkStatus: async (hostId, id) => {
      await need(hostId);
      const link = links.get(id);
      if (!link) return reject('not_found');
      link.polls += 1;
      if (link.state === 'waiting' && link.polls > 2) link.state = 'requested';
      return { linkId: id, state: link.state, requestHash: link.state === 'requested' ? 'hash' : '' };
    },
    linkApprove: async (hostId, id) => {
      await need(hostId);
      const link = links.get(id);
      if (!link) return reject('not_found');
      link.state = 'approved';
      devices.get(hostId)?.push({ deviceId: `device-${id}`, name: 'Laptop', accountId: host(hostId)!.accountId, revoked: false, createdAt: new Date(clock.now()).toISOString() });
    },
    deviceRevoke: async (hostId, id) => {
      await need(hostId);
      const list = devices.get(hostId) ?? [];
      devices.set(hostId, list.filter((device) => device.deviceId !== id));
    },
    ownerChange: async () => reject('unsupported'),
    // The saved root keeps the label an older machine gave it; the launcher names it by its folder.
    folderRoots: async (hostId) => {
      await need(hostId);
      return { roots: [{ rootId: 'top', label: '/', displayPath: '/', readable: true }, { rootId: 'saved-1', label: 'Import folder 1', displayPath: SAVED_ROOT, readable: true }], revision: '1' };
    },
    folderResolve: async (hostId, rootId, relativePath) => {
      await need(hostId);
      const base = rootId === 'top' ? '/' : SAVED_ROOT;
      const displayPath = relativePath ? joinFixture(base, relativePath) : base;
      const found = walk(displayPath, granted);
      if (!('dir' in found)) return reject(found.stop === 'locked' ? 'forbidden' : 'not_found');
      return { folderToken: `token:${displayPath}`, displayPath, expiresAt: new Date(clock.now() + 600_000).toISOString() };
    },
    folderList: async (hostId, folderToken) => {
      await need(hostId);
      await clock.wait(250);
      const displayPath = tokenPath(folderToken);
      const found = walk(displayPath, granted);
      if (!('dir' in found)) return reject('not_found');
      const entries = Object.entries(found.dir.dirs ?? {}).filter(([, dir]) => !dir.hidden && !dir.protected)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, dir]): Folder => {
          const path = joinFixture(displayPath, name);
          return dir.locked && !granted.has(path)
            ? { name, kind: 'directory', folderToken: null, readable: false, looksLikeServer: false, remediationCommand: commandFor(path) }
            : { name, kind: 'directory', folderToken: `token:${path}`, readable: true, looksLikeServer: looksLikeServer(dir) };
        });
      return { displayPath, entries, nextCursor: null };
    },
    folderCheck: async (hostId, path): Promise<FolderCheck> => {
      await need(hostId);
      await clock.wait(350);
      let found = walk(path, granted);
      if ('at' in found) {
        const asks = (permissionAsks.get(found.at) ?? 0) + 1;
        permissionAsks.set(found.at, asks);
        if (asks >= 2) { granted.add(found.at); found = walk(path, granted); }
      }
      if ('dir' in found) return { path, status: 'ok', folderToken: `token:${path}`, remediationCommand: null };
      const status = found.stop === 'locked' ? 'permission_needed' : found.stop === 'file' ? 'not_directory' : found.stop === 'protected' ? 'protected' : 'not_found';
      return { path, status, folderToken: null, remediationCommand: status === 'permission_needed' ? commandFor(path) : null };
    },
    importCandidates: async (hostId) => {
      await need(hostId);
      await clock.wait(500);
      // An older machine also warns about default locations it can't read; the launcher ignores those.
      const warnings = [{ code: 'source_unreadable', displayPath: '/home', remediation: { command: commandFor('/home'), alternative: null } }];
      if (options.found === 'none') return { candidates: [], warnings };
      return {
        candidates: [
          { candidateId: 'c1', kind: 'minecraft', label: 'Survival', displayPath: '/home/eatham/servers/Survival', folderToken: 'token:/home/eatham/servers/Survival', loader: 'fabric', bytes: 1_843_200_000, confidence: 'high', evidence: [] },
          { candidateId: 'c2', kind: 'minecraft', label: 'Creative', displayPath: '/home/eatham/servers/Creative', folderToken: 'token:/home/eatham/servers/Creative', loader: 'paper', bytes: 412_000_000, confidence: 'high', evidence: [] },
          { candidateId: 'c3', kind: 'minecraft', label: 'Modded', displayPath: '/home/games/Modded', folderToken: null, remediationCommand: commandFor('/home/games/Modded'), confidence: 'medium', evidence: [] },
        ],
        warnings,
      };
    },
    importInspect: async (hostId, folderToken) => {
      await need(hostId);
      await clock.wait(300);
      const found = walk(tokenPath(folderToken), granted);
      if (!('dir' in found)) return reject('not_found');
      const missing = missingParts(found.dir);
      return looksLikeServer(found.dir) ? { blockers: [], missing, found: found.dir.has ?? [] } : { blockers: ['not_minecraft_server'], missing, found: found.dir.has ?? [] };
    },
    importResources: (hostId, gamePort, memoryMiB) => creating.resources(hostId, gamePort, memoryMiB),
    importPlan: async (hostId, body) => {
      await need(hostId);
      const jobId = `job-${clock.now()}-${checks + 1}`;
      jobs.set(jobId, { jobId, state: 'planning', phase: 'inspect', error: null, progress: { filesDone: 0, filesTotal: 0, bytesDone: 0, bytesTotal: 0 }, review: null, serverId: null, startedAt: clock.now(), folder: body.folderToken.replace(/^token:/, ''), name: body.name, port: body.gamePort, memory: body.memoryMiB, checks: checks++ });
      return { jobId, state: 'planning' };
    },
    importApply: async (hostId, body) => {
      await need(hostId);
      const job = [...jobs.values()].find((entry) => entry.review?.planId === body.planId);
      if (!job || job.review?.confirmation !== body.confirmation) return reject('conflict', 'source_changed');
      Object.assign(job, { state: 'applying', phase: 'copy', startedAt: clock.now(), serverId: job.review.destination.serverId });
      return { jobId: job.jobId, serverId: job.serverId! };
    },
    importJob: (hostId, id) => jobFor(hostId, id),
    importCancel: async (hostId, id) => {
      const job = jobs.get(id);
      if (!job || !host(hostId)) return reject('not_found', 'import_job_not_found');
      job.state = 'cancelled';
      return { state: job.state };
    },
    importResume: async (hostId, id) => {
      const job = jobs.get(id);
      if (!job || !host(hostId)) return reject('not_found', 'import_job_not_found');
      Object.assign(job, { state: 'applying', startedAt: clock.now() });
      return advance(hostId, job);
    },
    importStart: async (hostId, id) => {
      const job = jobs.get(id);
      if (!job || !host(hostId)) return reject('not_found', 'import_job_not_found');
      Object.assign(job, { state: 'starting', phase: 'start', startedAt: clock.now() });
      return advance(hostId, job);
    },
    importReadiness: (hostId, id) => jobFor(hostId, id),
    catalogueMinecraft: creating.catalogueMinecraft,
    catalogueSoftware: creating.catalogueSoftware,
    createDefaults: creating.createDefaults,
    createRestoreSources: creating.createRestoreSources,
    createPlan: creating.createPlan,
    createApply: creating.createApply,
    createJob: creating.createJob,
    createCancel: creating.createCancel,
    createResume: creating.createResume,
    createStart: creating.createStart,
    removeServer: async (hostId, serverId, confirmName, idempotencyKey) => {
      await need(hostId);
      await clock.wait(700);
      const done = removals.get(idempotencyKey);
      if (done) return done;
      if (options.remove === 'old') return reject('not_found');
      const list = servers.get(hostId) ?? [];
      // The machine server the servers fixtures open as its owner lives there, not in this list.
      const name = list.find((server) => server.serverId === serverId)?.name ?? (serverId === 'srv-lobby' ? 'Lobby' : null);
      if (!name) return reject('not_found', 'not_found');
      if (confirmName !== name) return reject('invalid_input', 'confirm_name_mismatch');
      if (options.remove === 'busy') return reject('server_busy', 'server_busy');
      servers.set(hostId, list.filter((server) => server.serverId !== serverId));
      const removedAt = new Date(clock.now());
      const gone = list.find((server) => server.serverId === serverId);
      const receipt = { serverId, removedAt: removedAt.toISOString(), restoreUntil: new Date(removedAt.getTime() + (retention.get(hostId) ?? 7) * 86_400_000).toISOString() };
      removals.set(idempotencyKey, receipt);
      if (capabilities().includes('removed-servers')) {
        removedOf(hostId).unshift({ serverId, name, removedAt: receipt.removedAt, restoreUntil: receipt.restoreUntil, removedBy: 'fixture-account', state: 'restorable',
          bytes: 1.8 * GB, minecraftVersion: gone?.minecraftVersion ?? '1.21.4', software: gone?.software ?? null });
        if (gone) parked.set(serverId, gone);
      }
      return receipt;
    },
    purgeServer: async (hostId, serverId, confirmName) => {
      await need(hostId);
      await clock.wait(700);
      const list = servers.get(hostId) ?? [];
      const name = list.find((server) => server.serverId === serverId)?.name ?? (serverId === 'srv-lobby' ? 'Lobby' : null);
      if (!name) return reject('not_found', 'not_found');
      if (confirmName !== name) return reject('invalid_input', 'confirm_name_mismatch');
      if (options.remove === 'busy') return reject('server_busy', 'server_busy');
      servers.set(hostId, list.filter((server) => server.serverId !== serverId));
      return { serverId, purgeStartedAt: new Date(clock.now()).toISOString(), bytes: 1.8 * GB };
    },
    removedServers: async (hostId) => {
      await need(hostId);
      await clock.wait(300);
      return { servers: removedOf(hostId).map((server) => ({ ...server })), nextCursor: null };
    },
    restoreServer: async (hostId, serverId, idempotencyKey) => {
      await need(hostId);
      await clock.wait(900);
      const done = restores.get(idempotencyKey);
      if (done) return done;
      const list = removedOf(hostId);
      const found = list.find((server) => server.serverId === serverId);
      if (!found) return reject('not_found', 'gone');
      if (found.state === 'purging') return reject('invalid_input', 'purging');
      const active = servers.get(hostId) ?? [];
      const taken = (name: string) => active.some((server) => server.name === name) || (name === 'Lobby' && hostId === 'host-people');
      let name = found.name;
      for (let attempt = 1; taken(name); attempt++) name = attempt === 1 ? `${found.name} (restored)` : `${found.name} (restored ${attempt})`;
      const back = parked.get(serverId);
      const gamePort = name === found.name ? (back?.gamePort ?? 25565) : 25570;
      active.push({ ...(back ?? { serverId, state: 'stopped', role: 'owner', minecraftVersion: found.minecraftVersion, software: found.software }), name, gamePort, state: 'stopped' } as HostServer);
      servers.set(hostId, active);
      removed.set(hostId, list.filter((server) => server.serverId !== serverId));
      const receipt = { serverId, name, gamePort, restoredAt: new Date(clock.now()).toISOString() };
      restores.set(idempotencyKey, receipt);
      return receipt;
    },
    purgeRemovedServer: async (hostId, serverId, confirmName) => {
      await need(hostId);
      await clock.wait(700);
      const list = removedOf(hostId);
      const found = list.find((server) => server.serverId === serverId);
      if (!found) return reject('not_found', 'gone');
      if (confirmName !== found.name) return reject('invalid_input', 'confirm_name_mismatch');
      found.state = 'purging';
      // The fixture finishes the purge a few seconds later.
      void clock.wait(4000).then(() => removed.set(hostId, removedOf(hostId).filter((server) => server.serverId !== serverId)));
      return { serverId, purgeStartedAt: new Date(clock.now()).toISOString(), bytes: found.bytes };
    },
    removeServerV1: async (hostId, serverId, idempotencyKey) => {
      await need(hostId);
      const key = `v1:${idempotencyKey}`;
      const done = removals.get(key);
      if (done) return { removalId: serverId, serverId, revision: revisionOf(serverId), removedAt: done.removedAt, purgeAfter: done.restoreUntil };
      const name = (servers.get(hostId) ?? []).find((server) => server.serverId === serverId)?.name ?? (serverId === 'srv-lobby' ? 'Lobby' : null);
      if (!name) return reject('not_found', 'server_not_found');
      // Removing again later is a new removal, with a new revision.
      revisions.delete(serverId);
      const receipt = await api.removeServer(hostId, serverId, name, key);
      return { removalId: serverId, serverId, revision: revisionOf(serverId), removedAt: receipt.removedAt, purgeAfter: receipt.restoreUntil };
    },
    removedServersV1: async (hostId, cursor) => {
      const page = await api.removedServers(hostId, cursor);
      return { ...page, servers: page.servers.map((server) => ({ ...server, revision: revisionOf(server.serverId) })) };
    },
    restoreServerV1: async (hostId, serverId, revision, idempotencyKey) => {
      await need(hostId);
      if (!restores.has(idempotencyKey) && revision && removedOf(hostId).some((server) => server.serverId === serverId) && revision !== revisionOf(serverId)) {
        return reject('stale_target', 'precondition_failed');
      }
      const receipt = await api.restoreServer(hostId, serverId, idempotencyKey);
      revisions.delete(serverId);
      return receipt;
    },
    purgeRemovedServerV1: async (hostId, serverId, revision, keepBackups, idempotencyKey) => {
      await need(hostId);
      if (!hostCapabilities(hostId).includes('host.servers.purge')) return reject('forbidden', 'forbidden');
      const found = removedOf(hostId).find((server) => server.serverId === serverId);
      if (!found) return reject('not_found', 'removal_not_found');
      if (found.state === 'purging') return reject('conflict', 'purging');
      if (revision !== revisionOf(serverId)) return reject('stale_target', 'precondition_failed');
      return api.purgeRemovedServer(hostId, serverId, found.name, keepBackups, idempotencyKey);
    },
    storagePlan: async (hostId, targets) => {
      await need(hostId);
      await clock.wait(400);
      if (!targets.length) return reject('invalid_input', 'invalid_request');
      const changes = planChanges(hostId, targets);
      const plan: StoragePlan = { planId: crypto.randomUUID(), digest: digestOf(changes), expiresAt: clock.now() + 10 * 60_000, changes,
        bytes: changes.reduce((sum, change) => sum + (change.skipped ? 0 : change.bytes), 0) };
      plans.set(plan.planId, { hostId, plan, result: null });
      return plan;
    },
    applyStoragePlan: async (hostId, planId, digest) => {
      await need(hostId);
      await clock.wait(900);
      const stored = plans.get(planId);
      if (!stored || stored.hostId !== hostId) return reject('not_found', 'plan_not_found');
      if (stored.plan.expiresAt <= clock.now()) return reject('confirmation_expired', 'plan_expired');
      if (digest !== stored.plan.digest) return reject('stale_target', 'precondition_failed');
      if (stored.result) return stored.result;
      const targets = stored.plan.changes.map((change) => change.target);
      if (digestOf(planChanges(hostId, targets)) !== stored.plan.digest) return reject('stale_target', 'plan_stale');
      for (const change of stored.plan.changes) {
        if (change.skipped || !change.bytes || !change.name) continue;
        if (change.target.kind === 'trash') trashBytes.set(change.name, 0);
        if (change.target.kind === 'logs') oldLogBytes.set(change.name, 0);
        if (change.target.kind === 'removed') {
          const serverId = change.target.serverId;
          const found = removedOf(hostId).find((server) => server.serverId === serverId);
          if (found) found.state = 'purging';
          void clock.wait(4000).then(() => removed.set(hostId, removedOf(hostId).filter((server) => server.serverId !== serverId)));
        }
      }
      const result: StorageCleaned = { planId, changes: stored.plan.changes, bytes: stored.plan.bytes };
      stored.result = result;
      return result;
    },
    storage: async (hostId) => { await need(hostId); await clock.wait(200); return storageOf(hostId); },
    capabilityCatalog: (hostId) => need(hostId).then(() => access.capabilityCatalog(hostId)),
    people: (hostId) => need(hostId).then(() => access.people(hostId)),
    setPersonCapabilities: (hostId, ...rest) => need(hostId).then(() => access.setPersonCapabilities(hostId, ...rest)),
    personMemberships: (hostId, accountId) => need(hostId).then(() => access.personMemberships(hostId, accountId)),
    setPersonMembership: (hostId, ...rest) => need(hostId).then(() => access.setPersonMembership(hostId, ...rest)),
    rolePresets: (hostId) => need(hostId).then(() => access.rolePresets(hostId)),
    createRolePreset: (hostId, ...rest) => need(hostId).then(() => access.createRolePreset(hostId, ...rest)),
    updateRolePreset: (hostId, ...rest) => need(hostId).then(() => access.updateRolePreset(hostId, ...rest)),
    deleteRolePreset: (hostId, ...rest) => need(hostId).then(() => access.deleteRolePreset(hostId, ...rest)),
    applyRolePreset: (hostId, ...rest) => need(hostId).then(() => access.applyRolePreset(hostId, ...rest)),
    measureStorage: async (hostId) => {
      await need(hostId);
      if (measuring > clock.now()) return { measuring: true };
      measuring = clock.now() + 5000;
      return { measuring: true };
    },
    updateStatus: async (hostId) => {
      await need(hostId);
      return {
        currentVersion: '0.1.0',
        configured: true,
        policy: { channel: 'stable', mode: 'stage_and_notify', autoStage: true },
        phase: { phase: 'idle' },
        available: null,
        pendingSupervisors: [],
        lastCheckedAtMs: clock.now(),
        lastError: null,
        lastOutcome: null,
      };
    },
    updateCheck: async (hostId) => {
      await need(hostId);
      return {
        currentVersion: '0.1.0',
        configured: true,
        policy: { channel: 'stable', mode: 'stage_and_notify', autoStage: true },
        phase: { phase: 'idle' },
        available: null,
        pendingSupervisors: [],
        lastCheckedAtMs: clock.now(),
        lastError: null,
        lastOutcome: null,
      };
    },
    updateApply: async (hostId) => {
      await need(hostId);
      return {
        currentVersion: '0.1.0',
        configured: true,
        policy: { channel: 'stable', mode: 'stage_and_notify', autoStage: true },
        phase: { phase: 'idle' },
        available: null,
        pendingSupervisors: [],
        lastCheckedAtMs: clock.now(),
        lastError: null,
        lastOutcome: null,
      };
    },
    updateCancel: async (hostId) => {
      await need(hostId);
      return {
        currentVersion: '0.1.0',
        configured: true,
        policy: { channel: 'stable', mode: 'stage_and_notify', autoStage: true },
        phase: { phase: 'idle' },
        available: null,
        pendingSupervisors: [],
        lastCheckedAtMs: clock.now(),
        lastError: null,
        lastOutcome: null,
      };
    },
    updatePolicy: async (hostId, body) => {
      await need(hostId);
      return {
        channel: body.channel ?? 'stable',
        mode: body.mode ?? 'stage_and_notify',
        autoStage: body.autoStage ?? true,
        window: body.window ?? null,
        supervisorRestartPolicy: body.supervisorRestartPolicy ?? null,
      };
    },
  };
  return api;
}
