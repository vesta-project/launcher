import { describe, expect, test } from 'bun:test';
import { asBrowsedType } from '../src/features/browse/browse-model';

describe('projects with several builds', () => {
  const veinminer = { resource_type: 'datapack', project_types: ['datapack', 'mod', 'plugin'] };
  test('take the type being browsed when they ship it', () => {
    expect(asBrowsedType(veinminer, 'mod').resource_type).toBe('mod');
    expect(asBrowsedType(veinminer, 'plugin').resource_type).toBe('plugin');
  });
  test('keep their own type otherwise', () => {
    expect(asBrowsedType(veinminer, 'shader')).toBe(veinminer);
    expect(asBrowsedType({ resource_type: 'mod' }, 'datapack').resource_type).toBe('mod');
  });
});
