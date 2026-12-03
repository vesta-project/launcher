import { describe, expect, test } from 'bun:test';
import { createFixtureServers } from '../src/features/servers/fixtures';
import { IMAGE_PREVIEW_LIMIT, openMode } from '../src/features/servers/files-model';
import { autoWhitelistChoices, autoWhitelistSummary, sameRoleSet } from '../src/features/servers/auto-whitelist-model';
import { searchSettings, settingsSearchIndex } from '../src/features/servers/settings-search';
import { settingsSections } from '../src/features/servers/shell-model';
import { messageIds } from '../src/localization/messages';

const PNG = '\x89PNG\r\n\x1a\n';
const all = settingsSections.map((section) => section.id);
const echo = (id) => id;

describe('[branding] the game icon as a choice', () => {
  test('game icon is served and icon source round-trips', async () => {
    const api = createFixtureServers({ latencyMs: 0 });
    const game = await api.gameIcon('fixture-survival');
    expect(atob(game).startsWith(PNG)).toBe(true);
    const initial = await api.branding('fixture-survival');
    expect(initial.iconSource).toBe('launcher');
    const saved = await api.updateBranding('fixture-survival', { iconSource: 'game' }, initial.revision, 's1');
    expect(saved).toMatchObject({ iconSource: 'game', name: initial.name, revision: '1' });
    const back = await api.updateBranding('fixture-survival', { iconSource: 'launcher' }, saved.revision, 's2');
    expect(back.iconSource).toBe('launcher');
    await expect(api.updateBranding('fixture-survival', { iconSource: 'other' }, back.revision, 's3')).rejects.toMatchObject({ code: 'invalid_input' });
  });
});

describe('[access] auto whitelist by role', () => {
  test('fixture replaces the role list, checks the version and rejects unknown roles', async () => {
    const api = createFixtureServers({ latencyMs: 0 });
    const before = await api.accessSources('fixture-survival');
    expect(before.autoWhitelistRoles).toEqual(['owner', 'administrator']);
    const saved = await api.updateAutoWhitelistRoles('fixture-survival', ['moderator', 'moderator'], before.version, 'w1');
    expect(saved.autoWhitelistRoles).toEqual(['moderator']);
    await expect(api.updateAutoWhitelistRoles('fixture-survival', [], before.version, 'w2')).rejects.toMatchObject({ code: 'stale_target' });
    await expect(api.updateAutoWhitelistRoles('fixture-survival', ['nope'], saved.version, 'w3')).rejects.toMatchObject({ code: 'not_found' });
  });
  test('choices skip Public, sort by rank and keep saved roles the list no longer has', () => {
    const roles = [{ id: 'public', name: 'Public', rank: 1 }, { id: 'player', name: 'Player', rank: 5 }, { id: 'owner', name: 'Owner', rank: 100 }];
    expect(autoWhitelistChoices(roles, ['gone-role']).map((role) => role.id)).toEqual(['owner', 'player', 'gone-role']);
    expect(autoWhitelistChoices([], ['owner'])).toEqual([]);
    expect(autoWhitelistSummary([])).toBeNull();
    expect(autoWhitelistSummary(['Owner', 'Player'])).toBe('Owner, Player');
    expect(autoWhitelistSummary(['A', 'B', 'C', 'D'])).toBe('A, B +2');
    expect(sameRoleSet(['a', 'b'], ['b', 'a'])).toBe(true);
    expect(sameRoleSet(['a'], ['a', 'b'])).toBe(false);
  });
});

describe('[files] image preview', () => {
  test('pictures up to the limit open as images, others download', () => {
    expect(openMode('server-icon.png', { kind: 'file', size: '900' })).toBe('image');
    expect(openMode('shots/a.JPG', { kind: 'file', size: '900' })).toBe('image');
    expect(openMode('shots/a.webp', { kind: 'file', size: String(IMAGE_PREVIEW_LIMIT) })).toBe('image');
    expect(openMode('shots/a.gif', { kind: 'file', size: String(IMAGE_PREVIEW_LIMIT + 1) })).toBe('download');
    expect(openMode('favicon.ico', { kind: 'file', size: '900' })).toBe('download');
  });
  test('fixture serves a data URL and refuses oversized or non-image files', async () => {
    const api = createFixtureServers({ latencyMs: 0 });
    const url = await api.fileImagePreview('fixture-survival', 'screenshots/spawn-sunset.png');
    expect(url.startsWith('data:image/png;base64,')).toBe(true);
    expect(atob(url.slice('data:image/png;base64,'.length)).startsWith(PNG)).toBe(true);
    await expect(api.fileImagePreview('fixture-survival', 'screenshots/full-map-render.png')).rejects.toMatchObject({ code: 'unsupported' });
    await expect(api.fileImagePreview('fixture-survival', 'server.jar')).rejects.toMatchObject({ code: 'unsupported' });
  });
});

describe('[settings search] every section', () => {
  test('every indexed message id exists and ids are unique', () => {
    const known = new Set(messageIds);
    for (const entry of settingsSearchIndex) {
      expect(known.has(entry.label)).toBe(true);
      if (entry.help) expect(known.has(entry.help)).toBe(true);
    }
    expect(new Set(settingsSearchIndex.map((entry) => entry.id)).size).toBe(settingsSearchIndex.length);
  });
  test('finds rows outside server.properties, by label and description, only in visible sections', () => {
    const sections = (query, visible = all) => searchSettings(query, visible, echo).map((group) => group.section);
    expect(sections('servers.access.auto-whitelist')).toEqual(['access']);
    expect(sections('servers.presence.idle-help')).toEqual(['startup']);
    expect(sections('servers.backup-setup.retention')).toEqual(['backups']);
    expect(sections('servers.access.auto-whitelist', ['general'])).toEqual([]);
    // Property rows still match their file key.
    const motd = searchSettings('view-distance', all, echo);
    expect(motd.flatMap((group) => group.items).some((hit) => hit.propertyKey === 'view-distance')).toBe(true);
    expect(searchSettings('   ', all, echo)).toEqual([]);
  });
  test('section names are not hits, the sidebar already lists them', () => {
    const hits = searchSettings('servers.settings', all, echo).flatMap((group) => group.items);
    expect(hits.some((hit) => hit.label.startsWith('servers.settings.'))).toBe(false);
    expect(settingsSearchIndex.some((entry) => entry.id.startsWith('section:'))).toBe(false);
    // A panel heading worded exactly like its section is left out too.
    const named = (id) => (id === 'servers.startup.title' ? 'servers.settings.startup' : id);
    const startup = searchSettings('servers.settings.startup', all, named).flatMap((group) => group.items);
    expect(startup.some((hit) => hit.label === 'servers.startup.title')).toBe(false);
  });
});
