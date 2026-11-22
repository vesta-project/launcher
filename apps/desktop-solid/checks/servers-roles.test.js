import { describe, expect, test } from 'bun:test';
import {
  duplicateDraft, effectiveGrant, exceptionGroups, grantBlock, groupCatalog, groupState, groupToggleTarget, rankChoiceFor, rankChoices,
  roleEditCount, roleFailure, rolePatch, roleProblems, setOverride, toggleGroup,
} from '../src/features/servers/roles-model';

const item = (id, group, delegable = true) => ({ id, label: id, description: '', group, delegable });
const catalog = [item('status.view', 'Status'), item('files.read', 'Files'), item('files.delete', 'Files'), item('status.detailed', 'Status'), item('security.manage', 'Security', false)];
const role = (id, rank, builtin = true, capabilities = []) => ({ id, name: id[0].toUpperCase() + id.slice(1), rank, builtin, capabilities: capabilities.map((capability) => ({ capability, scope: '*' })) });
const presets = [role('owner', 100), role('administrator', 90), role('maintainer', 60), role('moderator', 40, true, ['status.view', 'files.read']), role('viewer', 20), role('public', 1)];

describe('[roles] capability catalog', () => {
  test('groups rows by the server group in first-seen order', () => {
    expect(groupCatalog(catalog).map((group) => [group.name, group.items.map((entry) => entry.id)])).toEqual([
      ['Status', ['status.view', 'status.detailed']], ['Files', ['files.read', 'files.delete']], ['Security', ['security.manage']],
    ]);
  });

  test('non-delegable wins over not holding it, and both disable the row', () => {
    const holds = (id) => id !== 'files.delete';
    expect(grantBlock(catalog[0], holds)).toBe(null);
    expect(grantBlock(catalog[2], holds)).toBe('not-yours');
    expect(grantBlock(catalog[4], () => true)).toBe('not-delegable');
    expect(grantBlock(catalog[4], () => false)).toBe('not-delegable');
  });

  test('group select reports partial state and never moves blocked rows', () => {
    const files = groupCatalog(catalog)[1].items;
    const editable = (id) => id !== 'files.delete';
    expect(groupState(files, new Set())).toBe('none');
    expect(groupState(files, new Set(['files.read']))).toBe('some');
    expect(groupState(files, new Set(['files.read', 'files.delete']))).toBe('all');
    // Only the editable row can change, so with it on the group toggle turns things off.
    expect(groupToggleTarget(files, new Set(['files.read']), editable)).toBe(false);
    expect([...toggleGroup(files, new Set(['files.read', 'files.delete']), false, editable)]).toEqual(['files.delete']);
    expect([...toggleGroup(files, new Set(), true, editable)]).toEqual(['files.read']);
  });
});

