// DEMO (VES-241): the instance's resource pack stack, read-only. The order comes from the
// instance's options.txt (top of the in-game list wins); for every assets/ path that more than
// one layer provides, shows which layer wins and what it hides, vanilla included.
import { For, Show, createMemo, createSignal } from 'solid-js';
import { Badge, Select, TextField } from '@vesta/ui';
import { VirtualList } from '../../components/virtual-list';
import { innerPath, type PackEntry, type PackSession, type StackPath, type StackReport } from './api';
import { useLoaded } from './use-loaded';

const lookups = new WeakMap<StackReport, Map<string, StackPath>>();
/** path -> shared entry, built once per report. */
export function stackLookup(report: StackReport) {
  let map = lookups.get(report);
  if (!map) { map = new Map(report.shared.map((s) => [s.path, s])); lookups.set(report, map); }
  return map;
}

const thisIndex = (report: StackReport) => report.layers.findIndex((l) => l.thisPack);

type Filter = 'mine' | 'packs' | 'all';

export function StackView(props: { session: PackSession; onOpen: (path: string) => void }) {
  const stack = useLoaded(() => String(props.session.pack.session), () => props.session.stack(), 'pack-stack:report');
  return (
    <div class="pv-stack pv-scroll-y">
      <Show when={stack.error()}><p class="pv-error">{stack.error()}</p></Show>
      <Show when={stack.value()} fallback={<Show when={!stack.error()}><p class="pv-muted pv-pad">Reading the instance's packs…</p></Show>}>
        {(report) => <StackBody session={props.session} report={report()} onOpen={props.onOpen} />}
      </Show>
    </div>
  );
}

function StackBody(props: { session: PackSession; report: StackReport; onOpen: (path: string) => void }) {
  const mine = () => thisIndex(props.report);
  const counts = createMemo(() => {
    const me = mine();
    let wins = 0, hidden = 0, overVanilla = 0, packConflicts = 0;
    const vanilla = props.report.layers.length - 1;
    for (const s of props.report.shared) {
      const packs = s.layers.filter((l) => l !== vanilla).length;
      if (packs > 1) packConflicts++;
      if (me < 0 || !s.layers.includes(me)) continue;
      if (s.layers[0] === me) { wins++; if (s.layers.includes(vanilla) && !s.identical) overVanilla++; } else hidden++;
    }
    return { wins, hidden, overVanilla, packConflicts };
  });
  const [filter, setFilter] = createSignal<Filter>('mine', { name: 'pack-stack:filter' });
  const [query, setQuery] = createSignal('', { name: 'pack-stack:query' });
  const rows = createMemo(() => {
    const me = mine();
    const vanilla = props.report.layers.length - 1;
    const q = query().toLowerCase();
    return props.report.shared.filter((s) => {
      if (filter() === 'mine' && (me < 0 || !s.layers.includes(me))) return false;
      if (filter() === 'packs' && s.layers.filter((l) => l !== vanilla).length < 2) return false;
      return !q || s.path.toLowerCase().includes(q);
    });
  });
  const [scroller, setScroller] = createSignal<HTMLDivElement>();
  const name = (index: number) => props.report.layers[index]?.name ?? '?';
  return (
    <>
      <section class="pv-ov-section">
        <h3 class="pv-heading">Enabled packs, top wins</h3>
        <p class="pv-muted">
          {props.report.optionsFound
            ? `From ${props.report.optionsPath}.`
            : `No options.txt at ${props.report.optionsPath}, so the game starts with its default packs.`}
          {' '}Read in {props.report.millis} ms.
        </p>
        <Show when={!props.report.thisEnabled}>
          <p class="pv-muted"><Badge size="sm" tone="warning">Not enabled</Badge> This pack isn't in the instance's enabled list, so it changes nothing in game right now.</p>
        </Show>
        <ol class="pv-stack-layers">
          <For each={props.report.layers}>
            {(layer, index) => (
              <li class="pv-stack-layer" data-this={layer.thisPack ? '' : undefined}>
                <span class="pv-muted">{index() + 1}</span>
                <span>{layer.name}</span>
                <Show when={layer.thisPack}><Badge size="sm" tone="accent">this pack</Badge></Show>
                <Show when={layer.kind === 'builtin'}><Badge size="sm">built-in</Badge></Show>
                <Show when={layer.kind === 'missing'}><Badge size="sm" tone="danger">missing</Badge></Show>
                <Show when={layer.markedIncompatible}><Badge size="sm" tone="warning">incompatible, enabled anyway</Badge></Show>
                <span class="pv-muted">{layer.kind === 'pack' ? `${layer.files.toLocaleString()} asset files` : layer.kind === 'vanilla' ? `${layer.files.toLocaleString()} overlapped` : layer.error ?? ''}</span>
              </li>
            )}
          </For>
        </ol>
      </section>
      <section class="pv-ov-section">
        <h3 class="pv-heading">Shared files</h3>
        <dl class="pv-ov-list">
          <Show when={mine() >= 0}>
            <dt>This pack wins</dt><dd>{counts().wins.toLocaleString()} shared file{counts().wins === 1 ? '' : 's'} ({counts().overVanilla.toLocaleString()} different from vanilla)</dd>
            <dt>Hidden by packs above</dt><dd>{counts().hidden.toLocaleString()} file{counts().hidden === 1 ? '' : 's'}</dd>
          </Show>
          <dt>Pack-vs-pack conflicts</dt><dd>{counts().packConflicts.toLocaleString()} paths in two or more packs</dd>
          <dt>Shared paths</dt><dd>{props.report.sharedCount.toLocaleString()}{props.report.sharedCount > props.report.shared.length ? ` (first ${props.report.shared.length.toLocaleString()} listed)` : ''}</dd>
        </dl>
        <div class="pv-toolbar">
          <Select size="sm" aria-label="Which shared files" value={filter()} onChange={(v) => setFilter(v as Filter)}
            options={[
              ...(mine() >= 0 ? [{ value: 'mine', label: 'Involving this pack' }] : []),
              { value: 'packs', label: 'Between packs (vanilla aside)' },
              { value: 'all', label: 'Everything shared, vanilla included' },
            ]} />
          <TextField size="sm" placeholder="Filter paths" value={query()} onChange={setQuery} aria-label="Filter paths" />
          <span class="pv-muted">{rows().length.toLocaleString()} paths</span>
        </div>
        <div class="pv-scroll pv-stack-list" ref={setScroller}>
          <VirtualList items={rows()} key={(row) => row.path} rowHeight={26} scrollElement={scroller()}>
            {(row) => (
              <button type="button" class="pv-stack-row" title={row().path} disabled={!row().layers.includes(mine())}
                onClick={() => props.onOpen(row().path)}>
                <code>{row().path.replace(/^assets\//, '')}</code>
                <span data-this={row().layers[0] === mine() ? '' : undefined}>{name(row().layers[0])}</span>
                <span class="pv-muted">over {row().layers.slice(1).map(name).join(', ')}{row().identical ? ' · identical copies' : ''}</span>
              </button>
            )}
          </VirtualList>
        </div>
      </section>
    </>
  );
}

/** One line for the file view: who wins this file in the instance, and what it hides. */
export function StackLine(props: { session: PackSession; entry: PackEntry }) {
  const stack = useLoaded(() => String(props.session.pack.session), () => props.session.stack(), 'pack-stack:line');
  const text = () => {
    const report = stack.value();
    if (!report) return undefined;
    const me = thisIndex(report);
    const path = innerPath(props.entry);
    if (!path.startsWith('assets/')) return undefined;
    if (me < 0) return 'Not enabled for this instance';
    const shared = stackLookup(report).get(path);
    if (!shared) return 'Only this pack has this file';
    const names = (list: number[]) => list.map((i) => report.layers[i].name).join(', ');
    const at = shared.layers.indexOf(me);
    if (at === 0) return `Wins in game over ${names(shared.layers.slice(1))}${shared.identical ? ' (identical copies)' : ''}`;
    return `Hidden in game by ${names(shared.layers.slice(0, at))}${at + 1 < shared.layers.length ? `; would win over ${names(shared.layers.slice(at + 1))}` : ''}`;
  };
  return <Show when={text()}><span class="pv-stack-line pv-muted">{text()}</span></Show>;
}
