// DEMO (VES-242): every mod in the instance. Indexed lazily (only when this tab opens), in
// small parallel batches so progress shows and the UI stays responsive; parsed jars stay
// cached in the backend, so reopening is instant until a jar changes on disk.
import { For, Show, createMemo, createSignal, onCleanup, onSettled } from 'solid-js';
import { Badge, Button, SegmentedControl, TextField } from '@vesta/ui';
import { Icon } from '../../components/icon';
import { VirtualList } from '../../components/virtual-list';
import { Notice } from '../../components/notice';
import { instanceIndex, instanceList, instanceReport, warningLabels, type InstanceReport, type ModRow } from './api';
import { fileSize, severityTone } from './parts';

type Section = 'mods' | 'namespaces' | 'duplicates' | 'warnings';
type SortKey = 'file' | 'items' | 'blocks' | 'recipes' | 'textures' | 'warnings' | 'size' | 'parse';
const BATCH = 16;

const warningCount = (m: ModRow) => Object.values(m.warnings).reduce((a, b) => a + b, 0);

export function InstanceView(props: { instanceId: number; loader?: string | null; onIndexed: () => void }) {
  const [progress, setProgress] = createSignal<{ done: number; total: number; cached: number }>();
  const [report, setReport] = createSignal<InstanceReport>();
  const [error, setError] = createSignal<string>();
  const [timings, setTimings] = createSignal<{ list: number; index: number; report: number; ipc: number; uiLongest: number }>();
  const [section, setSection] = createSignal<Section>('mods', { name: 'mod-instance:section' });
  let alive = true;
  onCleanup(() => { alive = false; });

  const run = async () => {
    setReport(undefined); setError(undefined);
    const started = performance.now();
    // Longest main-thread task while indexing, for the perf notes.
    let longest = 0;
    const observer = typeof PerformanceObserver !== 'undefined' ? new PerformanceObserver((list) => { for (const e of list.getEntries()) longest = Math.max(longest, e.duration); }) : undefined;
    try { observer?.observe({ type: 'longtask', buffered: false }); } catch { /* not supported */ }
    try {
      const jars = await instanceList(props.instanceId);
      const listed = performance.now();
      const todo = jars.filter((j) => !j.cached).map((j) => j.file);
      setProgress({ done: jars.length - todo.length, total: jars.length, cached: jars.length - todo.length });
      for (let i = 0; i < todo.length && alive; i += BATCH) {
        await instanceIndex(props.instanceId, todo.slice(i, i + BATCH));
        setProgress((p) => p && { ...p, done: p.done + Math.min(BATCH, todo.length - i) });
      }
      const indexed = performance.now();
      const r = await instanceReport(props.instanceId);
      if (!alive) return;
      setReport(r);
      props.onIndexed();
      const done = performance.now();
      setTimings({ list: Math.round(listed - started), index: Math.round(indexed - listed), report: Math.round(done - indexed), ipc: Math.round(done - started), uiLongest: Math.round(longest) });
    } catch (e) {
      setError(String(e));
    } finally { observer?.disconnect(); }
  };
  onSettled(() => { void run(); });

  const totals = () => report()?.totals ?? {};
  const stat = (key: string, label: string) => ({ key, label });
  const stats = [stat('mods', 'mods'), stat('nested jars', 'nested jars'), stat('items', 'items'), stat('blocks', 'blocks'), stat('recipes', 'recipes'), stat('tags', 'tags'), stat('loot tables', 'loot tables'), stat('textures', 'textures'), stat('models', 'models'), stat('lang entries', 'lang entries')];
  const collisions = createMemo(() => report()?.namespaces.filter((n) => n.owners.length > 1 && !n.expected) ?? []);
  const warningTotal = () => Object.values(report()?.warnings ?? {}).reduce((a, b) => a + b, 0);
  return (
    <div class="md-scroll md-instance">
      <Show when={!error()} fallback={<Notice tone="danger" details={error()}>The instance could not be scanned.</Notice>}>
        <Show when={report()} fallback={
          <div class="pv-pad">
            <p>{progress() ? `Reading ${progress()!.done} of ${progress()!.total} jars…` : 'Listing mods…'}</p>
            <div class="md-progress"><span style={{ 'inline-size': `${progress() ? (progress()!.done / Math.max(1, progress()!.total)) * 100 : 0}%` }} /></div>
            <p class="pv-muted">Each jar is read once and kept in memory; nothing is written.</p>
          </div>
        }>
          {(r) => (
            <>
              <div class="md-stat-row">
                <For each={stats}>{(s) => <span class="md-stat"><strong>{(totals()[s.key] ?? 0).toLocaleString()}</strong><span>{s.label}</span></span>}</For>
              </div>
              <p class="pv-muted md-timing">
                <Show when={timings()}>{(t) => <>Scanned in {t().ipc} ms ({progress()?.cached ?? 0} of {progress()?.total ?? 0} jars already cached; index {t().index} ms, report {t().report} ms; backend: {Object.entries(r().timings).map(([k, v]) => `${k} ${v}`).join(', ')}; longest UI task {t().uiLongest} ms). </>}</Show>
                <Show when={!r().vanillaChecked}>No client jar for this version, so vanilla references were not checked. </Show>
                <button type="button" class="md-link" onClick={() => void run()}>Rescan</button>
              </p>
              <div class="md-toolbar">
                <SegmentedControl size="sm" value={section()} onChange={(v) => setSection(v as Section)}
                  options={[
                    { value: 'mods', label: `Mods (${r().mods.length})` },
                    { value: 'namespaces', label: `Namespaces (${collisions().length} shared)` },
                    { value: 'duplicates', label: `Duplicates (${r().duplicates.length})` },
                    { value: 'warnings', label: `Warnings (${warningTotal().toLocaleString()})` },
                  ]} />
              </div>
              <Show when={section() === 'mods'}><ModsTable report={r()} /></Show>
              <Show when={section() === 'namespaces'}><Namespaces report={r()} /></Show>
              <Show when={section() === 'duplicates'}><Duplicates report={r()} /></Show>
              <Show when={section() === 'warnings'}><WarningsList report={r()} /></Show>
            </>
          )}
        </Show>
      </Show>
    </div>
  );
}

