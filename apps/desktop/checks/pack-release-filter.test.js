import { describe, expect, test } from 'bun:test';
import { visibleReleases } from '../src/pages/library/instance/release-filter';

const rel = (id, channel, minecraft = '1.21.1') => ({ id, label: `v${id}`, channel, minecraft, loader: 'fabric', loaderVersion: '', changes: '' });
const pack = { installed: 'b2', releases: [rel('r3', 'release'), rel('b2', 'beta'), rel('a1', 'alpha', '1.20.1'), rel('r0', 'release', '1.20.1')] };
const ids = (list) => list.map((item) => item.id);

describe('pack release list filter', () => {
  test('stable hides beta and alpha, but never the installed release', () => {
    expect(ids(visibleReleases(pack, 'stable', ''))).toEqual(['r3', 'b2', 'r0']);
    expect(ids(visibleReleases({ ...pack, installed: 'r3' }, 'stable', ''))).toEqual(['r3', 'r0']);
  });
  test('all shows every channel', () => {
    expect(ids(visibleReleases(pack, 'all', ''))).toEqual(['r3', 'b2', 'a1', 'r0']);
  });
  test('search matches the label or the Minecraft version, ignoring case and spaces', () => {
    expect(ids(visibleReleases(pack, 'all', ' VR3 '))).toEqual(['r3']);
    expect(ids(visibleReleases(pack, 'all', '1.20'))).toEqual(['a1', 'r0']);
    expect(ids(visibleReleases(pack, 'stable', 'nothing'))).toEqual([]);
  });
});
