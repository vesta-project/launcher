import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

async function harness(run) {
  const directory = await mkdtemp(join(tmpdir(), 'vesta-linked-pack-'));
  const key = `linkedPack${crypto.randomUUID().replaceAll('-', '')}`;
  const c = { calls: [], cleanups: [], record: { id: 7, name: 'Old instance', minecraftVersion: '1.21.1',
    modloader: 'fabric', modpackId: 'project', modpackVersionId: 'uQxD0ENB', modpackPlatform: 'modrinth' },
    versions: [{ id: 'uQxD0ENB', version_number: 'Pack 2.0', game_versions: ['1.21.1'], loaders: ['mrpack', 'fabric'], release_type: 'release' },
      { id: 'next', version_number: 'Pack 3.0', game_versions: ['1.21.1'], loaders: ['fabric'], release_type: 'release' }] };
  globalThis[key] = c;
  const fixtures = {
    '@tauri-apps/api/core': `export const invoke = async (command, args) => {
      c.calls.push({ command, args });
      if (command === 'server_pack_sync_link') return c.binding ?? null;
      if (command === 'check_modpack_update' && c.check) return c.check;
      if (command === 'get_resource_versions') return c.versions;
      if (command === 'get_resource_project') { if (!args.id) throw Error('missing id'); if(c.failProject) throw Error('offline'); return {name: 'Provider pack'}; }
    };`,
    '@tauri-apps/api/event': 'export const listen = async (_event, callback) => { c.instanceUpdated = callback; return () => {}; };',
    'solid-js': `export const onSettled = fn => c.cleanups.push(fn());
      export const createSignal = initial => { let value = initial; return [() => value, next => value = typeof next === 'function' ? next(value) : next]; };`,
    './native-service': `export const nativeInstances = true, nativeRecord = () => c.record,
      displayImage = () => '', performNative = () => {}, reportInstanceError = () => {}, changeNativeEngine = () => {};`,
    './metadata': 'export const minecraftVersionIds = () => [], minecraftVersionStable = () => undefined, loaderVersions = () => [];',
    './details': 'export const unlinkBundledResources = () => {};',
    './catalog': `export const findInstance = () => ({instance: c.record}), editInstance = () => {}, retryInstance = () => {};`,
  };
  try {
    const built = await Bun.build({ entrypoints: [fileURLToPath(new URL('../src/features/instances/versions.ts', import.meta.url))], target: 'bun',
      plugins: [{name: 'native-pack-boundaries', setup(build) {
        build.onResolve({ filter: /.*/ }, ({path}) => path in fixtures ? {path, namespace: 'fixture'} : undefined);
        build.onLoad({filter: /.*/, namespace: 'fixture'}, ({path}) => ({loader: 'js', contents: `const c = globalThis[${JSON.stringify(key)}];` + fixtures[path]}));
      }}] });
    if (!built.success) throw new AggregateError(built.logs, 'Linked pack harness failed');
    const output = join(directory, 'fixture.mjs'); await Bun.write(output, built.outputs[0]);
    await run(await import(pathToFileURL(output).href), c);
  } finally {
    for (const cleanup of c.cleanups) cleanup?.();
    delete globalThis[key]; await rm(directory, {recursive: true, force: true});
  }
}
const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