function ModsTable(props: { report: InstanceReport }) {
  const [sort, setSort] = createSignal<SortKey>('file');
  const [query, setQuery] = createSignal('');
  const [scroller, setScroller] = createSignal<HTMLDivElement>();
  const value = (m: ModRow, key: SortKey): number | string => {
    switch (key) {
      case 'file': return m.file.toLowerCase();
      case 'warnings': return warningCount(m);
      case 'size': return m.size;
      case 'parse': return m.parseMillis;
      default: return m.counts[key] ?? 0;
    }
  };
  const rows = createMemo(() => {
    const q = query().toLowerCase();
    const list = props.report.mods.filter((m) => !q || m.file.toLowerCase().includes(q) || m.ids.some((id) => id.includes(q)) || m.namespaces.some((n) => n.includes(q)));
    const key = sort();
    return [...list].sort((a, b) => {
      const x = value(a, key), y = value(b, key);
      return typeof x === 'string' ? x.localeCompare(y as string) : (y as number) - x;
    });
  });
  const columns: { key: SortKey; label: string }[] = [
    { key: 'file', label: 'Mod' }, { key: 'items', label: 'Items' }, { key: 'blocks', label: 'Blocks' }, { key: 'recipes', label: 'Recipes' },
    { key: 'textures', label: 'Textures' }, { key: 'warnings', label: 'Warnings' }, { key: 'size', label: 'Size' }, { key: 'parse', label: 'Parse ms' },
  ];
  return (
    <>
      <div class="md-toolbar">
        <TextField size="sm" placeholder="Filter by file, mod id or namespace" value={query()} onChange={setQuery} icon={<Icon name="icons/content/search" />} aria-label="Filter mods" />
      </div>
      <div class="md-mod-grid md-mod-head">
        <For each={columns}>{(c) => <button type="button" class="md-th" data-active={sort() === c.key ? '' : undefined} onClick={() => setSort(c.key)}>{c.label}</button>}</For>
      </div>
      <div class="pv-scroll md-mod-scroll" ref={setScroller}>
        <VirtualList items={rows()} key={(m) => m.file} rowHeight={44} scrollElement={scroller()}>
          {(m) => (
            <div class="md-mod-grid md-mod-row" data-disabled={!m().enabled ? '' : undefined} title={m().error ?? m().file}>
              <span class="md-mod-name">
                <span>{m().name ?? m().file}{m().version ? ` ${m().version}` : ''}{!m().enabled ? ' (disabled)' : ''}</span>
                <code>{m().ids.join(', ') || m().formats.join(', ') || 'no metadata'}{m().namespaces.length ? ` · ${m().namespaces.join(', ')}` : ''}{m().nested ? ` · ${m().nested} nested` : ''}</code>
              </span>
              <span class="num">{m().counts.items || ''}</span>
              <span class="num">{m().counts.blocks || ''}</span>
              <span class="num">{m().counts.recipes || ''}</span>
              <span class="num">{m().counts.textures || ''}</span>
              <span class="num">{warningCount(m()) ? <Badge size="sm" tone={m().warnings['unmet-dependency'] || m().warnings['version-mismatch'] || m().warnings['wrong-loader'] ? 'danger' : 'warning'}>{warningCount(m())}</Badge> : ''}</span>
              <span class="num pv-muted">{fileSize(m().size)}</span>
              <span class="num pv-muted">{m().parseMillis}</span>
            </div>
          )}
        </VirtualList>
      </div>
    </>
  );
}

