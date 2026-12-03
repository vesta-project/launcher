import { captureArtifact, expectNoSilentHolds } from '@solidjs/diagnostics';
import { render } from '@solidjs/web';
import { isTauri } from '@tauri-apps/api/core';
import { serverCommand } from '../src/features/servers/store';
import { RolesView, useRoleData } from '../src/pages/servers/tabs/access-roles';

/** Run from the Vite workbench with browser fixtures and a wide viewport. */
export async function runServerRoleSwitch() {
  if (isTauri()) throw new Error('Run the role switch check in the browser workbench');
  const snapshot = await serverCommand((client) => client.snapshot('fixture-survival'));
  const workspace = document.createElement('div');
  workspace.className = 'servers-workspace';
  workspace.style.cssText = 'position: fixed; inset: 0 auto auto 0; width: 900px';
  const host = document.createElement('div');
  host.dataset.vesta = 'instance-settings-scroll';
  workspace.append(host);
  document.body.append(workspace);
  const dispose = render(() => {
    const data = useRoleData(() => snapshot);
    return <RolesView snapshot={snapshot} data={data} />;
  }, host);
  const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  const waitFor = async <T,>(what: string, read: () => T | null | undefined): Promise<T> => {
    const deadline = performance.now() + 3000;
    while (performance.now() < deadline) {
      const value = read();
      if (value) return value;
      await frame();
    }
    throw new Error(`Role permissions fixture did not render ${what}. ${host.innerText.slice(0, 220)}`);
  };
  const pick = (id: string) => host.querySelector<HTMLButtonElement>(`[data-server-role="${id}"] [data-vesta="server-role-pick"]`);
  const editor = () => host.querySelector('[data-vesta="server-role-editor"]');
  const checkbox = () => editor()?.querySelector<HTMLInputElement>('input[type="checkbox"]');
  const name = () => editor()?.querySelector<HTMLInputElement>('[data-vesta="field-input"]');
  const title = () => host.querySelector('[data-vesta="server-role-detail-head"] h3')?.textContent;

  try {
    await waitFor('the role list', () => pick('maintainer'));
    await waitFor('the wide layout', () => host.querySelector('[data-vesta="server-roles-layout"][data-wide]'));
    pick('owner')!.click();
    const first = await waitFor('the permission checkbox', checkbox);
    const previousEditor = editor();
    const readOnlyList = host.querySelector<HTMLElement>('[data-vesta="server-role-abilities"][data-readonly]');
    if (!readOnlyList || readOnlyList.hidden || !first.closest('[hidden]')) throw new Error('Owner permissions should be read-only');

    const { artifact: unlock } = await captureArtifact(async () => {
      pick('administrator')!.click();
      await frame();
      if (title() !== 'Administrator' || !readOnlyList.isConnected) throw new Error('Switching read-only roles remounted the permissions list');
      pick('maintainer')!.click();
      await frame();
      if (title() !== 'Maintainer' || checkbox() !== first || first.closest('[hidden]') || !readOnlyList.hidden) {
        throw new Error('Switching from a locked role did not reveal the existing editor');
      }
    }, { scenario: 'unlock-role-permissions' });
    expectNoSilentHolds(unlock);

    const savedCheck = first.checked;
    const edited = await waitFor('an editable permission', () => editor()?.querySelector<HTMLInputElement>('input[type="checkbox"]:enabled'));
    const savedEdit = edited.checked;
    const label = document.getElementById(edited.getAttribute('aria-labelledby') ?? '');
    const description = document.getElementById(edited.getAttribute('aria-describedby') ?? '');
    if (!label?.textContent || !description?.textContent) throw new Error('The permission checkbox lost its accessible label or description');
    label.click();
    await frame();
    if (edited.checked === savedEdit) throw new Error('Fixture permission edit did not apply');

    const { artifact } = await captureArtifact(async () => {
      pick('moderator')!.click();
      await frame();
      if (title() !== 'Moderator' || name()?.value !== 'Moderator') throw new Error('Moderator did not replace Maintainer');
      if (editor() !== previousEditor || checkbox() !== first) throw new Error('Switching editable roles remounted the permission controls');
      pick('maintainer')!.click();
      await frame();
      if (checkbox() !== first || first.checked !== savedCheck || edited.checked !== savedEdit) throw new Error('A discarded draft leaked across roles');
    }, { scenario: 'switch-role-permissions' });
    expectNoSilentHolds(artifact);

    const closeButton = () => host.querySelector<HTMLButtonElement>('[data-role-close]');
    workspace.style.width = '580px';
    pick('owner')!.click();
    await frame();
    const lockedClose = closeButton()?.getBoundingClientRect();
    pick('maintainer')!.click();
    await frame();
    editor()?.querySelector<HTMLInputElement>('input[type="checkbox"]:enabled')?.click();
    await frame();
    const editableClose = closeButton()?.getBoundingClientRect();
    if (!lockedClose || !editableClose || lockedClose.x !== editableClose.x || lockedClose.y !== editableClose.y) {
      throw new Error(`Close moved when role actions changed (${lockedClose?.x}, ${lockedClose?.y}) → (${editableClose?.x}, ${editableClose?.y})`);
    }
    const hit = document.elementFromPoint(lockedClose.x + lockedClose.width / 2, lockedClose.y + lockedClose.height / 2);
    if (hit?.closest('[data-role-close]') !== closeButton()) throw new Error('Close is covered after switching roles');
    for (const [previous, next] of [['owner', 'maintainer'], ['maintainer', 'owner']]) {
      pick(previous)!.click();
      await frame();
      const close = closeButton();
      if (!close || close.disabled) throw new Error('Role panel Close is unavailable after switching roles');
      pick(next)!.click();
      close.click();
      await frame();
      if (editor()) throw new Error(`Role panel needed more than one click to close after switching to ${next}`);
    }

    workspace.style.width = '480px';
    await waitFor('the narrow layout', () => host.querySelector('[data-vesta="server-roles-layout"]:not([data-wide])'));
    const dialog = () => document.querySelector('[data-vesta="dialog"]:has([data-vesta="server-role-editor"])');
    for (const role of ['owner', 'maintainer']) {
      pick(role)!.click();
      const close = await waitFor('the role dialog Close button', () => dialog()?.querySelector<HTMLButtonElement>('[data-vesta="dialog-header"] button'));
      close.click();
      await frame();
      if (dialog()) throw new Error(`Role dialog needed more than one click to close for ${role}`);
    }
  } finally {
    dispose();
    workspace.remove();
  }
}
