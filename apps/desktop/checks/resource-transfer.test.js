import { describe, expect, test } from 'bun:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import {
  instanceItem, keepBothName, runTransfer, serverItem, serverPath, transferConflict, transferRoute, transferVersion,
} from '../src/features/instances/resource-transfer';

const resource = (id, extra = {}) => ({ id, kind: 'mod', filename: `${id}.jar`, name: id, author: '', version: '1', enabled: true, sizeKb: 1,
  source: 'Modrinth', icon: '', project: { source: 'modrinth', id: `p-${id}` }, ...extra });
const item = (id, extra = {}) => instanceItem('1', resource(id, extra));
const version = (id, game, loaders = ['fabric'], release_type = 'release') =>
  ({ id, project_id: 'p', version_number: id, game_versions: game, loaders, download_url: '', file_name: '', release_type, published_at: id });
const entry = (path, extra = {}) => ({ kind: 'mod', path, filename: path.split('/').at(-1), size: '1', enabled: true, sha256: `sha-${path}`,
  provider: null, declared: null, pending: null, pendingId: null, pendingError: null, ...extra });
const instance = { kind: 'instance', id: '9', name: 'Other', minecraftVersion: '1.21.1', modloader: 'fabric', installed: [] };
const server = (extra = {}) => ({ kind: 'server', id: 'conn', name: 'SMP', target: { minecraftVersion: '1.21.1', software: 'fabric' },
  items: [], accepts: { mod: true, plugin: false }, world: 'world', ...extra });
const ports = (log, overrides = {}) => ({
  versions: async () => [version('v', ['1.21.1'])],
  project: async (source, id) => ({ source, id, name: id }),
  installInstance: async (target, project, _version, _type, replace) => { log.push(['instance', project.id, replace]); },
  installServer: async (_id, request) => { log.push(['server', request.projectId, request.path, request.expectedSha256]); },
  importFiles: async (_id, origins) => { log.push(['import', origins.length]); return { added: origins.length, duplicates: 0, skipped: 0, cancelled: false, error: null }; },
  uploadFile: async (_id, _origin, path, sha) => { log.push(['upload', path, sha]); },
  remove: (items) => { log.push(['remove', ...items.map((entry) => entry.ref)]); },
  ...overrides,
});