function Namespaces(props: { report: InstanceReport }) {
  const shared = () => props.report.namespaces.filter((n) => n.owners.length > 1).sort((a, b) => Number(a.expected) - Number(b.expected) || b.owners.length - a.owners.length);
  return (
    <div class="pv-overview">
      <section class="pv-ov-section">
        <h3 class="pv-heading">Namespaces used by more than one mod</h3>
        <p class="pv-muted">Jar-in-jar copies of one library count once. Shared namespaces are normal for tags (c, minecraft) and add-ons; a different mod in someone else's namespace can mean it overrides their files.</p>
        <Show when={shared().length} fallback={<p class="pv-muted">None.</p>}>
          <div class="pv-ov-stack">
            <For each={shared()}>
              {(n) => (
                <span>
                  <code>{n.name}</code> <Show when={n.expected}><Badge size="sm">shared by design</Badge></Show>
                  <span class="pv-muted"> {n.owners.length} mods: {n.owners.join(', ')}</span>
                </span>
              )}
            </For>
          </div>
        </Show>
      </section>
      <section class="pv-ov-section">
        <h3 class="pv-heading">Same file in two mods ({props.report.fileCollisions.length} pairs)</h3>
        <p class="pv-muted">Files under assets/ or data/ that two mods both ship (tags, lang, sounds.json and atlases merge and are skipped). Which one wins depends on load order.</p>
        <Show when={props.report.fileCollisions.length} fallback={<p class="pv-muted">None.</p>}>
          <div class="pv-ov-stack">
            <For each={props.report.fileCollisions.slice(0, 80)}>
              {(c) => <details><summary><Badge size="sm" tone="warning">{c.count}</Badge> <code>{c.a}</code> and <code>{c.b}</code></summary><div class="pv-ov-stack md-indent"><For each={c.samples}>{(s) => <code>{s}</code>}</For></div></details>}
            </For>
          </div>
        </Show>
      </section>
      <section class="pv-ov-section">
        <h3 class="pv-heading">All namespaces ({props.report.namespaces.length})</h3>
        <p class="pv-muted md-wrap">{props.report.namespaces.map((n) => n.name).join(', ')}</p>
      </section>
    </div>
  );
}