describe('[roles] place among roles', () => {
  test('offers the gaps below your own rank, never a raw number', () => {
    const choices = rankChoices(presets, null, 90);
    expect(choices.map(({ above, below }) => [above, below])).toEqual([
      ['Administrator', 'Maintainer'], ['Maintainer', 'Moderator'], ['Moderator', 'Viewer'], ['Viewer', 'Public'],
    ]);
    for (const choice of choices) expect(choice.rank).toBeGreaterThanOrEqual(1), expect(choice.rank).toBeLessThanOrEqual(79);
    // A maintainer can only place roles under their own.
    expect(rankChoices(presets, null, 60).map((choice) => choice.above)).toEqual(['Maintainer', 'Moderator', 'Viewer']);
    expect(rankChoices([role('public', 1)], null, 1)).toEqual([]);
  });

  test('a role being edited keeps its exact rank in its own place', () => {
    const custom = role('helpers', 33, false);
    const choices = rankChoices([...presets, custom], 'helpers', 100, 33);
    expect(rankChoiceFor(choices, 33)).toEqual({ rank: 33, above: 'Moderator', below: 'Viewer' });
  });

  test('duplicate starts below the source with only grants you can give', () => {
    const draft = duplicateDraft(presets[3], presets, 100, (id) => id !== 'files.read', 'copy');
    expect(draft).toEqual({ name: 'Moderator copy', rank: 30, capabilities: [{ capability: 'status.view', scope: '*' }] });
    const again = duplicateDraft(presets[3], [...presets, role('x', 30, false)].map((entry) => (entry.id === 'x' ? { ...entry, name: 'Moderator copy' } : entry)), 100, () => true, 'copy');
    expect(again.name).toBe('Moderator copy 2');
  });

  test('names and places are checked before saving', () => {
    expect(roleProblems({ name: ' ', rank: 30 }, presets, null)).toEqual(['name-empty']);
    expect(roleProblems({ name: 'moderator', rank: 30 }, presets, null)).toEqual(['name-taken']);
    expect(roleProblems({ name: 'Helpers', rank: 80 }, presets, null)).toEqual(['no-place']);
    expect(roleProblems({ name: 'Helpers', rank: 30 }, presets, null)).toEqual([]);
  });

  test('pending count follows net name and ability changes', () => {
    const saved = role('helpers', 33, false, ['files.read', 'status.view']);
    const draft = (name, ...abilities) => ({ name, rank: saved.rank, capabilities: abilities.map((capability) => ({ capability, scope: '*' })) });
    expect(roleEditCount(saved, draft('Helpers ', 'status.view', 'files.read'))).toBe(0);
    expect(roleEditCount(saved, draft('Builders', 'status.view', 'files.delete'))).toBe(3);
    expect(roleEditCount(saved, draft('Helpers', 'files.read', 'status.view'))).toBe(0);
  });

  test('an edit sends only what changed', () => {
    const custom = role('helpers', 33, false, ['files.read']);
    expect(rolePatch(custom, { name: 'Helpers', rank: 33, capabilities: [{ capability: 'files.read', scope: '*' }] })).toBe(null);
    expect(rolePatch(custom, { name: 'Builders ', rank: 33, capabilities: [{ capability: 'files.read', scope: '*' }] })).toEqual({ name: 'Builders' });
    expect(rolePatch(custom, { name: 'Helpers', rank: 30, capabilities: [] })).toEqual({ rank: 30, capabilities: [] });
  });
});

describe('[roles] exceptions', () => {
  test('deny wins over the role and an allow adds to it', () => {
    const moderator = presets[3];
    expect(effectiveGrant(moderator, [], 'files.read')).toBe(true);
    expect(effectiveGrant(moderator, [{ capability: 'files.read', effect: 'deny' }], 'files.read')).toBe(false);
    expect(effectiveGrant(moderator, [{ capability: 'files.delete', effect: 'allow' }], 'files.delete')).toBe(true);
  });

  test('set, change and remove keep one entry per ability', () => {
    let list = setOverride([], 'files.read', 'deny');
    list = setOverride(list, 'files.read', 'allow');
    list = setOverride(list, 'status.view', 'deny');
    expect(list).toEqual([{ capability: 'files.read', effect: 'allow' }, { capability: 'status.view', effect: 'deny' }]);
    expect(setOverride(list, 'files.read', null)).toEqual([{ capability: 'status.view', effect: 'deny' }]);
  });

  test('exceptions group like the editor and keep abilities this launcher does not know', () => {
    const groups = exceptionGroups(catalog, [{ capability: 'files.delete', effect: 'deny' }, { capability: 'future.thing', effect: 'allow' }]);
    expect(groups.map((group) => [group.name, group.items.map((entry) => entry.id)])).toEqual([['Files', ['files.delete']], ['', ['future.thing']]]);
  });

  test('server refusals map to what the screen does next', () => {
    expect(roleFailure({ code: 'stale_target', reason: 'precondition_failed' })).toBe('changed');
    expect(roleFailure({ code: 'conflict', reason: 'role_in_use' })).toBe('in-use');
    expect(roleFailure({ code: 'forbidden', reason: 'management_forbidden' })).toBe('too-high');
    expect(roleFailure({ code: 'internal' })).toBe('other');
  });
});
