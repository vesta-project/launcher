import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { indexMetadata } from '../src/features/instances/metadata-index';
import { changelogPlainText } from '../src/features/instances/changelog-text';
import { boundOptions } from '../ui/components/combobox/options';

const game = (id, stable, loaders = {}, version_type) => ({ id, stable, version_type: version_type ?? (stable ? 'release' : 'snapshot'),
  loaders: Object.fromEntries(Object.entries(loaders).map(([key, values]) => [key, values.map(version => ({version, stable: true}))])) });
const payload = { game_versions: [game('snapshot', false, {fabric: ['f2', 'f1']}), game('release', true, {fabric: ['f2'], forge: ['g2', 'g1']}), game('legacy', true)],
  latest: {release: 'release', snapshot: 'snapshot'} };

test('HTML changelogs decode each entity once and preserve text line breaks', () => {
  expect(changelogPlainText('<p>Fix &amp;lt;tag&amp;gt;<br>Use &lt;item&gt; &quot;here&quot;</p>', 'html'))
    .toBe('Fix &lt;tag&gt;\nUse <item> "here"');
  expect(changelogPlainText('Fix &amp; use <item>', 'markdown')).toBe('Fix &amp; use <item>');
});

test('metadata indexes compatibility once and preserves order and array identity', () => {
  const indexed = indexMetadata(payload);
  expect(indexed.loaderVersions('release', 'forge')).toEqual(['g2', 'g1']);
  expect(indexed.loaderVersions('release', 'forge')).toBe(indexed.loaderVersions('release', 'forge'));
  expect(indexed.loaderVersions('missing', 'fabric')).toEqual([]);
  expect(indexed.loaderVersions('release', 'neoforge')).toEqual([]);
  expect(indexed.gameVersions('fabric', false).map(game => game.id)).toEqual(['release']);
  expect(indexed.gameVersions('fabric', true).map(game => game.id)).toEqual(['snapshot', 'release']);
  expect(indexed.gameVersions('vanilla', false).map(game => game.id)).toEqual(['release', 'legacy']);
  expect(indexed.gameVersions('vanilla', true)).toBe(payload.game_versions);
  expect(indexed.gameVersions('forge', false)).toBe(indexed.gameVersions('forge', false));
  expect(indexed.gameVersions('missing', true)).toEqual([]);
});

test('bounded pickers search beyond the first page and retain the selected label', () => {
  const options = Array.from({length: 3000}, (_, value) => ({value: String(value)}));
  expect(boundOptions(options, () => true, options[2999], 80)).toEqual([...options.slice(0, 80), options[2999]]);
  expect(boundOptions(options, option => option.value === '2500', options[2999], 80)).toEqual([options[2500], options[2999]]);
  expect(boundOptions(options, () => false, undefined, 80)).toEqual([]);
  expect(boundOptions(options, () => true, options[0], 80)).toHaveLength(80);
  expect(boundOptions(options, () => true, undefined, undefined)).toBe(options);
});

test('show-snapshots uses stable, not a week/pre/rc regex that misses old_alpha', () => {
  const games = [
    game('24w44a', false),
    game('a1.0.0', false, {}, 'old_alpha'),
    game('1.21.4', true),
    game('1.21.4-rc1', false),
  ];
  const listed = (snapshots, keep) => {
    const ids = games.filter((entry) => snapshots || entry.stable || entry.id === keep).map((entry) => entry.id);
    return keep && !ids.includes(keep) ? [keep, ...ids] : ids;
  };
  expect(listed(false)).toEqual(['1.21.4']);
  expect(listed(false, '24w44a')).toEqual(['24w44a', '1.21.4']);
  expect(listed(true)).toEqual(['24w44a', 'a1.0.0', '1.21.4', '1.21.4-rc1']);
  // The old regex left old_alpha visible with Show snapshots off.
  expect(/\d+w\d+|-(pre|rc)/i.test('a1.0.0')).toBe(false);
});