const dupLabel = { duplicate: 'Installed twice', 'jij-clash': 'Bundled in several versions', 'jij-shadowed': 'Bundled copy differs from the installed one' } as const;

function Duplicates(props: { report: InstanceReport }) {
  const groups = () => (['duplicate', 'jij-shadowed', 'jij-clash'] as const).map((k) => ({ kind: k, items: props.report.duplicates.filter((d) => d.kind === k) })).filter((g) => g.items.length);
  return (
    <Show when={groups().length} fallback={<p class="pv-muted pv-pad">No mod id is provided twice.</p>}>
      <div class="pv-ov-stack">
        <p class="pv-muted">The loader keeps one copy of each id (Fabric picks the newest bundled version). "Installed twice" stops the game; the others are usually fine but explain odd behaviour.</p>
        <For each={groups()}>
          {(g) => (
            <section class="md-section">
              <h3 class="pv-heading"><Badge size="sm" tone={g.kind === 'duplicate' ? 'danger' : 'neutral'}>{g.items.length}</Badge> {dupLabel[g.kind]}</h3>
              <div class="pv-ov-stack">
                <For each={g.items}>
                  {(d) => (
                    <details>
                      <summary><code>{d.id}</code> <span class="pv-muted">{[...new Set(d.providers.map((p) => p.version ?? '?'))].join(', ')}</span></summary>
                      <div class="pv-ov-stack md-indent">
                        <For each={d.providers}>{(p) => <span><code>{p.version ?? '?'}</code> <span class="pv-muted">{p.file}{p.nested ? ` › ${p.nested.split('/').at(-1)}` : ''}</span></span>}</For>
                      </div>
                    </details>
                  )}
                </For>
              </div>
            </section>
          )}
        </For>
      </div>
    </Show>
  );
}

function WarningsList(props: { report: InstanceReport }) {
  const kinds = () => Object.entries(props.report.warnings).sort((a, b) => b[1] - a[1]);
  const [kind, setKind] = createSignal<string>();
  const current = () => kind() ?? kinds()[0]?.[0];
  const items = createMemo(() => props.report.warningList.filter(([, w]) => w.kind === current()));
  const [scroller, setScroller] = createSignal<HTMLDivElement>();
  return (
    <Show when={kinds().length} fallback={<p class="pv-muted pv-pad">No warnings.</p>}>
      <div class="pv-ov-inline md-types">
        <For each={kinds()}>{([k, n]) => <button type="button" class="md-typechip" data-selected={current() === k ? '' : undefined} onClick={() => setKind(k)}>{warningLabels[k] ?? k} <span class="pv-muted">{n.toLocaleString()}</span></button>}</For>
      </div>
      <Show when={items().length < (props.report.warnings[current() ?? ''] ?? 0)}><p class="pv-muted">Listing the first {items().length} (capped per mod).</p></Show>
      <div class="pv-scroll md-warn-scroll" ref={setScroller}>
        <VirtualList items={items()} key={(x) => `${x[0]}|${x[1].message}|${x[1].file ?? ''}`} rowHeight={40} scrollElement={scroller()}>
          {(x) => (
            <div class="md-warn-row" title={x()[1].file ?? ''}>
              <Badge size="sm" tone={severityTone(x()[1].severity)}>{x()[1].severity}</Badge>
              <span class="md-warn-text"><span>{x()[1].message}</span><code>{x()[0]}{x()[1].file ? ` · ${x()[1].file}` : ''}</code></span>
            </div>
          )}
        </VirtualList>
      </div>
      <Button size="sm" variant="ghost" onClick={() => setKind(undefined)}>Most common first</Button>
    </Show>
  );
}
