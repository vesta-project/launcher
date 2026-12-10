import { expect, test } from 'bun:test';
import {
  biggestParts, formatStorage, hostHas, lifecycleProblem, purgeIn, retentionChoices, retentionDays, sortRemoved, volumeUse,
} from '../src/features/servers/host-removed';
import { createHostFixtures } from '../src/features/servers/host-fixtures';

const clock = { now: () => Date.parse('2026-11-21T00:00:00Z'), wait: async () => {} };

test('capabilities gate each part and older machines keep the 7 day default', () => {
  const info = { capabilities: ['removed-servers-v1'], removedServerRetentionDays: 30 };
  expect(hostHas(info, 'removed-servers-v1')).toBe(true);
  expect(hostHas(info, 'storage')).toBe(false);
  expect(hostHas(undefined, 'storage')).toBe(false);
  expect(retentionDays(info)).toBe(30);
  expect(retentionDays({ capabilities: [] })).toBe(7);
  expect(retentionChoices(7)).toEqual([1, 3, 7, 14, 30, 90, 365]);
  expect(retentionChoices(45)).toContain(45);
});

test('time left before the machine deletes a removed server', () => {
  const now = clock.now();
  expect(purgeIn(new Date(now + 2 * 86_400_000 + 3_600_000).toISOString(), now)).toEqual({ message: 'servers.age.days', count: 2 });
  expect(purgeIn(new Date(now + 5 * 3_600_000).toISOString(), now)).toEqual({ message: 'servers.age.hours', count: 5 });
  expect(purgeIn(new Date(now + 90_000).toISOString(), now)).toEqual({ message: 'servers.age.minutes', count: 2 });
  expect(purgeIn(new Date(now - 1).toISOString(), now)).toBeNull();
  expect(purgeIn('nonsense', now)).toBeNull();
});

test('restorable servers come first, soonest deadline first', () => {
  const at = (days) => new Date(clock.now() + days * 86_400_000).toISOString();
  const list = [
    { serverId: 'a', state: 'purging', restoreUntil: at(-1) },
    { serverId: 'b', state: 'restorable', restoreUntil: at(6) },
    { serverId: 'c', state: 'restorable', restoreUntil: at(2) },
  ];
  expect(sortRemoved(list).map((server) => server.serverId)).toEqual(['c', 'b', 'a']);
});

test('sizes and disk use read like a disk', () => {
  expect(formatStorage(512)).toBe('512 B');
  expect(formatStorage(820 * 1024 ** 2)).toBe('820 MB');
  expect(formatStorage(3.4 * 1024 ** 3)).toBe('3.4 GB');
  expect(formatStorage(null)).toBe('');
  const volume = { totalBytes: 100, freeBytes: 5, lowAt: 8 };
  expect(volumeUse(volume)).toEqual({ used: 95, fraction: 0.95, low: true });
  expect(biggestParts({ worlds: 5, backups: 9, content: 1, logs: 0, software: 0, trash: 0, other: 50 }))
    .toEqual([{ part: 'backups', bytes: 9 }, { part: 'worlds', bytes: 5 }]);
});

test('machine refusals map to one line each', () => {
  expect(lifecycleProblem({ code: 'not_found', reason: 'gone' })).toBe('gone');
  expect(lifecycleProblem({ code: 'rate_limited' })).toBe('rate');
  expect(lifecycleProblem(new Error('boom'))).toBe('other');
});

test('fixture machine: remove keeps the server restorable, restore renames on a clash', async () => {
  const api = createHostFixtures({ hosts: 'servers' }, clock);
  const removed = await api.removedServersV1('host-people');
  expect(removed.servers.map((server) => server.name)).toEqual(['Old Survival', 'Lobby', 'Skyblock test']);
  const back = await api.restoreServerV1('host-people', removed.servers[1].serverId, null, 'key-1');
  expect(back).toMatchObject({ name: 'Lobby (restored)', gamePort: 25570 });
  // The same key answers with the same receipt.
  expect(await api.restoreServerV1('host-people', removed.servers[1].serverId, null, 'key-1')).toEqual(back);
  await expect(api.restoreServerV1('host-people', removed.servers[2].serverId, null, 'key-2')).rejects.toMatchObject({ reason: 'purging' });
  const info = await api.info('host-people');
  expect(info.removedServerRetentionDays).toBe(7);
  await api.update('host-people', { removedServerRetentionDays: 30 });
  expect((await api.info('host-people')).removedServerRetentionDays).toBe(30);
  await expect(api.update('host-people', { removedServerRetentionDays: 0 })).rejects.toMatchObject({ reason: 'invalid_request' });
  const storage = await api.storage('host-people');
  expect(storage.volumes.some((volume) => volumeUse(volume).low)).toBe(true);
});

