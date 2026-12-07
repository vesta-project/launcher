// DEMO (VES-241): the instance's resource pack stack, read-only. The order comes from the
// instance's options.txt (top of the in-game list wins); for every assets/ path that more than
// one layer provides, shows which layer wins and what it hides, vanilla included.
import { For, Show, createMemo, createSignal, untrack } from 'solid-js';
import { Select, TextField } from '@vesta/ui';
import { Icon } from '../../components/icon';
import { VirtualList } from '../../components/virtual-list';
import { innerPath, type PackEntry, type PackSession, type StackPath, type StackReport } from './api';
import { useAfterPaint, useLoaded } from './use-loaded';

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
    <div class="pv-stack">
      <Show when={stack.error()}><p class="pv-error pv-pad">{stack.error()}</p></Show>
      <Show when={stack.value()} fallback={<Show when={!stack.error()}><p class="pv-empty">Reading the instance's packs</p></Show>}>
        {(report) => <StackBody session={props.session} report={report()} onOpen={props.onOpen} />}
      </Show>
    </div>
  );
}

const kindWords = { builtin: 'Built in', missing: 'Missing from the instance', pack: '', vanilla: '' } as const;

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
  const [filter, setFilter] = createSignal<Filter>(untrack(mine) >= 0 ? 'mine' : 'packs', { name: 'pack-stack:filter' });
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
  // The filter select mounts after the first paint (it is the costliest part of this section).
  const controls = useAfterPaint('pack-stack:controls');
  const name = (index: number) => props.report.layers[index]?.name ?? '?';
  return (
    <>
      <section class="pv-card pv-stack-pile">
        <h2 class="pv-card-title">Enabled packs</h2>
        <p class="pv-muted">Top wins. Each pack covers the ones below it, file by file.</p>
        <Show when={!props.report.thisEnabled}>
          <p class="pv-stack-off"><span class="pv-level-dot" data-level="partial" />This pack isn't enabled, so it changes nothing in game yet.</p>
        </Show>
        <ol class="pv-slabs">
          <For each={props.report.layers}>
            {(layer, index) => (
              <li class="pv-slab" data-kind={layer.kind} data-this={layer.thisPack ? '' : undefined} style={{ '--pv-depth': index() }}>
                <span class="pv-slab-rank">{layer.kind === 'vanilla' ? '' : index() + 1}</span>
                <span class="pv-slab-name">
                  <span>{layer.kind === 'vanilla' ? `Minecraft ${props.session.pack.minecraftVersion ?? ''}` : layer.name}</span>
                  <span class="pv-slab-note">
                    {[layer.thisPack ? 'This pack' : layer.kind === 'vanilla' ? "The game's own files" : layer.error ? '' : kindWords[layer.kind], layer.markedIncompatible ? 'Enabled despite the version warning' : '', layer.error ?? ''].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <span class="pv-count">{layer.kind === 'pack' ? `${layer.files.toLocaleString()} files` : layer.kind === 'vanilla' ? `${layer.files.toLocaleString()} covered` : ''}</span>
              </li>
            )}
          </For>
        </ol>
        <p class="pv-muted pv-stack-source">
          {props.report.optionsFound ? `From ${props.report.optionsPath.split(/[\\/]/).slice(-2).join('/')}` : 'No options.txt yet, so the game starts with its default packs'}, read in {props.report.millis} ms
        </p>
      </section>
      <section class="pv-card pv-stack-shared">
        <h2 class="pv-card-title">Files more than one pack has</h2>
        <div class="pv-figures">
          <Show when={mine() >= 0}>
            <button type="button" class="pv-figure" data-active={filter() === 'mine' ? '' : undefined} onClick={() => setFilter('mine')}>
              <span class="pv-figure-value" data-tone="accent">{counts().wins.toLocaleString()}</span><span>This pack wins</span>
            </button>
            <button type="button" class="pv-figure" data-active={filter() === 'mine' ? '' : undefined} onClick={() => setFilter('mine')}>
              <span class="pv-figure-value">{counts().hidden.toLocaleString()}</span><span>Covered by a pack above</span>
            </button>
          </Show>
          <button type="button" class="pv-figure" data-active={filter() === 'packs' ? '' : undefined} onClick={() => setFilter('packs')}>
            <span class="pv-figure-value" data-tone="subtle">{counts().packConflicts.toLocaleString()}</span><span>Between packs</span>
          </button>
        </div>
        <div class="pv-bar pv-bar-inset">
          <Show when={controls()} fallback={<span class="pv-stack-filter pv-bar-later" aria-hidden="true" />}>
            <Select size="sm" class="pv-stack-filter" aria-label="Which shared files" value={filter()} onChange={(v) => setFilter(v as Filter)}
              options={[
                ...(mine() >= 0 ? [{ value: 'mine', label: 'Involving this pack' }] : []),
                { value: 'packs', label: 'Between packs' },
                { value: 'all', label: 'Everything, vanilla too' },
              ]} />
          </Show>
          <span class="pv-bar-gap" />
          <TextField size="sm" class="pv-bar-search" placeholder="Search" value={query()} onChange={setQuery} aria-label="Search shared files" icon={<Icon name="icons/content/search" />} />
          <span class="pv-count">{rows().length.toLocaleString()}{props.report.sharedCount > props.report.shared.length ? ` of ${props.report.sharedCount.toLocaleString()}` : ''}</span>
        </div>
        <div class="pv-scroll pv-stack-list" ref={setScroller}>
          <Show when={rows().length} fallback={<p class="pv-empty">No shared files here.</p>}>
            <VirtualList items={rows()} key={(row) => row.path} rowHeight={36} scrollElement={scroller()}>
              {(row) => (
                <button type="button" class="pv-stack-row" title={row().path} disabled={!row().layers.includes(mine())}
                  onClick={() => props.onOpen(row().path)}>
                  <span class="pv-file-name">{row().path.split('/').at(-1)}</span>
                  <span class="pv-stack-winner" data-this={row().layers[0] === mine() ? '' : undefined}>{name(row().layers[0])}</span>
                  <span class="pv-file-where">over {row().layers.slice(1).map(name).join(', ')}{row().identical ? ', same file' : ''}</span>
                </button>
              )}
            </VirtualList>
          </Show>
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
    if (at === 0) return `Wins in game over ${names(shared.layers.slice(1))}${shared.identical ? ' (same file)' : ''}`;
    return `Covered in game by ${names(shared.layers.slice(0, at))}${at + 1 < shared.layers.length ? `; would win over ${names(shared.layers.slice(at + 1))}` : ''}`;
  };
  return <Show when={text()}><span class="pv-stack-line pv-muted">{text()}</span></Show>;
}
