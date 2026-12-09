import { settleReactive, waitForReactive } from './async-conditions.js';
import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The Host events stream through a fake machine: it hands out one listener per
// machine, counts list reads, and lets a test push stream messages.
let builtHarness;
const harness = () => (builtHarness ??= buildHarness());
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('stream deltas patch the list, invalidate only the changed reads, and resets refetch once', async () => {
  const check = await harness();
  const { fake } = check;
  fake.hosts = [{ id: 'h1', name: 'Attic', accountId: 'account-one' }];
  fake.lists.h1 = [{ serverId: 's1', name: 'One', gamePort: 25565, state: 'running', role: 'owner', lifecycle: 'online', players: { online: 1, max: 20 } }];
  const dispose = check.createRoot((dispose) => { check.useHostEvents(); return dispose; });
  try {
    await check.refreshHosts();
    await waitForReactive(check, () => fake.subscribes.length === 1, 'one stream for the machine');
    // Re-reading the machines does not open a second stream.
    await check.refreshHosts();
    await check.refreshHosts();
    await settleReactive(check);
    expect(fake.subscribes).toEqual(['h1']);
    expect(fake.closes).toBe(0);

    await check.loadHostServers('h1');
    check.flush();
    const reads = { branding: 0, properties: 0 };
    const branding = check.serverResource('branding', async () => ++reads.branding);
    const properties = check.serverResource('properties', async () => ++reads.properties);
    await check.readServerResource('h1:s1', branding);
    await check.readServerResource('h1:s1', properties);

    fake.emit('h1', { type: 'health', health: 'live' });
    check.flush();
    expect(check.untrack(() => check.hostStreamLive('h1'))).toBe(true);

    // A card delta lands in the machine's list without a read.
    const listReads = fake.serverReads.length;
    fake.emit('h1', { type: 'event', kind: 'ready', data: { resumed: false } });
    fake.emit('h1', { type: 'event', kind: 'server.state', data: { serverId: 's1', name: 'One', state: 'running', enabled: true, lifecycle: 'stopping', players: { online: 0, max: 20 }, revision: '2' } });
    check.flush();
    const server = check.untrack(() => check.hostServers('h1'))[0];
    expect(server.lifecycle).toBe('stopping');
    expect(server.players).toEqual({ online: 0, max: 20 });

    // Only the reads behind the changed resource go stale.
    fake.emit('h1', { type: 'event', kind: 'resource.changed', data: { serverId: 's1', resource: 'appearance', revision: '7' } });
    expect(await check.readServerResource('h1:s1', branding)).toBe(2);
    expect(await check.readServerResource('h1:s1', properties)).toBe(1);
    await pause(400);
    expect(fake.serverReads.length).toBe(listReads);

    // Servers coming and going, and a reset, read the list once together.
    fake.emit('h1', { type: 'event', kind: 'server.added', data: { serverId: 's2', name: 'Two' } });
    fake.emit('h1', { type: 'event', kind: 'server.removed', data: { serverId: 's3' } });
    fake.emit('h1', { type: 'event', kind: 'reset', data: { reason: 'gap' } });
    await waitForReactive(check, () => fake.serverReads.length === listReads + 1, 'one list read');
    await pause(400);
    expect(fake.serverReads.length).toBe(listReads + 1);
    expect(await check.readServerResource('h1:s1', properties)).toBe(2);

    // A reconnect that resumed needs nothing; one that could not resume refetches.
    fake.emit('h1', { type: 'event', kind: 'ready', data: { resumed: true } });
    await pause(400);
    expect(fake.serverReads.length).toBe(listReads + 1);
    fake.emit('h1', { type: 'event', kind: 'ready', data: { resumed: false } });
    await waitForReactive(check, () => fake.serverReads.length === listReads + 2, 'refetch after a fresh start');
    expect(fake.infoReads).toBe(0);
    fake.emit('h1', { type: 'event', kind: 'reset', data: { reason: 'permissions' } });
    await waitForReactive(check, () => fake.infoReads === 1 && fake.serverReads.length === listReads + 3, 'permissions reset reads info and list');

    // Another account listens afresh.
    check.setActiveAccount({ uuid: 'account-two' });
    await waitForReactive(check, () => fake.subscribes.length === 2 && fake.closes === 1, 'resubscribed for the new account');
    expect(check.untrack(() => check.hostStreamHealth('h1'))).toBeUndefined();
  } finally {
    dispose();
    check.setActiveAccount({ uuid: 'account-one' });
    check.flush();
  }
  expect(fake.closes).toBe(2);
});

