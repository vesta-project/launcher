import { expect, it } from 'bun:test';
import { groupInstallDecisions } from '../src/features/servers/modpack-area-model';

it('groups install decisions by kind, changes first, sorted by file name', () => {
  const groups = groupInstallDecisions([
    'preserved_or_skipped:mods/zoomify-2.13.jar',
    'preserved_or_skipped:mods/Iris-1.7.0.jar',
    'replace:mods/lithium-0.12.1.jar',
    'keep:config/sodium-options.json',
    'preserved_or_skipped:options.txt',
  ]);
  expect(groups.map((group) => group.kind)).toEqual(['updated', 'kept', 'skipped']);
  expect(groups[2].items.map((item) => item.name)).toEqual(['Iris-1.7.0.jar', 'options.txt', 'zoomify-2.13.jar']);
  expect(groups[0].items[0]).toEqual({ path: 'mods/lithium-0.12.1.jar', name: 'lithium-0.12.1.jar', folder: 'mods' });
  expect(groups[2].items[1].folder).toBe('');
});

it('keeps unknown decisions visible and drops duplicates', () => {
  const groups = groupInstallDecisions(['something odd', 'add:mods/a.jar', 'add:mods/a.jar', 'remove:mods/b.jar']);
  expect(groups.map((group) => group.kind)).toEqual(['added', 'removed', 'other']);
  expect(groups[0].items).toHaveLength(1);
  expect(groups[2].items[0].path).toBe('something odd');
});
