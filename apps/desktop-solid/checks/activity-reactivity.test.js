import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { formatActivityText } from '../src/features/activity/activity-text';

async function storeHarness() {
  const built = await Bun.build({
    entrypoints: [fileURLToPath(new URL('../src/features/activity/activity-store.ts', import.meta.url))],
    target: 'bun', conditions: ['browser', 'development'],
    plugins: [{ name: 'activity-clock', setup(build) {
      build.onLoad({ filter: /activity-store\.ts$/ }, async ({ path }) => ({ loader: 'ts', contents: `
        import { flush, untrack } from 'solid-js';
        export { captureArtifact, expectNoDiagnostics } from '@solidjs/diagnostics';
        let now = 10000; let id = 0; const timers = new Map();
        const Date = { now: () => now };
        function setTimeout(fn, delay) { timers.set(++id, { fn, at: now + delay }); return id; }
        function clearTimeout(id) { timers.delete(id); }
        export function advance(ms) {
          const end = now + ms;
          while (true) {
            const due = [...timers].filter(([, timer]) => timer.at <= end).sort((a,b) => a[1].at-b[1].at)[0];
            if (!due) break;
            now = due[1].at; timers.delete(due[0]); due[1].fn(); flush();
          }
          now = end; flush();
        }
        export const snapshot = () => untrack(() => ({ rows: activities(), pill: pillState() }));
        export const timerCount = () => timers.size;
      ` + await Bun.file(path).text() }));
    } }],
  });
  if (!built.success) throw new AggregateError(built.logs);
  const dir = await mkdtemp(join(tmpdir(), 'vesta-activity-check-'));
  try {
    const path = join(dir, 'store.mjs');
    await Bun.write(path, built.outputs[0]);
    return await import(pathToFileURL(path).href);
  } finally { await rm(dir, { recursive: true, force: true }); }
}

test('reactive store coalesces deltas, preserves terminal transitions and wakes at visibility boundaries', async () => {
  const store = await storeHarness();
  const { artifact } = await store.captureArtifact(() => {
    store.receiveActivity({ id: 'install', title: 'Install', state: 'running', progress: 0 });
    store.advance(0);
    for (let i = 1; i <= 100; i++) store.receiveActivity({ id: 'install', progress: i / 100 }, true);
    expect(store.timerCount()).toBe(1);
    expect(store.snapshot().rows[0].progress).toBe(0);
    store.advance(99);
    expect(store.snapshot().rows[0].progress).toBe(0);
    store.advance(1);
    expect(store.snapshot().rows[0].progress).toBe(1);
    store.receiveActivity({ id: 'install', progress: 0.9 }, true);
    store.receiveActivity({ id: 'install', state: 'done' });
    store.advance(0);
    expect(store.snapshot().pill.state).toBe('success');
    store.advance(2499);
    expect(store.snapshot().pill.state).toBe('success');
    store.advance(1);
    expect(store.snapshot().pill.state).toBe('idle');
    expect(store.snapshot().rows).toHaveLength(1);
    store.receiveActivity({ id: 'ready', title: 'Pack', state: 'running', action: 'play', target: { instanceId: '7' } });
    store.receiveActivity({ id: 'ready', state: 'done' });
    store.advance(60_000);
    expect(store.snapshot().pill.state).toBe('ready');
    expect(store.timerCount()).toBe(0);
    store.setActivityRunningInstances(['unrelated']);
    store.advance(0);
    expect(store.snapshot().pill.state).toBe('ready');
    store.setActivityRunningInstances(['7', '8']);
    store.advance(0);
    expect(store.snapshot().pill.state).toBe('idle');
    // The running snapshot can arrive before the install completion.
    store.receiveActivity({ id: 'recovered', title: 'Recovered', state: 'done', action: 'play', target: { instanceId: '8' } });
    store.advance(0);
    expect(store.snapshot().rows.find((row) => row.id === 'recovered')?.played).toBe(true);
    expect(store.snapshot().pill.state).toBe('idle');
    // After the instance stops, a later install can wait again.
    store.setActivityRunningInstances([]);
    store.receiveActivity({ id: 'later', title: 'Later install', state: 'done', action: 'play', target: { instanceId: '8' } });
    store.advance(0);
    expect(store.snapshot().pill.state).toBe('ready');
    store.dismissActivity('later');
    store.advance(0);
    expect(store.snapshot().pill.state).toBe('idle');
    store.receiveActivity({ id: 'quiet', kind: 'background', title: 'Index', state: 'running' });
    store.advance(1499);
    expect(store.snapshot().pill.state).toBe('idle');
    // The store wakes at the quiet threshold, then shows the chore calmly.
    store.advance(1);
    expect(store.snapshot().pill).toMatchObject({ state: 'running', background: true });
    store.receiveActivity({ id: 'quiet', state: 'failed', error: 'offline' });
    store.advance(0);
    expect(store.snapshot().pill.state).toBe('failed');
    store.markSeen(['quiet']);
    store.advance(0);
    expect(store.snapshot().pill.state).toBe('idle');
    store.receiveActivity({ id: 'broken', title: 'Install', state: 'running' });
    store.receiveActivity({ id: 'broken', state: 'failed', error: 'offline' });
    store.advance(1_000_000);
    expect(store.snapshot().pill.state).toBe('failed');
    store.markSeen();
    store.advance(0);
    expect(store.snapshot().pill.state).toBe('idle');
    store.stopActivityTimers();
    expect(store.timerCount()).toBe(0);
  }, { scenario: 'activity-progress-and-timer-boundaries' });
  store.expectNoDiagnostics(artifact);
});