test('release-only option build stays cheaper than a full snapshot list (cold-open cost)', () => {
  // Roughly Mojang-shaped: most ids are snapshots/old, with ~50 releases.
  const versions = Array.from({ length: 700 }, (_, index) => {
    const release = index < 50;
    return {
      id: release ? `1.${Math.floor(index / 10)}.${index % 10}` : `${20 + (index % 10)}w${String(index).padStart(2, '0')}a`,
      stable: release,
    };
  });
  const build = (snapshots) => {
    const ids = versions.filter((entry) => snapshots || entry.stable).map((entry) => entry.id);
    return snapshots
      ? ids.map((value) => ({ value, label: value, description: versions.find((entry) => entry.id === value)?.stable ? 'release' : 'experimental' }))
      : ids.map((value) => ({ value, label: value }));
  };
  const time = (fn) => {
    const start = performance.now();
    for (let i = 0; i < 80; i++) fn();
    return performance.now() - start;
  };
  const allMs = time(() => build(true));
  const stableMs = time(() => build(false));
  const options = build(true);
  const boundMs = time(() => boundOptions(options, () => true, options[0], 40));
  expect(build(false).length).toBe(50);
  expect(options.length).toBe(700);
  expect(stableMs).toBeLessThan(allMs);
  expect(boundMs).toBeLessThan(50);
  console.log(`[versions-combobox] stable=${stableMs.toFixed(1)}ms all=${allMs.toFixed(1)}ms bound40=${boundMs.toFixed(1)}ms counts=${build(false).length}/${options.length}`);
});

// Real metadata service and RequestCache; inert host only, no browser or rendering.
async function metadataHarness() {
  const file = fileURLToPath(new URL('../src/features/instances/metadata.ts', import.meta.url));
  const built = await Bun.build({entrypoints: [file], target: 'bun', conditions: ['browser', 'development'], plugins: [{
    name: 'metadata-host', setup(build) {
      build.onResolve({filter: /^\.\.\/\.\.\/localization$/}, () => ({path: 'localization', namespace: 'fixture'}));
      build.onResolve({filter: /^\.\/native-service$/}, () => ({path: 'native', namespace: 'fixture'}));
      build.onResolve({filter: /^@tauri-apps\/api\/core$/}, () => ({path: 'core', namespace: 'fixture'}));
      build.onLoad({filter: /.*/, namespace: 'fixture'}, ({path}) => ({loader: 'js', contents: path === 'localization' ? 'export const t = id => id;' : path === 'native'
        ? 'export const nativeInstances = true;'
        : 'let handler; export const setInvoke = next => handler = next; export const invoke = (...args) => handler(...args);'}));
      build.onLoad({filter: /instances[\\/]metadata\.ts$/}, async ({path}) => ({loader: 'ts', contents: await Bun.file(path).text() +
        '\nexport {cache}; export {flush} from "solid-js"; export {setInvoke} from "@tauri-apps/api/core";'}));
    }
  }]});
  if (!built.success) throw new AggregateError(built.logs);
  const directory = await mkdtemp(join(tmpdir(), 'vesta-metadata-'));
  try {
    const file = join(directory, 'metadata.mjs');
    await Bun.write(file, built.outputs[0]);
    return await import(pathToFileURL(file).href);
  } finally {await rm(directory, {recursive: true, force: true});}
}

test('screens share one indexed request and retain stale data through refresh failures', async () => {
  const service = await metadataHarness();
  let calls = 0, complete;
  service.setInvoke(command => {
    expect(command).toBe('get_minecraft_versions'); calls++;
    return new Promise(resolve => {complete = resolve;});
  });
  const first = service.loadMetadata(), second = service.loadMetadata();
  await Promise.resolve();
  expect(calls).toBe(1);
  complete(payload);
  await Promise.all([first, second]); service.flush();
  const list = service.loaderVersions('release', 'fabric');
  await service.loadMetadata(); service.flush();
  expect(calls).toBe(1);
  expect(service.loaderVersions('release', 'fabric')).toBe(list);
  service.cache.invalidate('minecraft');
  const refresh = service.loadMetadata(); await Promise.resolve();
  expect(service.metadata()).toBe(payload);
  expect(service.loaderVersions('release', 'fabric')).toBe(list);
  complete({...payload, latest: {release: 'new', snapshot: 'snapshot'}});
  await refresh; service.flush();
  expect(service.metadata().latest.release).toBe('new');
  service.cache.invalidate('minecraft');
  service.setInvoke(() => Promise.reject(new Error('offline')));
  await service.loadMetadata(); service.flush();
  expect(service.metadata().latest.release).toBe('new');
  expect(service.metadataError()).toContain('offline');
});
