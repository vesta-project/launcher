import { render } from '@solidjs/web';
import { isTauri } from '@tauri-apps/api/core';
import { route } from '../src/app/router';
import { serverCommand } from '../src/features/servers/store';
import { FilesTab } from '../src/pages/servers/tabs/files-tab';
import '../src/pages/servers/servers.css';

type Point = { x: number; y: number };
type Pointer = (type: 'down' | 'move' | 'up', point: Point, add?: boolean) => Promise<void>;

/** Run in the browser workbench with a driver that dispatches real pointer input. */
export async function runFileMarquee(pointer: Pointer) {
  if (isTauri()) throw new Error('Run the file marquee check in the browser workbench');
  const snapshot = await serverCommand((client) => client.snapshot('fixture-survival'));
  const workspace = document.createElement('div');
  workspace.style.cssText = 'position: fixed; inset: 10px auto auto 10px; width: 780px; height: 360px; z-index: 100;';
  document.body.append(workspace);
  const dispose = render(() => <FilesTab snapshot={snapshot} />, workspace);
  const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  const rows = () => [...workspace.querySelectorAll<HTMLElement>('[data-file-name][aria-selected]')];
  const selected = () => rows().filter((row) => row.getAttribute('aria-selected') === 'true').map((row) => row.dataset.fileName);
  const assertSelection = (expected: HTMLElement[]) => {
    if (selected().join('|') !== expected.map((row) => row.dataset.fileName).join('|')) throw new Error(`Unexpected file selection: ${selected().join(', ')}`);
  };
  const point = (row: HTMLElement) => {
    const rect = row.getBoundingClientRect();
    return { x: Math.round(rect.left + rect.width / 3), y: Math.round(rect.top + rect.height / 2) };
  };

  try {
    const deadline = performance.now() + 3000;
    while (rows().length < 4 && performance.now() < deadline) await frame();
    const [first, second, third, fourth] = rows();
    if (!first || !second || !third || !fourth) throw new Error('Fixture file list did not load');
    const start = point(first), end = point(second);
    const originalRoute = route().item;
    await pointer('down', start);
    await pointer('move', end);
    await frame();
    assertSelection([first, second]);
    if (!workspace.querySelector('[data-vesta="server-file-marquee"]')) throw new Error('Missing drag selection box');
    await pointer('up', end);
    await frame();
    if (workspace.querySelector('[data-vesta="server-file-marquee"]') || route().item !== originalRoute || workspace.querySelector('[role="dialog"]')) {
      throw new Error('Releasing the drag opened a file or left the selection box behind');
    }
    assertSelection([first, second]);

    await pointer('down', point(fourth), true);
    await pointer('move', point(third), true);
    await pointer('up', point(third), true);
    await frame();
    assertSelection([first, second, third, fourth]);

    await pointer('down', start);
    await pointer('move', end);
    await frame();
    assertSelection([first, second]);
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    await pointer('up', end);
    await frame();
    assertSelection([first, second, third, fourth]);

    const pane = workspace.querySelector<HTMLElement>('.server-files-body')!;
    const edge = { x: start.x, y: Math.floor(pane.getBoundingClientRect().bottom - 4) };
    await pointer('down', start);
    await pointer('move', edge);
    const scrollDeadline = performance.now() + 1000;
    while (!pane.scrollTop && performance.now() < scrollDeadline) await frame();
    if (!pane.scrollTop) throw new Error('Dragging at the bottom did not scroll the file list');
    await pointer('up', edge);
    pane.scrollTop = 0;
    await frame();

    await pointer('down', point(first));
    await pointer('up', point(first));
    await frame();
    if (!first.hasAttribute('data-drop-folder') || route().item === originalRoute) throw new Error('An ordinary click should still open a folder');
  } finally {
    dispose();
    workspace.remove();
  }
}