test('server operations without canonical titles do not halt reactive activity updates', async () => {
  const store = await storeHarness();
  const { artifact } = await store.captureArtifact(() => {
    const formatted = formatActivityText({ kind: 'task', name: 'Remote server operation' }, (key) => key, 'en');
    store.receiveActivity({ id: 'server:console', state: 'queued', ...formatted });
    store.advance(0);
    expect(store.snapshot().pill.state).toBe('running');
    store.receiveActivity({ id: 'server:console', state: 'running', title: undefined });
    store.advance(0);
    expect(store.snapshot().rows[0].title).toBe('Remote server operation');
    store.receiveActivity({ id: 'server:console', state: 'done' });
    store.advance(0);
    expect(store.snapshot().pill.state).toBe('success');
    // Later unrelated work still updates after the remote operation finishes.
    store.receiveActivity({ id: 'next', title: 'Next activity', state: 'running' });
    store.advance(0);
    expect(store.snapshot().pill.state).toBe('running');
    expect(store.snapshot().rows[0].title).toBe('Next activity');
    store.stopActivityTimers();
  }, { scenario: 'server-operation-title-compatibility' });
  store.expectNoDiagnostics(artifact);
});

test('a failed background chore offers Retry, which runs it again in place of the failure', async () => {
  const store = await storeHarness();
  let runs = 0;
  const run = () => store.runBackgroundActivity('Checking Java', async () => { runs += 1; throw new Error('offline'); },
    { failTitle: "Couldn't check Java", retry: () => void run().catch(() => undefined) });
  await run().catch(() => undefined);
  store.advance(0);
  const failed = store.snapshot().rows.find((row) => row.state === 'failed');
  expect(failed).toMatchObject({ retryable: true, failTitle: "Couldn't check Java" });
  expect(store.snapshot().pill).toMatchObject({ state: 'failed' });
  store.retryActivity(failed.id);
  await Promise.resolve();
  store.advance(0);
  expect(runs).toBe(2);
  // The old failure left; the new run's failure replaced it, so they never pile up.
  const rows = store.snapshot().rows.filter((row) => row.state === 'failed');
  expect(rows).toHaveLength(1);
  expect(rows[0].id).not.toBe(failed.id);
  // A chore without a retry offers none.
  await store.runBackgroundActivity('Refreshing', async () => { throw new Error('x'); }).catch(() => undefined);
  expect(store.snapshot().rows.find((row) => row.title === 'Refreshing')?.retryable).toBe(false);
});
