import { describe, expect, test } from 'bun:test';
import { createFixtureServers } from '../src/features/servers/fixtures';
import {
  bindProblem, gameStopped, hasOwnKey, hostOf, jobActive, jobPollDelay, launchSummary, mayOwn, portProblem, softwareChangeAllowed,
  publicKeyProblem, reasonMessage, sftpLoopbackOnly, softwareRestoreKind, warningCopy,
} from '../src/features/servers/hosting-model';
import { visibleSections, visibleMainTabs } from '../src/features/servers/shell-model';

const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl rae@laptop';

test('completed source-build warnings have specific copy without keeping the job active', () => {
  expect(warningCopy('source_build_reference_mismatch')).toBe('server-hosting.warning-source-reference');
  expect(jobActive({ state: 'succeeded', warnings: ['source_build_reference_mismatch'] })).toBe(false);
});
test('software restore requires retained file evidence; interrupted baselines only recover configuration', () => {
  const known = { software: 'paper', version: '26.3', build: 222, installationId: 'managed' };
  expect(softwareRestoreKind({ previous: known, previousRestorable: true, recoveryRequired: false })).toBe('software');
  expect(softwareRestoreKind({ previous: known, previousRestorable: false, recoveryRequired: false })).toBeNull();
  expect(softwareRestoreKind({ previous: { ...known, software: null }, previousRestorable: false, recoveryRequired: false })).toBeNull();
  expect(softwareRestoreKind({ previous: known, previousRestorable: false, recoveryRequired: true })).toBe('launch');
  expect(softwareRestoreKind({ previous: null, previousRestorable: true, recoveryRequired: true })).toBeNull();
});

async function stoppedOwner() {
  const servers = createFixtureServers({ latencyMs: 0 });
  const [survival] = (await servers.list()).filter((entry) => entry.connection.id === 'fixture-survival');
  await servers.lifecycle('fixture-survival', 'stop', survival.status.generation, 'stop-1');
  await settle(3_600);
  return servers;
}

describe('[world] one world, no creation', () => {
  test('world details expose dimensions and datapacks without a world creation command', async () => {
    const servers = createFixtureServers({ latencyMs: 0 }); const world = await servers.world('fixture-survival');
    expect(typeof servers.newWorld).toBe('function'); expect(world.sizeComplete).toBe(true);
    expect(world.dimensions.find(d => d.id === 'nether').layout).toBe('split');
    expect(world.datapacks.some(p => p.kind === 'folder')).toBe(true); expect(world.datapacks.some(p => p.enabled === null)).toBe(true);
  });
});