test('existing linked packs load all releases and resolve installed names using the host id argument', () => harness(async (api, c) => {
  api.useNativePack('7'); await settle();
  expect(c.calls.find(call => call.command === 'get_resource_project').args).toEqual({platform: 'modrinth', id: 'project'});
  expect(api.versionStore('7').state().pack).toMatchObject({ name: 'Provider pack', installedLabel: 'Pack 2.0', releases: [{label: 'Pack 2.0'}, {label: 'Pack 3.0'}] });
}));
test('failed project enrichment retains releases and uses the instance name', () => harness(async (api, c) => {
  c.failProject = true; api.useNativePack('7'); await settle();
  expect(api.versionStore('7').state().pack).toMatchObject({ name: 'Old instance', installedLabel: 'Pack 2.0' });
  expect(api.versionStore('7').state().pack.releases).toHaveLength(2);
}));
test('malformed old links do not invoke remote commands without a project id', () => harness(async (api, c) => {
  c.record.modpackId = undefined; api.useNativePack('7'); await settle();
  expect(api.versionStore('7').state().pack).toBeUndefined();
  await api.releaseChangelog('Modrinth', undefined, 'uQxD0ENB');
  expect(c.calls).toEqual([]);
}));
test('server-sourced links are the same linked pack with the server as source, never a provider lookup', () => harness(async (api, c) => {
  Object.assign(c.record, { modpackPlatform: 'server', modpackId: 'server-identity-uuid', modpackVersionId: '12' });
  c.binding = { connectionId: 'conn-1' };
  c.check = { current_version: '12', latest_version: null };
  api.useNativePack('7'); await settle();
  expect(api.versionStore('7').state().pack).toMatchObject({ source: 'Server', serverId: 'conn-1', installed: '12' });
  expect(api.versionStore('7').state().pack.projectId).toBeUndefined();
  expect(await api.releaseChangelog('Server', undefined, '12')).toBeUndefined();
  // Server links share the unified native update check; nothing reaches a provider.
  expect(c.calls.map((call) => call.command)).toEqual(['server_pack_sync_link', 'check_modpack_update']);
  const pack = { ...api.versionStore('7').state().pack, releases: [{ id: '14', label: '14', channel: 'release' }, { id: '12', label: '12', channel: 'release' }] };
  expect(api.packUpdateTarget(pack)).toMatchObject({ id: '14' });
  expect(api.packUpdateTarget({ ...pack, installed: '14' })).toBeUndefined();
}));

test('pack updates only offer releases for the installed Minecraft version', () => harness(async (api) => {
  const rel = (id, minecraftVersions) => ({ id, label: id, channel: 'release', minecraft: minecraftVersions[0], minecraftVersions });
  const pack = { installed: 'a', releases: [rel('c', ['1.21.1']), rel('b', ['1.20.1', '1.20']), rel('a', ['1.20.1'])] };
  expect(api.packUpdateTarget(pack)).toMatchObject({ id: 'b' });
  expect(api.packUpdateTarget({ ...pack, installed: 'b' })).toBeUndefined();
  // The instance's own version wins over what the linked release declares.
  expect(api.packUpdateTarget({ ...pack, minecraft: '1.21.1' })).toMatchObject({ id: 'c' });
  // An installed release missing from the list still filters by the instance version.
  expect(api.packUpdateTarget({ ...pack, installed: 'gone', minecraft: '1.20.1' })).toMatchObject({ id: 'b' });
  // Releases without a version list match on their single Minecraft version.
  const bare = { installed: 'a', minecraft: '1.20.1', releases: [{ id: 'x', label: 'x', channel: 'release', minecraft: '1.21.1' }, { id: 'y', label: 'y', channel: 'release', minecraft: '1.20.1' }, rel('a', ['1.20.1'])] };
  expect(api.packUpdateTarget(bare)).toMatchObject({ id: 'y' });
}));
test('server pack status waits for installation and checks once it completes', () => harness(async (api, c) => {
  Object.assign(c.record, { modpackPlatform: 'server', modpackId: 'server-id', installationStatus: 'installing' });
  c.binding = { connectionId: 'conn-1' };
  c.check = { current_version: '12', latest_version: null };
  api.useNativePack('7'); await settle();
  expect(api.versionStore('7').state().pack).toMatchObject({ source: 'Server', serverId: 'conn-1' });
  expect(c.calls.some(call => call.command === 'check_modpack_update')).toBe(false);
  c.record.installationStatus = 'installed';
  c.instanceUpdated({ payload: { id: 7 } }); await settle();
  expect(c.calls.filter(call => call.command === 'check_modpack_update')).toHaveLength(1);
}));

test('provider-linked server instances keep their provider identity but only offer the server version', () => harness(async (api,c) => {
 c.binding={connectionId:'conn-1'};
 c.check={current_version:'12',latest_version:{id:'14',release_type:'required'}};
 api.useNativePack('7'); await settle();
 const pack=api.versionStore('7').state().pack;
 expect(pack).toMatchObject({source:'Modrinth',projectId:'project',serverId:'conn-1',instanceId:7,installed:'12'});
 expect(pack.releases.map(r=>r.id)).toEqual(['14','12']);
 expect(c.calls.some(call=>call.command==='get_resource_versions')).toBe(false);
}));
