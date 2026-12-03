import { expect, test } from 'bun:test';
import { ActivityLedger, pillWorthy, selectPill, visibleTaskList } from '../src/features/activity/activity-model';
import { nextPlayOrder, playingEntries } from '../src/app/status/playing-model';

const task = (id, patch = {}) => ({ id, kind: 'task', title: id, state: 'running', startedAt: 0, cancellable: false, ...patch });

test('only real, user-visible work reaches the pill', () => {
  const kept = ['instance_install', 'modpack_install', 'modpack_update', 'modpack_export', 'resource_install', 'java_download',
    'launcher_import', 'instance_duplicate', 'instance_reset', 'instance_repair', 'world_transfer', 'drop_apply', 'task'];
  for (const kind of kept) expect(pillWorthy(task(kind, { kind }))).toBe(true);
  // Quick jobs confirm where they happen; routine background work never shows.
  expect(pillWorthy(task('delete', { kind: 'instance_delete' }))).toBe(false);
  for (const kind of ['import_resync', 'resource_enrichment', 'manifest_refresh', 'profile_sync']) {
    expect(pillWorthy(task(kind, { kind, visibility: 'background' }))).toBe(false);
  }
  expect(pillWorthy(task('java-check', { kind: 'background' }))).toBe(false);
});

test('quick jobs neither run nor flash in the pill, but their failures do', () => {
  const ledger = new ActivityLedger();
  ledger.upsert(task('delete', { kind: 'instance_delete' }), 0);
  expect(selectPill(ledger.rows, 0).state).toBe('idle');
  ledger.upsert({ id: 'delete', state: 'done' }, 100);
  expect(selectPill(ledger.rows, 101).state).toBe('idle');
  ledger.upsert({ id: 'delete', state: 'running' }, 200);
  ledger.upsert({ id: 'delete', state: 'failed', error: 'locked' }, 300);
  expect(selectPill(ledger.rows, 301).state).toBe('failed');
});

test('rows that arrive already finished are history, not a success moment', () => {
  const ledger = new ActivityLedger();
  ledger.upsert(task('restored', { state: 'done' }), 1000);
  expect(selectPill(ledger.rows, 1001).state).toBe('idle');
  expect(visibleTaskList(ledger.rows, 1001)).toEqual([]);
});

test('a republished finished Host job keeps its moment instead of flashing again', () => {
  const ledger = new ActivityLedger();
  ledger.upsert(task('server-add:h:1', { action: 'open' }), 0);
  ledger.upsert({ id: 'server-add:h:1', state: 'done', finishedAt: 1000 }, 1000);
  expect(selectPill(ledger.rows, 1001).state).toBe('success');
  ledger.upsert({ id: 'server-add:h:1', state: 'done', finishedAt: 9000 }, 9000);
  expect(ledger.rows[0].finishedAt).toBe(1000);
  expect(selectPill(ledger.rows, 9001).state).toBe('idle');
});

const entry = (id, kind, name = id) => ({ instance: { id, name, image: `${id}.png` }, state: { kind } });

test('playing entries list running instances, latest launch first', () => {
  const catalog = [entry('a', 'running'), entry('b', 'idle'), entry('c', 'running'), entry('d', 'warming')];
  let order = nextPlayOrder([], ['a']);
  order = nextPlayOrder(order, ['a', 'c']);
  expect(order).toEqual(['c', 'a']);
  expect(playingEntries(catalog, order)).toEqual([
    { id: 'c', name: 'c', image: 'c.png' },
    { id: 'a', name: 'a', image: 'a.png' },
  ]);
  // A stopped game drops out; one launched again leads.
  order = nextPlayOrder(order, ['c']);
  order = nextPlayOrder(order, ['c', 'a']);
  expect(order).toEqual(['a', 'c']);
  expect(playingEntries([entry('a', 'idle')], order)).toEqual([]);
});

test('a member of a library group is listed by its own name, whatever its group', () => {
  // Groups live in the library layout, not the catalog: a grouped member is still its own entry.
  const catalog = [{ instance: { id: 'm', name: 'Skyblock', image: undefined, group: 'Modded' }, state: { kind: 'running' } }];
  expect(playingEntries(catalog, ['m'])).toEqual([{ id: 'm', name: 'Skyblock', image: undefined }]);
});