describe('resource transfer', () => {
  test('tracked resources reinstall, other files copy, and unsupported types say so', () => {
    expect(transferRoute(item('a'), instance)).toBe('provider');
    expect(transferRoute(item('a', { project: undefined }), instance)).toBe('file');
    // Datapacks go through the import, which asks for a watched world.
    expect(transferRoute(item('a', { kind: 'datapack' }), instance)).toBe('file');
    expect(transferRoute(item('a'), server())).toBe('provider');
    expect(transferRoute(item('a', { project: undefined }), server())).toBe('file');
    expect(transferRoute(item('a', { project: { source: 'smithed', id: 'x' }, kind: 'datapack' }), server())).toBe('file');
    expect(transferRoute(item('a', { kind: 'shader' }), server())).toEqual({ skip: 'unsupported' });
    expect(transferRoute(item('a', { kind: 'resourcepack' }), server())).toEqual({ skip: 'unsupported' });
    expect(transferRoute(item('a'), server({ accepts: { mod: false, plugin: true } }))).toEqual({ skip: 'unsupported' });
    expect(transferRoute(item('a', { kind: 'datapack' }), server({ world: null }))).toEqual({ skip: 'no-world' });
    const plugin = serverItem('src', entry('plugins/x.jar', { kind: 'plugin' }));
    expect(transferRoute(plugin, instance)).toEqual({ skip: 'unsupported' });
  });
  test('server paths and conflicts come from what the target already has', () => {
    expect(serverPath(item('a', { kind: 'datapack', filename: 'a.zip' }), server())).toBe('world/datapacks/a.zip');
    const target = server({ items: [entry('mods/a.jar'), entry('mods/other.jar', { provider: { provider: 'modrinth', projectId: 'p-b', versionId: 'x' } })] });
    expect(transferConflict(item('a'), target)?.entry.path).toBe('mods/a.jar');
    expect(transferConflict(item('b'), target)?.entry.path).toBe('mods/other.jar');
    expect(transferConflict(item('c'), target)).toBeUndefined();
    expect(transferConflict(item('a'), { ...instance, installed: [{ id: 5, platform: 'modrinth', remoteId: 'p-a' }] })).toEqual({ kind: 'instance', resourceId: 5 });
    expect(keepBothName('a.jar', (name) => name === 'a (2).jar')).toBe('a (3).jar');
  });
  test("keeps the source's version when it fits, otherwise the best fitting one", () => {
    const versions = [{ ...version('new', ['1.21.1']), published_at: '2026-02' }, { ...version('old', ['1.21.1']), published_at: '2026-01' }, version('other', ['1.20.1'])];
    expect(transferVersion(versions, item('a'), instance, 'old')?.id).toBe('old');
    expect(transferVersion(versions, item('a'), instance, 'other')?.id).toBe('new');
    expect(transferVersion([version('x', ['1.20.1'])], item('a'), instance)).toBeUndefined();
  });
  test('conflicts are skipped and explained by default; replace sends the hash it expects', async () => {
    const target = server({ items: [entry('mods/a.jar'), entry('mods/local.jar')] });
    const items = [item('a'), item('local', { project: undefined })];
    const skipped = await runTransfer(items, target, 'copy', ports([]));
    expect(skipped.skipped.map((entry) => [entry.item.ref, entry.reason])).toEqual([['a', 'exists'], ['local', 'exists']]);
    const log = [];
    await runTransfer(items, target, 'copy', ports(log), 'replace');
    expect(log).toEqual([['server', 'p-a', 'mods/a.jar', 'sha-mods/a.jar'], ['upload', 'mods/local.jar', 'sha-mods/local.jar']]);
    const kept = [];
    const result = await runTransfer(items, target, 'copy', ports(kept), 'keep');
    expect(kept).toEqual([['upload', 'mods/local (2).jar', null]]);
    expect(result.skipped.map((entry) => entry.reason)).toEqual(['exists']);
  });
  test('move removes only resources you added; pack resources are copied', async () => {
    const log = [];
    const own = item('own');
    const bundled = item('bundled', { bundled: true });
    const local = item('local', { project: undefined });
    const result = await runTransfer([own, bundled, local], instance, 'move', ports(log));
    expect(log).toEqual([['instance', 'p-own', undefined], ['instance', 'p-bundled', undefined], ['import', 1], ['remove', 'own', 'local']]);
    expect(result.moved.map((entry) => entry.ref)).toEqual(['own', 'local']);
    expect(result.copied.map((entry) => entry.ref)).toEqual(['bundled']);
  });
  test('a partial import keeps every original and reports its counts', async () => {
    const log = [];
    const files = [item('x', { project: undefined }), item('y', { project: undefined })];
    const result = await runTransfer(files, instance, 'move', ports(log, {
      importFiles: async () => ({ added: 1, duplicates: 0, skipped: 1, cancelled: false, error: null }),
    }));
    expect(log.some((entry) => entry[0] === 'remove')).toBe(false);
    expect(result.imported).toMatchObject({ added: 1, skipped: 1, failed: false });
    expect(result.moved).toEqual([]);
  });
  test('a failed install is reported and never removes the source', async () => {
    const log = [];
    const result = await runTransfer([item('a')], server(), 'move', ports(log, { installServer: async () => { throw new Error('offline'); } }));
    expect(result.skipped.map((entry) => entry.reason)).toEqual(['failed']);
    expect(log).toEqual([]);
  });
  test('server items keep their verified identity and modpack files stay put', () => {
    const owned = serverItem('c', entry('mods/m.jar', { modpackOwned: true, provider: { provider: 'curseforge', projectId: '7', versionId: '8' } }));
    expect(owned).toMatchObject({ movable: false, project: { source: 'curseforge', id: '7' }, versionId: '8', ref: 'mods/m.jar' });
    expect(serverItem('c', entry('world/datapacks/d.zip', { kind: 'datapack' })).kind).toBe('datapack');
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
