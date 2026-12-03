// Roles screen: ordering by drag and keyboard, the server ability layer, the remembered role
// cache, and the fixture rules for editable built-ins and Reset to default.
import { afterEach, describe, expect, test } from 'bun:test';
import { applyRoleRanks, nudgeRole, orderRoles, pendingRoleOrder, placeRole, roleEditable, serverCatalog, hostCatalog } from '../src/features/servers/roles-model';

const role = (id, rank, extra = {}) => ({ id, name: id, rank, builtin: ['owner', 'administrator', 'maintainer', 'moderator', 'viewer', 'pack-user'].includes(id), capabilities: [], ...extra });
const shipped = () => [
  role('owner', 100, { editable: false }), role('administrator', 90, { editable: false }), role('maintainer', 60, { editable: true }),
  role('moderator', 40, { editable: true }), role('viewer', 20, { editable: true }), role('pack-user', 10, { editable: true }),
];

describe('[roles] order', () => {
  test('Owner and Administrator stay on top whatever their rank says', () => {
    const roles = [...shipped(), role('helpers', 95 - 20, { builtin: false })];
    expect(orderRoles(roles).map((entry) => entry.id).slice(0, 3)).toEqual(['owner', 'administrator', 'helpers']);
  });

  test('a drop between two roles takes a rank between theirs', () => {
    const placement = placeRole(shipped(), 'viewer', 3, 100);
    expect(placement).toEqual({ ok: true, changes: [{ id: 'viewer', rank: 50 }] });
  });

  test('dropping where it already is changes nothing', () => {
    expect(placeRole(shipped(), 'moderator', 3, 100)).toEqual({ ok: true, changes: [] });
  });

  test('moving back to the saved order clears the draft even with different ranks', () => {
    const saved = shipped();
    const first = nudgeRole(saved, 'viewer', -1, 100);
    const moved = applyRoleRanks(saved, first.changes);
    expect(pendingRoleOrder(saved, moved)).toHaveLength(1);
    const returnMove = nudgeRole(moved, 'viewer', 1, 100);
    const restored = applyRoleRanks(moved, returnMove.changes);
    expect(pendingRoleOrder(saved, restored)).toEqual([]);
  });

  test('drops above the pinned roles or your own rank are refused with a reason', () => {
    expect(placeRole(shipped(), 'viewer', 1, 100)).toEqual({ ok: false, reason: 'pinned' });
    // A Maintainer (rank 60) can only arrange what sits below them.
    expect(placeRole(shipped(), 'viewer', 2, 60)).toEqual({ ok: false, reason: 'too-high' });
    expect(placeRole(shipped(), 'maintainer', 4, 60)).toEqual({ ok: false, reason: 'locked' });
    expect(placeRole(shipped(), 'owner', 3, 101)).toEqual({ ok: false, reason: 'locked' });
  });

  test('roles that ran out of room are spaced out so the drop still lands', () => {
    const roles = [...shipped(), role('a', 12, { builtin: false }), role('b', 11, { builtin: false })];
    // Put Viewer between A and B: there's no free rank between 12 and 11.
    const placement = placeRole(roles, 'viewer', 5, 100);
    expect(placement.ok).toBe(true);
    const ranks = new Map(roles.map((entry) => [entry.id, entry.rank]));
    for (const change of placement.changes) ranks.set(change.id, change.rank);
    expect(ranks.get('a')).toBeGreaterThan(ranks.get('viewer'));
    expect(ranks.get('viewer')).toBeGreaterThan(ranks.get('b'));
    expect(ranks.get('b')).toBeGreaterThan(ranks.get('pack-user'));
    expect(ranks.get('moderator')).toBe(40);
    expect(placement.changes.length).toBeLessThanOrEqual(3);
  });

  test('fixed roles at the bottom leave no room below them', () => {
    const roles = [...shipped(), role('public', 1, { builtin: true, editable: false })];
    expect(placeRole(roles, 'viewer', 6, 100)).toEqual({ ok: false, reason: 'no-room' });
  });

  test('the keyboard moves one place and says why it cannot', () => {
    expect(nudgeRole(shipped(), 'viewer', 1, 100)).toEqual({ ok: true, changes: [{ id: 'viewer', rank: 5 }] });
    expect(nudgeRole(shipped(), 'maintainer', -1, 100)).toEqual({ ok: false, reason: 'pinned' });
  });

  test('older servers without the flag only let custom roles change', () => {
    expect(roleEditable({ id: 'moderator', builtin: true })).toBe(false);
    expect(roleEditable({ id: 'mine', builtin: false })).toBe(true);
    expect(roleEditable({ id: 'administrator', builtin: true, editable: true })).toBe(false);
  });
});