test('twenty cards on one machine: one read per minute while the stream is live, today\'s pace once it drops', async () => {
  const check = await harness();
  const { fake } = check;
  const host = 'h2';
  fake.lists[host] = [];
  const ids = Array.from({ length: 20 }, (_, i) => `${host}:${i}`);
  for (const id of ids) check.putSnapshot({ connection: { id, signInMethod: 'host' }, state: { phase: 'online', access: 'paired' } });
  check.setHostStreamHealth(host, 'live');
  check.flush();
  const originalNow = Date.now;
  const originalSet = globalThis.setInterval;
  const originalClear = globalThis.clearInterval;
  let now = originalNow();
  let pulse;
  const timer = Symbol('card polling');
  Date.now = () => now;
  globalThis.setInterval = (callback, delay, ...args) => {
    if (delay !== 1000) return originalSet(callback, delay, ...args);
    pulse = callback;
    return timer;
  };
  globalThis.clearInterval = (handle) => { if (handle === timer) pulse = undefined; else originalClear(handle); };
  const hostReads = () => fake.serverReads.filter((read) => read.hostId === host).length;
  const tick = async (seconds) => { now += seconds * 1000; pulse(); await settleReactive(check); await pause(5); await settleReactive(check); };
  const dispose = check.createRoot((dispose) => { check.useServerStatusSync(() => true, () => undefined); return dispose; });
  try {
    await waitForReactive(check, () => hostReads() === 1, 'first card read');
    await tick(10);
    await tick(10);
    expect(hostReads()).toBe(1);
    await tick(40);
    expect(hostReads()).toBe(2);

    // The stream drops a second later: the next read is 10 s after the last, not 60.
    check.setHostStreamHealth(host, 'down');
    await tick(1);
    expect(hostReads()).toBe(2);
    await tick(9);
    expect(hostReads()).toBe(3);
    await tick(10);
    expect(hostReads()).toBe(4);
    expect(fake.serverReads.filter((read) => read.hostId === host).every((read) => read.background === true)).toBe(true);
  } finally {
    dispose();
    Date.now = originalNow;
    globalThis.setInterval = originalSet;
    globalThis.clearInterval = originalClear;
    check.setHostStreamHealth(host, undefined);
    for (const id of ids) await check.removeServer(id);
    check.flush();
  }
});

test('every resource the machine names maps to the launcher reads it caches', async () => {
  const check = await harness();
  for (const name of ['appearance', 'accessSources', 'roles', 'members', 'properties', 'sleep', 'motd', 'backupSettings', 'backups', 'software', 'java', 'pack', 'content', 'players', 'worlds', 'files']) {
    expect(check.cachedReadsFor(name)?.length, name).toBeGreaterThan(0);
  }
  // `automations` has no cached read yet; an unknown name refreshes the whole server.
  expect(check.cachedReadsFor('automations')).toBeUndefined();
});

async function buildHarness() {
  const path = (relative) => JSON.stringify(fileURLToPath(new URL(relative, import.meta.url)));
  const built = await Bun.build({
    entrypoints: ['vesta-host-events-check'], target: 'bun', conditions: ['browser', 'development'],
    plugins: [{ name: 'host-events-check', setup(build) {
      build.onLoad({ filter: /features[\\/]accounts[\\/]accounts\.ts$/ }, () => ({ loader: 'js', contents: `
        import { createSignal } from 'solid-js';
        const [activeAccount, setActiveAccount] = createSignal({ uuid: 'account-one' });
        export { activeAccount, setActiveAccount };
      ` }));
      build.onLoad({ filter: /features[\\/]servers[\\/]service\.ts$/ }, () => ({ loader: 'js', contents: `
        const api = { list: async () => [], onChanged: () => () => {}, subscribe: async () => () => {}, snapshot: async () => { throw { code: 'not_found' }; }, icon: async () => null, remove: async () => {} };
        export const serversApi = async () => api;
      ` }));
      build.onLoad({ filter: /features[\\/]servers[\\/]host-fixtures\.ts$/ }, () => ({ loader: 'js', contents: `
        export const fake = {
          hosts: [], lists: {}, serverReads: [], subscribes: [], closes: 0, infoReads: 0, listeners: new Map(),
          emit(host, message) { for (const listen of this.listeners.get(host) ?? []) listen(message); },
        };
        export function createHostFixtures() {
          return {
            list: async () => fake.hosts.map((host) => ({ ...host })),
            servers: async (hostId, background) => {
              fake.serverReads.push({ hostId, background });
              return { servers: (fake.lists[hostId] ?? []).map((server) => ({ ...server })), nextCursor: null, legacy: false };
            },
            info: async (hostId) => { fake.infoReads++; return { hostId, name: 'Attic', capabilities: ['host-events-v1'], role: 'owner', revision: '1' }; },
            events: async (hostId, onMessage) => {
              fake.subscribes.push(hostId);
              const listeners = fake.listeners.get(hostId) ?? new Set();
              listeners.add(onMessage);
              fake.listeners.set(hostId, listeners);
              return () => { fake.closes++; listeners.delete(onMessage); };
            },
          };
        }
      ` }));
      build.onResolve({ filter: /^vesta-host-events-check$/ }, () => ({ path: 'check', namespace: 'host-events-check' }));
      build.onLoad({ filter: /.*/, namespace: 'host-events-check' }, () => ({ loader: 'js', resolveDir: fileURLToPath(new URL('..', import.meta.url)), contents: `
        export { createRoot, flush, untrack } from 'solid-js';
        export { useHostEvents, cachedReadsFor } from ${path('../src/features/servers/host-events.ts')};
        export { hostStreamLive, hostStreamHealth, setHostStreamHealth } from ${path('../src/features/servers/host-stream-health.ts')};
        export { refreshHosts, hostServers, loadHostServers } from ${path('../src/features/servers/hosts-store.ts')};
        export { serverResource, readServerResource } from ${path('../src/features/servers/resources.ts')};
        export { putSnapshot, removeServer, useServerStatusSync } from ${path('../src/features/servers/store.ts')};
        export { setActiveAccount } from ${path('../src/features/accounts/accounts.ts')};
        export { fake } from ${path('../src/features/servers/host-fixtures.ts')};
      ` }));
    } }],
  });
  if (!built.success) throw new AggregateError(built.logs);
  const dir = await mkdtemp(join(tmpdir(), 'vesta-host-events-'));
  try {
    const file = join(dir, 'check.mjs');
    await Bun.write(file, built.outputs[0]);
    return await import(pathToFileURL(file).href);
  } finally { await rm(dir, { recursive: true, force: true }); }
}