test('biggest folders fold pass-through ancestors into their top folder', async () => {
  const { folderTree } = await import('../src/features/servers/host-removed');
  const GB = 1024 ** 3;
  // From a real Paper server: the list repeats every ancestor.
  const tree = folderTree([
    { path: 'world', bytes: 9.0 * GB },
    { path: 'world/dimensions', bytes: 9.0 * GB },
    { path: 'world/dimensions/minecraft', bytes: 9.0 * GB },
    { path: 'world/dimensions/minecraft/overworld', bytes: 6.5 * GB },
    { path: 'world/dimensions/minecraft/overworld/region', bytes: 6.2 * GB },
    { path: '.trash', bytes: 2.3 * GB },
    { path: 'world/dimensions/minecraft/the_end', bytes: 2.0 * GB },
    { path: 'world/dimensions/minecraft/the_end/region', bytes: 2.0 * GB },
    { path: '.trash/world', bytes: 1.7 * GB },
    { path: '.trash/world/dimensions', bytes: 1.7 * GB },
  ]);
  expect(tree.map((top) => [top.name, top.children.map((child) => `${child.parent}${child.name}`)])).toEqual([
    ['world', ['dimensions/minecraft/overworld', 'dimensions/minecraft/the_end']],
    ['.trash', ['world']],
  ]);
  expect(tree[0]).toMatchObject({ path: 'world', parent: '', bytes: 9.0 * GB });
  expect(tree[0].children[0]).toMatchObject({ path: 'world/dimensions/minecraft/overworld', parent: 'dimensions/minecraft/', name: 'overworld' });
  expect(folderTree([{ path: 'logs\\', bytes: 10 }, { path: 'mods', bytes: 20 }]).map((top) => top.name)).toEqual(['mods', 'logs']);
});

test('API v1: Delete has its own Host ability, and a stale row or plan reads as changed', async () => {
  const { canPurgeRemoved, planOutOfDate, planRows, undoProblemLine } = await import('../src/features/servers/host-removed');
  const v1 = (hostCapabilities) => ({ capabilities: ['removed-servers-v1'], hostCapabilities });
  expect(canPurgeRemoved(v1(['host.servers.remove', 'host.servers.purge']))).toBe(true);
  // Removing alone no longer brings Delete with it.
  expect(canPurgeRemoved(v1(['host.servers.remove']))).toBe(false);
  // The old capability alone never offers Delete.
  expect(canPurgeRemoved({ capabilities: ['server-purge'], hostCapabilities: ['host.servers.purge'] })).toBe(false);
  expect(lifecycleProblem({ code: 'stale_target', reason: 'precondition_failed' })).toBe('changed');
  expect(lifecycleProblem({ code: 'internal', reason: 'removal_gone' })).toBe('gone');
  // Undo after the machine already deleted it says so, not the generic failure.
  expect(undoProblemLine({ code: 'internal', reason: 'removal_gone' })).toBe('vesta-server.removed.error-gone');
  expect(undoProblemLine({ code: 'internal' })).toBe('vesta-server.removed.error-other');
  expect(planOutOfDate({ code: 'stale_target', reason: 'plan_stale' })).toBe(true);
  expect(planOutOfDate({ code: 'confirmation_expired', reason: 'plan_expired' })).toBe(true);
  expect(planOutOfDate({ code: 'forbidden' })).toBe(false);
  const plan = { changes: [{ target: { kind: 'trash' }, bytes: 5 }, { target: { kind: 'logs' }, bytes: 0 }, { target: { kind: 'cache' }, bytes: 9, skipped: 'inUse' }, { target: { kind: 'removed' }, bytes: 7 }] };
  expect(planRows(plan).map((change) => change.bytes)).toEqual([7, 5]);
});

