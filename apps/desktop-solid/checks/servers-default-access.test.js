import { describe, expect, test } from 'bun:test';
import { canClearDefaultRole, defaultAccessChange } from '../src/features/servers/default-access-model';
import { createFixtureServers } from '../src/features/servers/fixtures';
import { createHostFixtures } from '../src/features/servers/host-fixtures';

const eligibleRoles = [{ id: 'pack-user', name: 'Pack User' }, { id: 'custom-pack', name: 'Pack Readers' }];
const privateAccess = { version: '43', defaultRoleId: null, visibility: 'private', canManageVisibility: true, eligibleRoles };
const publicAccess = { ...privateAccess, defaultRoleId: 'pack-user', visibility: 'public' };
const delegatedAccess = { ...publicAccess, canManageVisibility: false };

describe('server default access model', () => {
  test('offers a private default without making the server public', () => {
    expect(defaultAccessChange(privateAccess, { defaultRoleId: 'pack-user' })).toEqual({ defaultRoleId: 'pack-user', visibility: 'private' });
    expect(defaultAccessChange(privateAccess, { defaultRoleId: 'owner' })).toBeNull();
    expect(defaultAccessChange(privateAccess, { visibility: 'public' })).toBeNull();
    expect(defaultAccessChange(privateAccess, { defaultRoleId: null })).toBeNull();
  });

  test('an owner can publish with a role and clear both fields in one save', () => {
    expect(defaultAccessChange({ ...privateAccess, defaultRoleId: 'pack-user' }, { visibility: 'public' })).toEqual({ defaultRoleId: 'pack-user', visibility: 'public' });
    expect(canClearDefaultRole(publicAccess)).toBe(true);
    expect(defaultAccessChange(publicAccess, { defaultRoleId: null })).toEqual({ defaultRoleId: null, visibility: 'private' });
  });

  test('delegates can edit the role while preserving visibility', () => {
    expect(defaultAccessChange(delegatedAccess, { defaultRoleId: 'custom-pack' })).toEqual({ defaultRoleId: 'custom-pack', visibility: 'public' });
    expect(canClearDefaultRole(delegatedAccess)).toBe(false);
    expect(defaultAccessChange(delegatedAccess, { defaultRoleId: null })).toBeNull();
    expect(defaultAccessChange(delegatedAccess, { visibility: 'private' })).toBeNull();
    const privateDelegate = { ...delegatedAccess, visibility: 'private' };
    expect(canClearDefaultRole(privateDelegate)).toBe(true);
    expect(defaultAccessChange(privateDelegate, { defaultRoleId: null })).toEqual({ defaultRoleId: null, visibility: 'private' });
  });
});

describe('server default access fixtures', () => {
  const id = 'host-people:srv-lobby';
  const make = (defaultAccess) => createFixtureServers({ seeded: false, machineServer: true, latencyMs: 0, defaultAccess });

  test('persists writes, returns eligible roles, and fences stale and unsafe writes', async () => {
    const api = make();
    const empty = await api.defaultAccess(id);
    expect(empty).toMatchObject({ defaultRoleId: null, visibility: 'private', canManageVisibility: true });
    expect(empty.eligibleRoles.map((role) => role.id)).toContain('pack-user');
    expect(empty.eligibleRoles.map((role) => role.id)).not.toContain('owner');
    const settings = { defaultRoleId: 'pack-user', visibility: 'public' };
    const saved = await api.setDefaultAccess(id, settings, empty.version, 'publish');
    expect(await api.defaultAccess(id)).toEqual(saved);
    await expect(api.setDefaultAccess(id, settings, empty.version, 'stale')).rejects.toMatchObject({ code: 'stale_target', reason: 'precondition_failed' });
    await expect(api.setDefaultAccess(id, { ...settings, defaultRoleId: 'owner' }, saved.version, 'unsafe')).rejects.toMatchObject({ code: 'forbidden' });
    const cleared = await api.setDefaultAccess(id, { defaultRoleId: null, visibility: 'private' }, saved.version, 'clear');
    expect(cleared).toMatchObject({ defaultRoleId: null, visibility: 'private' });
  });

  test('exposes old Host and delegated scenarios', async () => {
    const old = createHostFixtures({ hosts: 'servers', defaultAccess: 'old' });
    expect((await old.info('host-people')).capabilities).not.toContain('public-access');
    await expect(make('old').defaultAccess(id)).rejects.toMatchObject({ code: 'unsupported' });
    const api = make('delegate');
    const current = await api.defaultAccess(id);
    expect(current).toMatchObject({ defaultRoleId: 'pack-user', visibility: 'public', canManageVisibility: false });
    await expect(api.setDefaultAccess(id, { defaultRoleId: null, visibility: 'private' }, current.version, 'private')).rejects.toMatchObject({ code: 'forbidden' });
  });
});
