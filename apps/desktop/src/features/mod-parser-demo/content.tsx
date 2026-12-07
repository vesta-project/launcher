// DEMO (VES-242): what the jar adds under assets/ and data/. Textures, models, lang and sounds
// reuse the resource pack viewer's components through the jar's pack session.
import { For, Show, createMemo, createSignal } from 'solid-js';
import { Badge, IconButton, Select, TextField } from '@vesta/ui';
import { Icon } from '../../components/icon';
import { VirtualList } from '../../components/virtual-list';
import type { PackEntry } from '../pack-viewer-demo/api';
import { TextureDetail, TextureGrid } from '../pack-viewer-demo/textures';
import { ModelView } from '../pack-viewer-demo/model-view';
import { LangTable, SoundsView } from '../pack-viewer-demo/lang-sounds';
import { TextView } from '../pack-viewer-demo/code-view';
import type { ModSession } from './api';

type Section = 'summary' | 'textures' | 'models' | 'lang' | 'sounds' | 'tags' | 'loot' | 'advancements' | 'worldgen' | 'other';

interface Row { id: string; note?: string; path: string }

export function ContentView(props: { session: ModSession; onItem: (id: string) => void }) {
  const content = () => props.session.report.content;
  const entries = () => props.session.pack.pack.entries;
  const [section, setSection] = createSignal<Section>('summary', { name: 'mod-content:section' });
  const [file, setFile] = createSignal<string>();
  const assets = createMemo(() => {
    const by: Record<string, PackEntry[]> = { textures: [], models: [], lang: [], sounds: [] };
    for (const e of entries()) if (e.path.startsWith('assets/') && by[e.category]) by[e.category].push(e);
    return by;
  });
  const rows = createMemo<Record<string, Row[]>>(() => ({
    tags: content().tags.map((t) => ({ id: `#${t.id}`, note: `${t.registry} · ${t.values.length}${t.replace ? ' · replace' : ''}`, path: t.path })),
    loot: content().loot.map((l) => ({ id: l.id, note: `${l.kind || 'loot'} · ${l.drops.length} drop${l.drops.length === 1 ? '' : 's'}`, path: l.path })),
    advancements: content().advancements.map((a) => ({ id: a.id, note: a.kind, path: a.path })),
    worldgen: content().worldgen.map((w) => ({ id: w.id, note: w.kind, path: w.path })),
    models: assets().models.map((m) => ({ id: m.path.replace(/^assets\//, ''), path: m.path })),
  }));
  const nav: { id: Section; label: string; count: () => number }[] = [
    { id: 'summary', label: 'Summary', count: () => 0 },
    { id: 'textures', label: 'Textures', count: () => assets().textures.length },
    { id: 'models', label: 'Models & blockstates', count: () => assets().models.length },
    { id: 'lang', label: 'Languages', count: () => assets().lang.length },
    { id: 'sounds', label: 'Sounds', count: () => assets().sounds.length },
    { id: 'tags', label: 'Tags', count: () => content().tags.length },
    { id: 'loot', label: 'Loot tables', count: () => content().loot.length },
    { id: 'advancements', label: 'Advancements', count: () => content().advancements.length },
    { id: 'worldgen', label: 'Worldgen', count: () => content().worldgen.length },
  ];
  const pick = (s: Section) => { setSection(s); setFile(undefined); };
  const fileEntry = () => entries().find((e) => e.path === file());
  return (
    <div class="md-content">
      <nav class="md-content-nav">
        <For each={nav.filter((n) => n.id === 'summary' || n.count())}>
          {(n) => (
            <button type="button" class="pv-tree-row" data-selected={section() === n.id ? '' : undefined} onClick={() => pick(n.id)}>
              <span class="pv-tree-name">{n.label}</span><span class="pv-muted pv-tree-count">{n.count() || ''}</span>
            </button>
          )}
        </For>
      </nav>
      <div class="md-content-main">
        <Show when={file()} keyed fallback={
          <>
            <Show when={section() === 'summary'}><Summary session={props.session} onSection={pick} /></Show>
            <Show when={section() === 'textures'}><TextureGrid session={props.session.pack} entries={assets().textures} box={64} onOpen={setFile} /></Show>
            <Show when={section() === 'lang'}><LangPicker session={props.session} entries={assets().lang} /></Show>
            <Show when={section() === 'sounds'}><SoundsView session={props.session.pack} entries={assets().sounds} /></Show>
            <Show when={['models', 'tags', 'loot', 'advancements', 'worldgen'].includes(section())}>
              <RowList rows={rows()[section()] ?? []} onOpen={setFile} />
            </Show>
          </>
        }>
          {(path) => (
            <>
              <div class="pv-crumb">
                <IconButton size="sm" variant="ghost" label="Back" icon={<Icon name="icons/navigation/arrow-back" />} onClick={() => setFile(undefined)} />
                <code>{path}</code>
              </div>
              <Show when={path.endsWith('.png')} fallback={
                <Show when={/\/(models|blockstates|items)\//.test(path) && path.startsWith('assets/')} fallback={<DataFile session={props.session} path={path} onItem={props.onItem} />}>
                  <ModelView session={props.session.pack} path={path} />
                </Show>
              }>
                <Show when={fileEntry()}>{(e) => <TextureDetail session={props.session.pack} path={path} entry={e()} />}</Show>
              </Show>
            </>
          )}
        </Show>
      </div>
    </div>
  );
}

function Summary(props: { session: ModSession; onSection: (s: Section) => void }) {
  const content = () => props.session.report.content;
  const order = ['items', 'blocks', 'textures', 'models', 'blockstates', 'item definitions', 'lang entries', 'sound events', 'sound files', 'tags', 'loot tables', 'recipes', 'advancements', 'worldgen'];
  return (
    <div class="md-scroll">
      <div class="pv-overview">
        <section class="pv-ov-section">
          <h3 class="pv-heading">Counts</h3>
          <dl class="pv-ov-list">
            <For each={order.filter((k) => content().counts[k])}>{(k) => <><dt>{k[0].toUpperCase() + k.slice(1)}</dt><dd>{content().counts[k].toLocaleString()}</dd></>}</For>
            <For each={Object.entries(content().otherData)}>{([k, n]) => <><dt>data/{k}</dt><dd>{n.toLocaleString()}</dd></>}</For>
          </dl>
        </section>
        <section class="pv-ov-section">
          <h3 class="pv-heading">Namespaces</h3>
          <Show when={content().namespaces.length} fallback={<p class="pv-muted">No assets/ or data/ folders: this jar adds code only.</p>}>
            <table class="md-table">
              <thead><tr><th>Namespace</th><th class="num">assets/</th><th class="num">data/</th></tr></thead>
              <tbody><For each={content().namespaces}>{(n) => <tr><td><code>{n.name}</code></td><td class="num">{n.assets}</td><td class="num">{n.data}</td></tr>}</For></tbody>
            </table>
          </Show>
          <Show when={content().lang.languages.length}>
            <h3 class="pv-heading md-section">Languages ({content().lang.languages.length})</h3>
            <p class="pv-muted md-wrap">{content().lang.languages.join(', ')}</p>
          </Show>
          <Show when={content().worldgen.length}>
            <h3 class="pv-heading md-section">Worldgen by kind</h3>
            <div class="pv-ov-inline">
              <For each={Object.entries(content().worldgen.reduce<Record<string, number>>((a, w) => ({ ...a, [w.kind]: (a[w.kind] ?? 0) + 1 }), {}))}>
                {([k, n]) => <Badge size="sm">{n} {k}</Badge>}
              </For>
            </div>
          </Show>
          <Show when={content().invalid.length}>
            <h3 class="pv-heading md-section">Files that don't parse ({content().invalid.length})</h3>
            <div class="pv-ov-stack"><For each={content().invalid.slice(0, 50)}>{([p, e]) => <span title={e}><code>{p}</code> <span class="pv-error">{e}</span></span>}</For></div>
          </Show>
        </section>
      </div>
    </div>
  );
}

function RowList(props: { rows: Row[]; onOpen: (path: string) => void }) {
  const [scroller, setScroller] = createSignal<HTMLDivElement>();
  const [query, setQuery] = createSignal('');
  const filtered = createMemo(() => { const q = query().toLowerCase(); return q ? props.rows.filter((r) => r.id.toLowerCase().includes(q)) : props.rows; });
  return (
    <>
      <div class="md-toolbar">
        <TextField size="sm" placeholder="Filter" value={query()} onChange={setQuery} icon={<Icon name="icons/content/search" />} aria-label="Filter" />
        <span class="pv-muted">{filtered().length.toLocaleString()}</span>
      </div>
      <div class="pv-scroll" ref={setScroller}>
        <VirtualList items={filtered()} key={(r) => r.path} rowHeight={28} scrollElement={scroller()}>
          {(row) => (
            <button type="button" class="pv-ov-row md-row" title={row().path} onClick={() => props.onOpen(row().path)}>
              <code>{row().id}</code><span class="pv-muted">{row().note}</span>
            </button>
          )}
        </VirtualList>
      </div>
    </>
  );
}

function LangPicker(props: { session: ModSession; entries: PackEntry[] }) {
  const initial = () => (props.entries.find((e) => /\/en_us\.(json|lang)$/i.test(e.path)) ?? props.entries[0])?.path;
  const [path, setPath] = createSignal<string>();
  const current = () => path() ?? initial();
  return (
    <>
      <div class="md-toolbar">
        <Select size="sm" aria-label="Language file" value={current()} onChange={(v) => setPath(v)}
          options={props.entries.map((e) => ({ value: e.path, label: e.path.replace(/^assets\//, '') }))} />
      </div>
      <Show when={current()} keyed>{(p) => <LangTable session={props.session.pack} path={p} />}</Show>
    </>
  );
}

/** A data file in the code view; tags and loot tables also list their entries as items. */
function DataFile(props: { session: ModSession; path: string; onItem: (id: string) => void }) {
  const tag = () => props.session.report.content.tags.find((t) => t.path === props.path);
  const loot = () => props.session.report.content.loot.find((l) => l.path === props.path);
  const ids = () => tag()?.values ?? loot()?.drops ?? [];
  return (
    <div class="pv-detail">
      <Show when={ids().length}>
        <div class="pv-ov-inline md-ids">
          <span class="pv-muted">{tag() ? 'Entries' : 'Drops'}:</span>
          <For each={ids()}>{(id) => <button type="button" class="md-link md-chiplink" disabled={id.startsWith('#')} onClick={() => props.onItem(id.replace(/\?$/, ''))}>{id}</button>}</For>
        </div>
      </Show>
      <TextView session={props.session.pack} path={props.path} size={0} />
    </div>
  );
}
