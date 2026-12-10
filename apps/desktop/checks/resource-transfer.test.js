import { describe, expect, test } from 'bun:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import {
  checkItem, compareConflict, conflictChoices, instanceItem, keepBothName, runTransfer, serverItem, serverPath, targetSummary, transferConflict, transferVersion,
} from '../src/features/instances/resource-transfer';
import { instanceFit } from '../src/features/browse/browse-model';

const resource = (id, extra = {}) => ({ id, kind: 'mod', filename: `${id}.jar`, name: id, author: '', version: '1', enabled: true, sizeKb: 1,
  source: 'Modrinth', icon: '', project: { source: 'modrinth', id: `p-${id}` }, ...extra });
const item = (id, extra = {}) => instanceItem('1', resource(id, extra));
const version = (id, game, loaders = ['fabric'], release_type = 'release') =>
  ({ id, project_id: 'p', version_number: id, game_versions: game, loaders, download_url: '', file_name: '', release_type, published_at: id });
const entry = (path, extra = {}) => ({ kind: 'mod', path, filename: path.split('/').at(-1), size: '1', enabled: true, sha256: `sha-${path}`,
  provider: null, declared: null, pending: null, pendingId: null, pendingError: null, ...extra });
const instance = (extra = {}) => ({ kind: 'instance', id: '9', name: 'Other', minecraftVersion: '1.21.1', modloader: 'fabric', installed: [], ...extra });
const serverTarget = (extra = {}) => ({ id: 'conn', serverId: 's', name: 'SMP', minecraftVersion: '1.21.1', software: 'fabric', connection: 'online',
  canInstall: true, canEditPack: false, ...extra });
const server = (extra = {}, target = {}) => ({ kind: 'server', id: 'conn', name: 'SMP', server: serverTarget(target), items: [], world: 'world', ...extra });
const fits = { versions: [version('v', ['1.21.1'])], project: { categories: ['fabric'], environment: undefined } };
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
const reason = (check) => (check.ok ? check.warning ?? check.route : check.reason);

describe('shared install checks', () => {
  test('instanceFit matches the Browse picker rules', () => {
    const fabric = { minecraftVersion: '1.21.1', modloader: 'fabric' };
    const project = { categories: ['forge'] };
    expect(instanceFit({ ...fabric, modloader: 'vanilla' }, { project: { categories: [] }, kind: 'shader' })).toEqual({ kind: 'incompatible', reason: 'vanilla' });
    expect(instanceFit(fabric, { project, kind: 'mod' })).toEqual({ kind: 'incompatible', reason: 'loader' });
    expect(instanceFit({ ...fabric, modloader: 'quilt' }, { project: { categories: ['fabric'] }, kind: 'mod' })).toMatchObject({ kind: 'fits', warning: 'fabric-on-quilt' });
    expect(instanceFit(fabric, { project: { categories: [] }, kind: 'mod', versions: [version('x', ['1.20.1'])] })).toEqual({ kind: 'incompatible', reason: 'no-version' });
    expect(instanceFit(fabric, { project: { categories: [] }, kind: 'mod', pinned: version('x', ['1.20.1']) })).toEqual({ kind: 'incompatible', reason: 'game-version' });
  });
});

