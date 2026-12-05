import { describe, expect, test } from 'bun:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { movable, runTransfer, transferBlocker, transferVersion } from '../src/features/instances/resource-transfer';

const resource = (id, extra = {}) => ({ id, kind: 'mod', filename: `${id}.jar`, name: id, author: '', version: '1', enabled: true, sizeKb: 1,
  source: 'Modrinth', icon: '', project: { source: 'modrinth', id: `p-${id}` }, ...extra });
const version = (id, game, loaders = ['fabric'], release_type = 'release') =>
  ({ id, project_id: 'p', version_number: id, game_versions: game, loaders, download_url: '', file_name: '', release_type, published_at: id });
const instance = { kind: 'instance', id: '9', name: 'Other', minecraftVersion: '1.21.1', modloader: 'fabric' };
const server = { kind: 'server', id: 'conn', name: 'SMP', target: { minecraftVersion: '1.21.1', software: 'fabric' } };

describe('resource transfer', () => {
  test('local files and types a server does not take are blocked up front', () => {
    expect(transferBlocker(resource('a', { project: undefined }), instance)).toBe('local');
    expect(transferBlocker(resource('a', { kind: 'shader' }), server)).toBe('unsupported');
    expect(transferBlocker(resource('a', { project: { source: 'smithed', id: 'x' } }), server)).toBe('unsupported');
    expect(transferBlocker(resource('a'), server)).toBeUndefined();
    expect(transferBlocker(resource('a', { kind: 'datapack' }), instance)).toBe('unsupported');
    expect(transferBlocker(resource('a', { kind: 'datapack' }), server)).toBeUndefined();
  });
  test("keeps the source's version when it fits, otherwise the best fitting one", () => {
    const versions = [{ ...version('new', ['1.21.1']), published_at: '2026-02' }, { ...version('old', ['1.21.1']), published_at: '2026-01' }, version('other', ['1.20.1'])];
    expect(transferVersion(versions, resource('a'), instance, 'old')?.id).toBe('old');
    expect(transferVersion(versions, resource('a'), instance, 'other')?.id).toBe('new');
    expect(transferVersion([version('x', ['1.20.1'])], resource('a'), instance)).toBeUndefined();
  });
  test('move removes only resources you added; pack resources are copied', async () => {
    const removed = [];
    const installs = [];
    const ports = {
      versions: async () => [version('v', ['1.21.1'])],
      project: async (source, id) => ({ source, id, name: id }),
      installInstance: async (target, project) => { installs.push(project.id); },
      installServer: async () => {},
      remove: (items) => { removed.push(...items.map((item) => item.id)); },
    };
    const own = resource('own');
    const bundled = resource('bundled', { bundled: true });
    const local = resource('local', { project: undefined });
    const result = await runTransfer([{ resource: own }, { resource: bundled }, { resource: local }], instance, 'move', ports);
    expect(installs).toEqual(['p-own', 'p-bundled']);
    expect(result.moved.map((item) => item.id)).toEqual(['own']);
    expect(result.copied.map((item) => item.id)).toEqual(['bundled']);
    expect(result.skipped).toEqual([{ resource: local, reason: 'local' }]);
    expect(removed).toEqual(['own']);
    expect(movable(bundled)).toBe(false);
  });
  test('a failed install is reported and never removes the source', async () => {
    const removed = [];
    const result = await runTransfer([{ resource: resource('a') }], server, 'move', {
      versions: async () => [version('v', ['1.21.1'])], project: async () => ({}),
      installInstance: async () => {}, installServer: async () => { throw new Error('offline'); },
      remove: (items) => { removed.push(...items); },
    });
    expect(result.skipped.map((entry) => entry.reason)).toEqual(['failed']);
    expect(removed).toEqual([]);
  });
});

/** browse-api with the native boundary and fixtures stubbed, so it runs in fixture mode. */
async function browseApi() {
  const directory = await mkdtemp(join(tmpdir(), 'vesta-transfer-'));
  const stubs = {
    '@tauri-apps/api/core': 'export const invoke = async () => { throw new Error("native"); };',
    '@tauri-apps/api/event': 'export const listen = async () => () => {};',
    '../instances/native-service': 'export const nativeInstances = false;',
    './browse-fixtures': 'export const fixtureCategories = [], fixtureCurseforgeCategories = [], fixtureProjects = [], fixtureSearch = () => [], fixtureVersionDetails = {}, fixtureVersions = {};',
  };
  try {
    const built = await Bun.build({ entrypoints: [fileURLToPath(new URL('../src/features/browse/browse-api.ts', import.meta.url))], target: 'bun',
      plugins: [{ name: 'browse-api-boundaries', setup(build) {
        build.onResolve({ filter: /.*/ }, ({ path }) => path in stubs ? { path, namespace: 'stub' } : undefined);
        build.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path }) => ({ contents: stubs[path], loader: 'js' }));
      } }] });
    if (!built.success) throw new AggregateError(built.logs, 'browse-api harness failed');
    const path = join(directory, 'browse-api.mjs');
    await Bun.write(path, built.outputs[0]);
    return await import(pathToFileURL(path).href);
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}

describe('waiting for an install', () => {
  const project = (id) => ({ source: 'modrinth', id, name: id });
  const ver = (id) => ({ ...version(id, ['1.21.1']), project_id: 'p' });
  test('resolves only once the resource is in the instance', async () => {
    const api = await browseApi();
    let landed = false;
    const wait = api.installResourceAndWait({ instanceId: 'w', project: project('wait'), version: ver('w1'), type: 'mod' }).then(() => { landed = true; });
    await Bun.sleep(200);
    expect(landed).toBe(false);
    await wait;
    expect((await api.fetchInstalled('w')).some((row) => row.remote_id === 'wait' && row.remote_version_id === 'w1')).toBe(true);
  });
  test('times out instead of reporting success', async () => {
    const api = await browseApi();
    await expect(api.installResourceAndWait({ instanceId: 's', project: project('slow'), version: ver('s1'), type: 'mod' }, 50)).rejects.toThrow('timed out');
  });
});