test('fixture machine, API v1: remove at once, Undo by revision, Delete needs the revision and the ability', async () => {
  const api = createHostFixtures({ hosts: 'servers' }, clock);
  expect((await api.info('host-people')).capabilities).toEqual(expect.arrayContaining(['removed-servers-v1', 'storage-cleanup-v1']));
  const removal = await api.removeServerV1('host-people', 'srv-lobby', 'k-1');
  expect(removal).toMatchObject({ removalId: 'srv-lobby', serverId: 'srv-lobby' });
  expect(removal.revision).toMatch(/^[0-9a-f]{32}$/);
  // The same key is the same removal.
  expect(await api.removeServerV1('host-people', 'srv-lobby', 'k-1')).toEqual(removal);
  const listed = (await api.removedServersV1('host-people')).servers;
  expect(listed.find((server) => server.serverId === 'srv-lobby')?.revision).toBe(removal.revision);
  await expect(api.restoreServerV1('host-people', 'srv-lobby', 'f'.repeat(32), 'k-2')).rejects.toMatchObject({ reason: 'precondition_failed' });
  expect(await api.restoreServerV1('host-people', 'srv-lobby', removal.revision, 'k-3')).toMatchObject({ serverId: 'srv-lobby' });

  const old = listed.find((server) => server.name === 'Old Survival');
  await expect(api.purgeRemovedServerV1('host-people', old.serverId, '0'.repeat(32), true, 'k-4')).rejects.toMatchObject({ reason: 'precondition_failed' });
  expect(await api.purgeRemovedServerV1('host-people', old.serverId, old.revision, true, 'k-5')).toMatchObject({ serverId: old.serverId });

  const delegate = createHostFixtures({ hosts: 'servers', hostaccess: 'delegate' }, clock);
  const theirs = (await delegate.removedServersV1('host-people')).servers[0];
  await expect(delegate.purgeRemovedServerV1('host-people', theirs.serverId, theirs.revision, true, 'k-6')).rejects.toMatchObject({ reason: 'forbidden' });
  // A machine before API v1 offers no removal at all.
  expect((await createHostFixtures({ hosts: 'servers', remove: 'old' }, clock).info('host-people')).capabilities).not.toContain('removed-servers-v1');
});

test('fixture machine, API v1: cleanup applies exactly the reviewed plan', async () => {
  const { cleanupTargets, planRows } = await import('../src/features/servers/host-removed');
  let now = clock.now();
  const moving = { now: () => now, wait: async () => {} };
  const api = createHostFixtures({ hosts: 'servers' }, moving);
  const plan = await api.storagePlan('host-people', cleanupTargets(), 'p-1');
  expect(plan.expiresAt).toBe(now + 10 * 60_000);
  expect(planRows(plan).map((change) => change.target.kind)).toEqual(expect.arrayContaining(['trash', 'logs', 'removed']));
  await expect(api.applyStoragePlan('host-people', plan.planId, 'f'.repeat(64), 'a-1')).rejects.toMatchObject({ reason: 'precondition_failed' });
  // Something in the plan changed: a removed server came back.
  const back = plan.changes.find((change) => change.target.kind === 'removed');
  await api.restoreServerV1('host-people', back.target.serverId, null, 'r-1');
  await expect(api.applyStoragePlan('host-people', plan.planId, plan.digest, 'a-2')).rejects.toMatchObject({ code: 'stale_target', reason: 'plan_stale' });
  const fresh = await api.storagePlan('host-people', cleanupTargets(), 'p-2');
  expect(fresh.changes.some((change) => change.target.kind === 'removed' && change.target.serverId === back.target.serverId)).toBe(false);
  const done = await api.applyStoragePlan('host-people', fresh.planId, fresh.digest, 'a-3');
  expect(done).toMatchObject({ planId: fresh.planId, bytes: fresh.bytes });
  // Applying again answers the same, and cleans nothing more.
  expect(await api.applyStoragePlan('host-people', fresh.planId, fresh.digest, 'a-4')).toEqual(done);
  expect(planRows(await api.storagePlan('host-people', cleanupTargets(), 'p-3'))).toEqual([]);
  const late = await api.storagePlan('host-people', cleanupTargets(), 'p-4');
  now += 10 * 60_000 + 1;
  await expect(api.applyStoragePlan('host-people', late.planId, late.digest, 'a-5')).rejects.toMatchObject({ reason: 'plan_expired' });
});

test('a top folder whose parent is not listed keeps its path', async () => {
  const { folderTree } = await import('../src/features/servers/host-removed');
  expect(folderTree([{ path: 'world/region', bytes: 5 }, { path: 'world_nether/DIM-1/region', bytes: 3 }]).map((top) => [top.parent, top.name]))
    .toEqual([['world/', 'region'], ['world_nether/DIM-1/', 'region']]);
});
