import { expect, test } from 'bun:test';
import { createActionKey, freshCreateForm, requestCreateAction, takeCreateAction, openInstallSource, takeInstallSource, openResourceInstall, takeResourceInstall } from '../src/pages/create/install-navigation';
import { closeImport, importRequest } from '../src/features/installation/import-request';

test('a new instance gets a fresh form each time, even when requested twice at the same route', () => {
  const keys = new Set([createActionKey()]);
  for (let i = 0; i < 2; i++) {
    requestCreateAction('new'); expect(keys.has(createActionKey())).toBe(false); keys.add(createActionKey());
    expect(takeCreateAction()).toBe('new'); expect(takeCreateAction()).toBeUndefined();
  }
});
test('importing opens the dialog over the current page instead of the install form', () => {
  const before = createActionKey();
  for (const action of ['methods', 'file', 'launchers']) {
    requestCreateAction(action);
    expect(importRequest()?.step).toBe(action);
    expect(takeCreateAction()).toBeUndefined();
  }
  expect(createActionKey()).toBe(before);
  closeImport(); expect(importRequest()).toBeNull();
});
test('a new blank instance discards an unconsumed archive/resource handoff', () => {
  openInstallSource({ kind: 'file', value: 'pack.mrpack' }); requestCreateAction('new');
  expect(takeInstallSource()).toBeUndefined(); expect(takeCreateAction()).toBe('new');
  openResourceInstall({ project: { id: 'example' }, kind: 'mod' }); requestCreateAction('new');
  expect(takeResourceInstall()).toBeUndefined(); expect(takeCreateAction()).toBe('new');
});
test('provider/archive handoffs replace an unconsumed menu request', () => {
  requestCreateAction('file'); const before = createActionKey();
  const source = { kind: 'file', value: 'pack.mrpack' }; openInstallSource(source);
  expect(createActionKey()).not.toBe(before); expect(takeCreateAction()).toBeUndefined(); expect(takeInstallSource()).toBe(source); expect(takeInstallSource()).toBeUndefined();
  requestCreateAction('launchers'); const resource = { project: { id: 'example' }, kind: 'mod' }; openResourceInstall(resource);
  expect(takeCreateAction()).toBeUndefined(); expect(takeResourceInstall()).toBe(resource);
});

test('a finished install leaves a blank form, so Create from the rail never reopens it', async () => {
  const before = createActionKey();
  freshCreateForm();
  expect(createActionKey()).not.toBe(before);
  // The form follows a created instance once, then steps aside whether or not it was still on Create.
  const page = await Bun.file(new URL('../src/pages/create/create-page.tsx', import.meta.url)).text();
  const effect = page.slice(page.indexOf("createEffect(() => ({ id: createdId()"), page.indexOf("{ name: 'installReturnToProgress' }"));
  expect(effect).toContain('if (!id || busy) return;');
  expect(effect).toContain('freshCreateForm();');
});

test('Cancel goes back and leaves a blank form; a server pack has no import button', async () => {
  const page = await Bun.file(new URL('../src/pages/create/create-page.tsx', import.meta.url)).text();
  expect(page).toContain("createEffect(() => cancelled() && route().page !== 'create', (left) => { if (left) freshCreateForm(); }");
  expect(page).toContain("goBack(serverId ? `/servers/${serverId}` : '/library')");
  expect(page).toContain('onClick={cancel}');
  // Hidden for a server's pack rather than shown disabled.
  expect(page).toContain('<Show when={!serverId}><div>');
  expect(page).not.toContain('disabled={locked() || !!serverId}');
});

test('the pack details link the provider name to the pack page in Browse', async () => {
  const details = await Bun.file(new URL('../src/pages/create/pack-details.tsx', import.meta.url)).text();
  expect(details).toContain('server ? [server.format, server.projectId] : [props.info.modpackPlatform, props.info.modpackId]');
  expect(details).toContain('data-vesta="install-pack-page"');
});
