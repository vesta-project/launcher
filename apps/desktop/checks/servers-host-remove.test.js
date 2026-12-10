import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { attemptKeys, canRemoveFromMachine, removeProblem } from '../src/features/servers/host-remove';
import { createHostFixtures } from '../src/features/servers/host-fixtures';

const root = join(import.meta.dir, '..');
const source = (path) => readFileSync(join(root, path), 'utf8');

describe('[remove] a server from its Vesta Server', () => {
  test('only machine owners can remove', () => {
    expect(canRemoveFromMachine('primary_owner')).toBe(true);
    expect(canRemoveFromMachine('owner')).toBe(true);
    expect(canRemoveFromMachine('admin')).toBe(false);
    expect(canRemoveFromMachine(null)).toBe(false);
  });

  test('each refusal has its own short line, and not found means it is already gone', () => {
    expect(removeProblem({ code: 'server_busy', reason: 'server_busy' })).toBe('busy');
    expect(removeProblem({ code: 'conflict', reason: 'server_busy' })).toBe('busy');
    expect(removeProblem({ code: 'forbidden', reason: 'forbidden' })).toBe('forbidden');
    expect(removeProblem({ code: 'not_found' })).toBe('gone');
    expect(removeProblem({ code: 'unsupported' })).toBe('older');
    expect(removeProblem({ code: 'unreachable' })).toBe('other');
    const copy = source('src/localization/locales/en/servers.ftl').split('\n').filter((line) => line.startsWith('servers-host-remove-'));
    expect(copy.length).toBeGreaterThan(10);
    for (const line of copy) expect(line.slice(line.indexOf('=') + 1), line).not.toMatch(/\bagent\b| - | – | — |;|→|->/i);
  });

  test('one key per attempt: a retry reuses it, a changed purpose starts a new attempt', () => {
    let n = 0;
    const keys = attemptKeys(() => `k${++n}`);
    expect(keys.for('Lobby')).toBe('k1');
    expect(keys.for('Lobby')).toBe('k1');
    expect(keys.for('Lobby2')).toBe('k2');
    keys.reset();
    expect(keys.for('Lobby2')).toBe('k3');
  });

  test('the preview machine removes with a revision, can be busy or older, and repeats a receipt', async () => {
    const api = createHostFixtures({ hosts: 'servers' });
    const [host] = await api.list();
    const receipt = await api.removeServerV1(host.id, 'srv-lobby', 'b');
    expect(receipt).toMatchObject({ serverId: 'srv-lobby', removalId: 'srv-lobby' });
    expect(receipt.revision).toMatch(/^[0-9a-f]{32}$/);
    expect(Date.parse(receipt.purgeAfter) - Date.parse(receipt.removedAt)).toBe(7 * 86_400_000);
    expect(await api.removeServerV1(host.id, 'srv-lobby', 'b')).toEqual(receipt);

    const busy = createHostFixtures({ hosts: 'servers', remove: 'busy' });
    const [busyHost] = await busy.list();
    await expect(busy.removeServerV1(busyHost.id, 'srv-lobby', 'c')).rejects.toMatchObject({ reason: 'server_busy' });
    // Removal is offered only where the machine speaks API v1 removal; an older machine doesn't.
    expect((await api.info(host.id)).capabilities).toContain('removed-servers-v1');
    const old = createHostFixtures({ hosts: 'servers', remove: 'old' });
    const [oldHost] = await old.list();
    expect((await old.info(oldHost.id)).capabilities).not.toContain('removed-servers-v1');
  });

  test('the menu and Settings > General offer it, and native builds the body itself', () => {
    expect(source('src/pages/servers/server-header.tsx')).toContain('<HostRemoveDialog');
    expect(source('src/pages/servers/tabs/server-profile.tsx')).toContain('<HostRemoveRow');
    const native = source('src/features/servers/native-hosts.ts');
    expect(native).toContain("'server_remove_v1'");
    // The typed-name actions are gone from the page's side too.
    expect(native).not.toContain("'server_remove'");
    expect(native).not.toContain('confirmName');
    const rust = source('../../crates/vesta-launcher/src/commands/hosts.rs');
    // The old /v1/host/servers routes are gone; only the v1 paths remain.
    expect(rust).not.toContain('format!("/servers/{}", id()?)');
    expect(rust).not.toContain('remove_body(');
    expect(rust).not.toMatch(/\bServer(Remove|Restore|Purge)\b|\bServersRemoved\b/);
    expect(rust).toContain('format!("/v1/servers/{}", id()?)');
  });

  test('removing runs at once with Undo, without a dialog or a typed name', () => {
    const dialog = source('src/pages/servers/host-remove-dialog.tsx');
    expect(dialog).not.toContain('<Dialog');
    expect(dialog).not.toContain('TextField');
    expect(dialog).toContain('removeHostServerV1(current.hostId, current.serverId');
    expect(dialog).toContain('restoreHostServerV1(current.hostId, current.serverId, receipt.revision');
    expect(source('src/features/servers/hosts-store.ts')).toContain("includes('removed-servers-v1')");
    const rust = source('../../crates/vesta-launcher/src/commands/hosts.rs');
    // Always soft, no body; Delete for good sends the removal's revision.
    expect(rust).toContain('ServerRemoveV1 => ("DELETE", format!("/v1/servers/{}", id()?), None, None)');
    expect(rust).toContain('Some(etag(revision.as_deref())?)');
  });
});