describe('[software] review, apply and follow', () => {
  test('labels, job states and the bounded follow cadence', () => {
    expect(launchSummary({ software: 'paper', version: '1.21.4', build: 130, installationId: 'x' })).toBe('Paper 1.21.4 with build 130');
    expect(launchSummary({ software: null, version: null, build: null, installationId: 'original' })).toBeNull();
    expect(jobActive({ state: 'staging' })).toBe(true);
    expect(jobActive({ state: 'recovery_required' })).toBe(false);
    expect(jobPollDelay(0)).toBe(2_000);
    expect(jobPollDelay(50)).toBe(10_000);
    expect(warningCopy('something_new')).toBe('server-hosting.warning-other');
    expect(reasonMessage('server_install.storage_low')).toBe('server-hosting.reason-storage-low');
    expect(reasonMessage('server_install.storage_unknown')).toBe('server-hosting.reason-storage-unknown');
    expect(reasonMessage('world_metadata_invalid')).toBe('server-hosting.reason-world-metadata');
    expect(reasonMessage('unheard_of')).toBeNull();
  });
  test('Software and Java are owner-reserved once the role is known', () => {
    const caps = { source: 'role', granted: ['config.view', 'content.install'], refused: [] };
    const ids = (role) => visibleSections({ capabilities: caps, connection: { role } }).map((section) => section.id);
    const tabs = (role) => visibleMainTabs({ snapshot: { capabilities: caps, connection: { role } }, backupsConfigured: false }).map((tab) => tab.id);
    expect(tabs('owner')).toContain('software');
    expect(tabs('maintainer')).not.toContain('software');
    expect(tabs(null)).toContain('software');
    expect(ids('owner')).toContain('java');
    expect(ids('maintainer')).not.toContain('java');
    expect(ids(null)).toContain('java');
    expect(mayOwn('Owner')).toBe(true);
  });
  test('apply needs a stopped server and an acknowledged, unexpired plan; the job advances to success', async () => {
    const running = createFixtureServers({ latencyMs: 0 });
    const early = await running.softwarePlan('fixture-survival', { software: 'fabric', version: '1.21.1' });
    await expect(running.softwareApply('fixture-survival', early.planId, true, false, 'a0')).rejects.toMatchObject({ reason: 'software_state_unavailable' });

    const servers = await stoppedOwner();
    const plan = await servers.softwarePlan('fixture-survival', { software: 'fabric', version: '1.21.1' });
    expect(plan.java.major).toBe(21);
    expect(plan).not.toHaveProperty('confirmationToken');
    await expect(servers.softwareApply('fixture-survival', plan.planId, false, false, 'a1')).rejects.toMatchObject({ code: 'invalid_input' });
    const job = await servers.softwareApply('fixture-survival', plan.planId, true, false, 'a2');
    expect(job.state).toBe('queued');
    await expect(servers.softwareApply('fixture-survival', plan.planId, true, false, 'a3')).rejects.toMatchObject({ code: 'confirmation_expired' });
    await settle(5_000);
    const [latest] = await servers.softwareJobs('fixture-survival');
    expect(latest).toMatchObject({ id: job.id, state: 'succeeded' });
    const state = await servers.software('fixture-survival');
    expect(state.current).toMatchObject({ software: 'fabric', version: '1.21.1' });
    expect(state.previous).toMatchObject({ software: 'paper' });
  }, 15_000);
  test('unsupported providers remain described by the API but cannot be planned', async () => {
    const servers = createFixtureServers({ latencyMs: 0 });
    const state = await servers.software('fixture-survival');
    expect(state.catalog.find((entry) => entry.software === 'forge')).toMatchObject({ automaticBackend: false, unavailableReason: 'provider_not_implemented' });
    await expect(servers.softwareVersions('fixture-survival', 'forge')).rejects.toMatchObject({ code: 'unsupported' });
    await expect(servers.software('fixture-away')).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('[sftp] off by default, public keys only, opened natively', () => {
  test('private keys and malformed keys never pass', () => {
    expect(publicKeyProblem(KEY)).toBeNull();
    expect(publicKeyProblem('-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\n-----END OPENSSH PRIVATE KEY-----')).toBe('private');
    expect(publicKeyProblem('PuTTY-User-Key-File-3: ssh-ed25519')).toBe('private');
    expect(publicKeyProblem('ssh-ed25519 short')).toBe('format');
    expect(publicKeyProblem(KEY.replace('ssh-ed25519', 'ssh-rsa'))).toBe('format');
    expect(publicKeyProblem('')).toBe('empty');
  });
  test('addresses and ports', () => {
    expect(hostOf('play.riverside.example:8443')).toBe('play.riverside.example');
    expect(hostOf('[2001:db8::42]:8443')).toBe('[2001:db8::42]');
    expect(hostOf('https://10.0.0.5:8443/x')).toBe('10.0.0.5');
    expect(portProblem('2222')).toBeNull();
    expect(portProblem('70000')).toBe('server-hosting.port-invalid');
    expect(bindProblem('0.0.0.0')).toBeNull();
    expect(bindProblem('::')).toBeNull();
    expect(bindProblem('example.com')).toBe('server-hosting.bind-invalid');
    expect(sftpLoopbackOnly({ config: { bindAddress: '127.0.0.1' } })).toBe(true);
    expect(sftpLoopbackOnly({ config: { bindAddress: '::1' } })).toBe(true);
    expect(sftpLoopbackOnly({ config: { bindAddress: '2001:db8::1' } })).toBe(false);
  });
  test('opening waits for the owner to enable it, then uses the trusted endpoint host', async () => {
    const servers = createFixtureServers({ latencyMs: 0 });
    const off = await servers.sftp('fixture-survival');
    expect(off).toMatchObject({ running: false, hostKeyFingerprint: null, config: { enabled: false } });
    await expect(servers.sftpOpen('fixture-survival')).rejects.toMatchObject({ reason: 'sftp_disabled' });
    const on = await servers.sftpUpdate('fixture-survival', { enabled: true, port: 2222, bindAddress: '0.0.0.0' }, 's1');
    expect(on.running).toBe(true);
    expect(on.hostKeyFingerprint).toMatch(/^SHA256:/);
    const target = await servers.sftpOpen('fixture-survival');
    expect(target).toMatchObject({ host: 'play.riverside.example', port: 2222, username: on.username });
    expect(await servers.sftpOpen('fixture-survival', './world\\my folder//')).toEqual(target);
    for (const path of ['..', 'world/../logs', 'world\\..\\logs', '/world', '\\world', 'C:\\world', 'C:world', 'a\0b', 'a\nb', 'a\u0085b']) {
      await expect(servers.sftpOpen('fixture-survival', path)).rejects.toMatchObject({ code: 'invalid_input' });
    }
  });
  test('keys: add, duplicate refused, revoke keeps the record', async () => {
    const servers = createFixtureServers({ latencyMs: 0 });
    const { username } = await servers.sftp('fixture-survival');
    expect(hasOwnKey(await servers.sftpKeys('fixture-survival'), username, Date.now())).toBe(false);
    const key = await servers.sftpKeyAdd('fixture-survival', username, '', KEY, null, 'k1');
    expect(key.label).toBe('rae@laptop');
    await expect(servers.sftpKeyAdd('fixture-survival', username, 'again', KEY, null, 'k2')).rejects.toMatchObject({ reason: 'sftp_key_duplicate' });
    expect(hasOwnKey(await servers.sftpKeys('fixture-survival'), username, Date.now())).toBe(true);
    await servers.sftpKeyRevoke('fixture-survival', key.id, 'k3');
    const keys = await servers.sftpKeys('fixture-survival');
    expect(keys[0].revokedAtMs).not.toBeNull();
    expect(hasOwnKey(keys, username, Date.now())).toBe(false);
    await expect(servers.sftpKeys('fixture-away')).rejects.toMatchObject({ code: 'forbidden' });
  });
  test('stopped-state helper needs a reachable agent', () => {
    expect(gameStopped({ state: { phase: 'online' }, status: { state: 'stopped' } })).toBe(true);
    expect(gameStopped({ state: { phase: 'backoff' }, status: { state: 'stopped' } })).toBe(false);
    const asleep = { state: { phase: 'online' }, status: { state: 'stopped', lifecycle: 'sleeping' } };
    expect(gameStopped(asleep)).toBe(true);
    expect(softwareChangeAllowed(asleep)).toBe(false);
    expect(gameStopped({ ...asleep, status: { state: 'stopped', lifecycle: 'waking' } })).toBe(false);
    expect(softwareChangeAllowed({ ...asleep, status: { state: 'stopped', lifecycle: 'offline' } })).toBe(true);
  });
});

describe('[software] explicit releases', () => {
  test('CraftBukkit and Spigot keep their identities and explain source compilation', async () => {
    const servers = createFixtureServers({ latencyMs: 0 });
    for (const software of ['bukkit', 'spigot']) {
      const releases = await servers.softwareReleases('fixture-survival', software, '1.21.8');
      expect(releases.releases).toEqual([{ id: '4534', build: 4534, loaderVersion: null }]);
      const plan = await servers.softwarePlan('fixture-survival', { software, version: '1.21.8', build: 4534 });
      expect(plan.software).toBe(software);
      expect(plan.build).toBe(4534);
      expect(plan.warnings).toContain('source_build');
    }
    expect(warningCopy('source_build')).toBe('server-hosting.warning-source-build');
    expect(reasonMessage('server_install.build_tools_missing')).toBe('server-hosting.reason-build-tools');
  });
  test('build and loader choices reach the reviewed plan unchanged', async () => {
    const servers = createFixtureServers({ latencyMs: 0 });
    const paper = await servers.softwareReleases('fixture-survival','paper','1.21.4');
    expect(paper.releases.map(v => v.build)).toEqual([150,149,148,130]);
    const plan = await servers.softwarePlan('fixture-survival',{software:'paper',version:'1.21.4',build:149});
    expect(plan.build).toBe(149);
    const fabric = await servers.softwareReleases('fixture-survival','fabric','1.21.1');
    expect(fabric.releases[1].loaderVersion).toBe('0.16.8');
    const loaderPlan = await servers.softwarePlan('fixture-survival',{software:'fabric',version:'1.21.1',loaderVersion:'0.16.8'});
    expect(loaderPlan.loaderVersion).toBe('0.16.8');
  });
});

test('fresh-world selection is stopped, owner-only, revision-bound and idempotent', async () => {
 const running=createFixtureServers({latencyMs:0});
 const initial=await running.world('fixture-survival');
 await expect(running.newWorld('fixture-survival',initial.revision,initial.name,'running-reset')).rejects.toMatchObject({code:'conflict'});
 await expect(running.newWorld('fixture-creative',initial.revision,initial.name,'viewer-reset')).rejects.toMatchObject({code:'forbidden'});
 const api=await stoppedOwner();
 const world=await api.world('fixture-survival');
 await expect(api.newWorld('fixture-survival','stale',world.name,'world-stale')).rejects.toMatchObject({code:'conflict'});
 const changed=await api.newWorld('fixture-survival',world.revision,world.name,'world-new');
 expect(changed.exists).toBe(false);
 expect(changed.name).not.toBe(world.name);
 expect(await api.newWorld('fixture-survival',world.revision,world.name,'world-new')).toEqual(changed);
 // Undo: the kept world becomes active again, bound to the fresh world's revision.
 await expect(api.worldSelect('fixture-survival',world.name,world.revision,'world-back-stale')).rejects.toMatchObject({code:'conflict'});
 const back=await api.worldSelect('fixture-survival',world.name,changed.revision,'world-back');
 expect(back.name).toBe(world.name);
 expect((await api.world('fixture-survival')).name).toBe(world.name);
});
