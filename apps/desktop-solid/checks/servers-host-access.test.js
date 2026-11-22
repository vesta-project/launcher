// Host access: who sees what, the delegation rules the page offers, and the fixture Host's
// people, server roles and role presets.
import { describe, expect, test } from 'bun:test';
import { hostAbilityBlock, hostAccessFailure, hostAccessViews, isHostOwner, orderPeople } from '../src/features/servers/host-access-model';
import { createHostFixtures } from '../src/features/servers/host-fixtures';
import { fixtureClock } from './fixture-clock';

const clock = () => fixtureClock();

describe('[host access] model', () => {
  test('owners see everything, delegates only what they were given', () => {
    expect(hostAccessViews(true, [])).toEqual({ people: true, abilities: true, memberships: true, presets: true, defaults: true });
    expect(hostAccessViews(false, ['host.view', 'host.memberships.manage'])).toEqual({ people: true, abilities: false, memberships: true, presets: false, defaults: false });
    expect(hostAccessViews(false, ['host.view'])).toMatchObject({ people: false, presets: false });
  });

  test('owner-only abilities never move, and delegates give only what they hold', () => {
    const holds = (id) => id === 'host.view';
    expect(hostAbilityBlock({ id: 'owner.recovery', delegable: false }, true, holds)).toBe('host-access.not-delegable');
    expect(hostAbilityBlock({ id: 'host.settings.edit', delegable: true }, true, holds)).toBe(null);
    expect(hostAbilityBlock({ id: 'host.settings.edit', delegable: true }, false, holds)).toBe('host-access.not-yours');
    expect(hostAbilityBlock({ id: 'host.view', delegable: true }, false, holds)).toBe(null);
  });

  test('owners come first, then names, unnamed accounts last', () => {
    const people = [{ accountId: 'c', name: null, role: null }, { accountId: 'b', name: 'Bee', role: 'owner' }, { accountId: 'a', name: 'Ann', role: null }, { accountId: 'p', name: 'Zed', role: 'primary_owner' }];
    expect(orderPeople(people).map((person) => person.accountId)).toEqual(['p', 'b', 'a', 'c']);
    expect(isHostOwner({ role: 'primary_owner' }) && !isHostOwner({ role: null })).toBe(true);
  });

  test('write failures read as plain reasons', () => {
    expect(hostAccessFailure({ code: 'stale_target', reason: 'precondition_failed' })).toBe('host-access.changed');
    expect(hostAccessFailure({ code: 'forbidden', reason: 'management_forbidden' })).toBe('host-access.too-high');
  });
});

describe('[host access] fixture Host', () => {
  const host = 'host-people';
  const make = (hostaccess = 'owner') => createHostFixtures({ hosts: 'servers', hostaccess }, clock());

  test('an owner changes Host abilities and server roles; owners themselves stay as they are', async () => {
    const api = make();
    const info = await api.info(host);
    expect(info.hostCapabilities).toContain('host.access.manage');
    const people = await api.people(host);
    const rae = people.people.find((person) => person.name === 'RedstoneRae');
    const owner = people.people.find((person) => person.role === 'owner');
    await expect(api.setPersonCapabilities(host, owner.accountId, ['host.view'], people.version, 'i')).rejects.toMatchObject({ reason: 'management_forbidden' });
    const saved = await api.setPersonCapabilities(host, rae.accountId, ['host.view'], people.version, 'i');
    expect(saved.person.capabilities).toEqual(['host.view']);
    await expect(api.setPersonCapabilities(host, rae.accountId, [], people.version, 'i')).rejects.toMatchObject({ code: 'stale_target' });
    await expect(api.setPersonCapabilities(host, rae.accountId, ['files.read'], saved.version, 'i')).rejects.toMatchObject({ reason: 'management_forbidden' });

    const rows = await api.personMemberships(host, rae.accountId);
    expect(rows.memberships.map((row) => [row.serverId, row.roleId])).toEqual([['srv-lobby', 'maintainer'], ['srv-creative', 'moderator']]);
    const cleared = await api.setPersonMembership(host, rae.accountId, 'srv-creative', null, rows.version, 'i');
    expect(cleared.roleId).toBe(null);
    await expect(api.setPersonMembership(host, rae.accountId, 'srv-lobby', 'administrator', cleared.version, 'i')).rejects.toMatchObject({ reason: 'management_forbidden' });
    const ownerRows = await api.personMemberships(host, owner.accountId);
    expect(ownerRows.memberships.every((row) => row.inherited && row.roleId === 'owner')).toBe(true);
  });

  test('a disabled server is listed as off', async () => {
    const api = make();
    const { servers } = await api.servers(host);
    expect(servers.find((server) => server.serverId === 'srv-creative')).toMatchObject({ state: 'disabled', enabled: false });
  });

  test('a delegate manages server roles and presets but not Host abilities or defaults', async () => {
    const api = make('delegate');
    const info = await api.info(host);
    expect(info.role).toBe('member');
    expect(info.hostCapabilities).not.toContain('host.access.manage');
    const people = await api.people(host);
    const kai = people.people.find((person) => person.name === 'Kai_builds');
    await expect(api.setPersonCapabilities(host, kai.accountId, ['host.view'], people.version, 'i')).rejects.toMatchObject({ code: 'forbidden' });
    const presets = await api.rolePresets(host);
    const fixed = presets.presets.find((preset) => preset.defaultForNewServers);
    await expect(api.updateRolePreset(host, fixed.id, { name: 'Mine now' }, presets.version, 'i')).rejects.toMatchObject({ reason: 'management_forbidden' });
    await expect(api.deleteRolePreset(host, fixed.id, presets.version, 'i')).rejects.toMatchObject({ reason: 'management_forbidden' });
  });

  test('presets rename, toggle for new servers, apply and refuse what cannot fit', async () => {
    const api = make();
    let presets = await api.rolePresets(host);
    const builders = presets.presets.find((preset) => preset.name === 'Builders');
    const renamed = await api.updateRolePreset(host, builders.id, { name: 'Crew', defaultForNewServers: true }, presets.version, 'i');
    expect(renamed.preset).toMatchObject({ name: 'Crew', defaultForNewServers: true, applicable: true });
    const old = presets.presets.find((preset) => !preset.applicable);
    await expect(api.applyRolePreset(host, old.id, 'srv-lobby', renamed.version, 'i')).rejects.toMatchObject({ reason: 'management_forbidden' });
    const applied = await api.applyRolePreset(host, builders.id, 'srv-lobby', renamed.version, 'i');
    expect(applied.role).toMatchObject({ id: builders.id, name: 'Crew', builtin: false });
    const deleted = await api.deleteRolePreset(host, builders.id, applied.version, 'i');
    expect(deleted.id).toBe(builders.id);
    presets = await api.rolePresets(host);
    expect(presets.presets.some((preset) => preset.id === builders.id)).toBe(false);
  });
});