describe('[roles] ability layers', () => {
  const catalog = [{ id: 'host.view', layer: 'host' }, { id: 'files.read', layer: 'server' }, { id: 'status.view' }];
  test('a server role shows server abilities, and older catalogs count as server ones', () => {
    expect(serverCatalog(catalog).map((entry) => entry.id)).toEqual(['files.read', 'status.view']);
    expect(hostCatalog(catalog).map((entry) => entry.id)).toEqual(['host.view']);
  });
});

describe('[roles] remembered copy', () => {
  const saved = new Map();
  afterEach(() => { saved.clear(); });
  test('shows a remembered list at once, and a new Vesta version starts fresh', async () => {
    globalThis.localStorage = { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value), removeItem: (key) => saved.delete(key) };
    try {
      const access = await import('../src/features/servers/access-resources');
      const resources = await import('../src/features/servers/resources');
      const value = { version: '7', roles: shipped() };
      access.rememberResource('srv-a', access.rolesViewResource, '1.2.0', value);
      expect(access.rememberedValue('srv-a', 'roles-view')).toEqual(value);
      expect(access.warmRemembered('srv-a', access.rolesViewResource, '1.3.0')).toBe(false);
      expect(resources.peekServerResource('srv-a', access.rolesViewResource)).toBeUndefined();
      expect(access.warmRemembered('srv-a', access.rolesViewResource, '1.2.0')).toBe(true);
      expect(resources.peekServerResource('srv-a', access.rolesViewResource)).toEqual(value);
      // Already loaded: nothing is replaced.
      expect(access.warmRemembered('srv-a', access.rolesViewResource, '1.2.0')).toBe(false);
      access.forgetRemembered('srv-a');
      expect(access.rememberedValue('srv-a', 'roles-view')).toBeUndefined();
      // Only role data is remembered, never people or presets.
      access.rememberResource('srv-a', access.hostPeopleResource, '1', { people: [] });
      expect(access.rememberedValue('srv-a', 'host-people')).toBeUndefined();
    } finally { delete globalThis.localStorage; }
  });
});

describe('[roles] fixture rules', () => {
  test('built-ins other than Owner and Administrator can be edited and reset', async () => {
    const { createFixtureServers } = await import('../src/features/servers/fixtures');
    const api = createFixtureServers({ latencyMs: 0, machineServer: true });
    const id = 'host-people:srv-lobby';
    let view = await api.rolesView(id);
    expect(view.roles.find((entry) => entry.id === 'owner').editable).toBe(false);
    const edited = await api.roleUpdate(id, 'moderator', { name: 'Mods' }, view.version, 'i1');
    expect(edited.role.modified).toBe(true);
    await expect(api.roleUpdate(id, 'administrator', { name: 'Boss' }, edited.version, 'i2')).rejects.toMatchObject({ reason: 'management_forbidden' });
    await expect(api.roleDelete(id, 'moderator', edited.version, 'i3')).rejects.toMatchObject({ reason: 'management_forbidden' });
    const reset = await api.roleReset(id, 'moderator', edited.version, 'i4');
    expect(reset.role).toMatchObject({ name: 'Moderator', modified: false });
    view = await api.rolesView(id);
    expect(view.version).toBe(reset.version);
    // The catalog is shared with the Host; server roles only take server abilities.
    const catalog = await api.roleCapabilities(id);
    expect(catalog.some((entry) => entry.layer === 'host')).toBe(true);
    await expect(api.roleCreate(id, { name: 'Host peeker', rank: 30, capabilities: [{ capability: 'host.view', scope: '*' }] }, view.version, 'i5'))
      .rejects.toMatchObject({ reason: 'management_forbidden' });
  });
});