describe('resource transfer', () => {
  test('instances: the same reasons as Browse, plus what only a copy can hit', () => {
    expect(reason(checkItem(item('a'), instance(), fits))).toBe('provider');
    expect(reason(checkItem(item('a'), instance({ modloader: 'vanilla' }), fits))).toBe('browse.reason-vanilla');
    expect(reason(checkItem(item('a', { kind: 'shader' }), instance({ modloader: 'vanilla' })))).toBe('browse.reason-vanilla');
    expect(reason(checkItem(item('a'), instance(), { ...fits, versions: [version('x', ['1.20.1'])] }))).toBe('browse.reason-no-version');
    expect(reason(checkItem(item('a'), instance({ modloader: 'quilt' }), fits))).toBe('browse.reason-fabric-on-quilt');
    // Datapacks go through the import, which asks for a watched world.
    expect(reason(checkItem(item('a', { kind: 'datapack' }), instance()))).toBe('file');
    // Untracked mods are copied with a warning; a server jar's declared loader is checked.
    expect(reason(checkItem(item('a', { project: undefined }), instance()))).toBe('transfer.warning-unchecked');
    expect(reason(checkItem(serverItem('c', entry('mods/f.jar', { declared: { loader: 'forge' } })), instance()))).toBe('browse.reason-loader');
    expect(reason(checkItem(serverItem('c', entry('plugins/x.jar', { kind: 'plugin' })), instance()))).toBe('transfer.reason-plugin');
  });
  test('servers: the Browse target checks decide', () => {
    expect(reason(checkItem(item('a'), server(), fits))).toBe('provider');
    expect(reason(checkItem(item('a'), server({}, { software: 'paper' }), fits))).toBe('browse.target-reason-needs-mod-loader');
    expect(reason(checkItem(item('a'), server({}, { canInstall: false }), fits))).toBe('browse.target-reason-no-permission');
    expect(reason(checkItem(item('a'), server(), { ...fits, project: { categories: [], environment: { server_side: 'unsupported' }, server_side: 'unsupported' } }))).toBe('browse.target-reason-client-only');
    expect(reason(checkItem(item('a', { kind: 'shader' }), server()))).toBe('transfer.reason-unsupported');
    expect(reason(checkItem(item('a', { kind: 'datapack' }), server({ world: null })))).toBe('transfer.reason-no-world');
    expect(reason(checkItem(item('a', { project: undefined }), server()))).toBe('transfer.warning-unchecked');
    expect(reason(checkItem(item('a', { project: { source: 'smithed', id: 'x' }, kind: 'datapack' }), server()))).toBe('file');
  });
  test('a destination row counts what cannot go and its main reason', () => {
    const items = [item('a'), item('b', { kind: 'shader' }), item('c', { kind: 'shader' })];
    expect(targetSummary(items, server(), new Map([[items[0].key, fits]]))).toEqual({ blocked: 2, reason: 'transfer.reason-unsupported' });
  });
  test('server paths and conflicts come from what the target already has', () => {
    expect(serverPath(item('a', { kind: 'datapack', filename: 'a.zip' }), server())).toBe('world/datapacks/a.zip');
    const target = server({ items: [entry('mods/a.jar'), entry('mods/other.jar', { provider: { provider: 'modrinth', projectId: 'p-b', versionId: 'x' } })] });
    expect(transferConflict(item('a'), target)?.entry.path).toBe('mods/a.jar');
    expect(transferConflict(item('b'), target)?.entry.path).toBe('mods/other.jar');
    expect(transferConflict(item('c'), target)).toBeUndefined();
    expect(transferConflict(item('a'), instance({ installed: [{ id: 5, platform: 'modrinth', remoteId: 'p-a' }] }))).toMatchObject({ kind: 'instance', resourceId: 5 });
    expect(keepBothName('a.jar', (name) => name === 'a (2).jar')).toBe('a (3).jar');
  });
  test("keeps the source's version when it fits, otherwise the best fitting one", () => {
    const versions = [{ ...version('new', ['1.21.1']), published_at: '2026-02' }, { ...version('old', ['1.21.1']), published_at: '2026-01' }, version('other', ['1.20.1'])];
    expect(transferVersion(versions, item('a'), instance(), 'old')?.id).toBe('old');
    expect(transferVersion(versions, item('a'), instance(), 'other')?.id).toBe('new');
    expect(transferVersion([version('x', ['1.20.1'])], item('a'), instance())).toBeUndefined();
  });
  test('conflicts are skipped and explained by default; replace sends the hash it expects', async () => {
    const target = server({ items: [entry('mods/a.jar'), entry('mods/local.jar')] });
    const items = [item('a'), item('local', { project: undefined })];
    const skipped = await runTransfer(items, target, 'copy', ports([]));
    expect(skipped.skipped.map((entry) => [entry.item.ref, entry.reason])).toEqual([['a', 'transfer.reason-exists'], ['local', 'transfer.reason-exists']]);
    const log = [];
    await runTransfer(items, target, 'copy', ports(log), 'replace');
    expect(log).toEqual([['server', 'p-a', 'mods/a.jar', 'sha-mods/a.jar'], ['upload', 'mods/local.jar', 'sha-mods/local.jar']]);
    const kept = [];
    const result = await runTransfer(items, target, 'copy', ports(kept), 'keep');
    expect(kept).toEqual([['upload', 'mods/local (2).jar', null]]);
    expect(result.skipped.map((entry) => entry.reason)).toEqual(['transfer.reason-exists']);
  });
  test('an untracked file clashes by name on an instance too', () => {
    const local = item('local', { project: undefined });
    const row = { id: 7, platform: 'local', remoteId: '', filename: 'LOCAL.jar.disabled', kind: 'mod', sizeKb: 1 };
    expect(transferConflict(local, instance({ installed: [row] }))).toMatchObject({ kind: 'instance', resourceId: 7 });
    expect(transferConflict(local, instance({ installed: [{ ...row, kind: 'shader' }] }))).toBeUndefined();
  });
  test('conflicts compare by hash, then provider version, then name and size', () => {
    const fromServer = serverItem('c', entry('mods/a.jar', { sha256: 'h', size: '2048' }));
    expect(compareConflict(fromServer, { kind: 'server', entry: entry('mods/a.jar', { sha256: 'h' }) }).same).toBe(true);
    expect(compareConflict(fromServer, { kind: 'server', entry: entry('mods/a.jar', { sha256: 'other', size: '2048' }) }).same).toBe(false);
    const tracked = instanceItem('1', resource('a'), 'v1');
    const provider = (versionId) => ({ kind: 'server', entry: entry('mods/a.jar', { sha256: 'x', provider: { provider: 'modrinth', projectId: 'p-a', versionId } }) });
    expect(compareConflict(tracked, provider('v1')).same).toBe(true);
    expect(compareConflict(tracked, provider('v2')).same).toBe(false);
    const local = item('local', { project: undefined, sizeKb: 2 });
    const there = compareConflict(local, { kind: 'server', entry: entry('mods/local.jar', { size: '2048' }) });
    expect(there).toMatchObject({ same: true, here: { filename: 'local.jar', sizeKb: 2 }, there: { filename: 'local.jar', sizeKb: 2 } });
    expect(compareConflict(local, { kind: 'server', entry: entry('mods/local.jar', { size: '9000' }) }).same).toBe(false);
  });
  test('each conflict offers only what it can do', () => {
    const onServer = { kind: 'server', entry: entry('mods/a.jar') };
    expect(conflictChoices(server(), 'provider', onServer)).toEqual(['skip', 'replace']);
    expect(conflictChoices(server(), 'file', onServer)).toEqual(['skip', 'replace', 'keep']);
    expect(conflictChoices(server(), 'file', { kind: 'server', entry: entry('mods/a.jar', { sha256: null }) })).toEqual(['skip', 'keep']);
    expect(conflictChoices(instance(), 'file', { kind: 'instance', resourceId: 1, row: { id: 1, platform: '', remoteId: '' } })).toEqual(['skip', 'keep']);
  });
  test('each conflict follows its own choice; one it does not offer counts as skip', async () => {
    const target = server({ items: [entry('mods/a.jar'), entry('mods/local.jar')] });
    const items = [item('a'), item('local', { project: undefined })];
    const log = [];
    await runTransfer(items, target, 'copy', ports(log), (entry) => (entry.ref === 'a' ? 'replace' : 'keep'));
    expect(log).toEqual([['server', 'p-a', 'mods/a.jar', 'sha-mods/a.jar'], ['upload', 'mods/local (2).jar', null]]);
    const onInstance = instance({ installed: [{ id: 7, platform: 'local', remoteId: '', filename: 'local.jar', kind: 'mod' }] });
    const kept = [];
    await runTransfer([items[1]], onInstance, 'copy', ports(kept), 'keep');
    expect(kept).toEqual([['import', 1]]);
    const replaced = await runTransfer([items[1]], onInstance, 'copy', ports([]), 'replace');
    expect(replaced.skipped.map((entry) => entry.reason)).toEqual(['transfer.reason-exists']);
  });
  test('move removes only resources you added; pack resources are copied', async () => {
    const log = [];
    const own = item('own');
    const bundled = item('bundled', { bundled: true });
    const local = item('local', { project: undefined });
    const result = await runTransfer([own, bundled, local], instance(), 'move', ports(log));
    expect(log).toEqual([['instance', 'p-own', undefined], ['instance', 'p-bundled', undefined], ['import', 1], ['remove', 'own', 'local']]);
    expect(result.moved.map((entry) => entry.ref)).toEqual(['own', 'local']);
    expect(result.copied.map((entry) => entry.ref)).toEqual(['bundled']);
  });
  test('a partial import keeps every original and reports its counts', async () => {
    const log = [];
    const files = [item('x', { project: undefined }), item('y', { project: undefined })];
    const result = await runTransfer(files, instance(), 'move', ports(log, {
      importFiles: async () => ({ added: 1, duplicates: 0, skipped: 1, cancelled: false, error: null }),
    }));
    expect(log.some((entry) => entry[0] === 'remove')).toBe(false);
    expect(result.imported).toMatchObject({ added: 1, skipped: 1, failed: false });
    expect(result.moved).toEqual([]);
  });
  test('a failed install is reported and never removes the source', async () => {
    const log = [];
    const result = await runTransfer([item('a')], server(), 'move', ports(log, { installServer: async () => { throw new Error('offline'); } }));
    expect(result.skipped.map((entry) => entry.reason)).toEqual(['transfer.reason-failed']);
    expect(log).toEqual([]);
  });
  test('an install the server only queued counts as a copy and keeps the original', async () => {
    const log = [];
    const result = await runTransfer([item('a'), item('b')], server(), 'move', ports(log, {
      installServer: async (_id, request) => { log.push(['server', request.projectId]); return request.projectId !== 'p-a'; },
    }));
    expect(result.copied.map((entry) => entry.ref)).toEqual([item('a').ref]);
    expect(result.moved.map((entry) => entry.ref)).toEqual([item('b').ref]);
    expect(log.filter((entry) => entry[0] === 'remove')).toEqual([['remove', item('b').ref]]);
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
