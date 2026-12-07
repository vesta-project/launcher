// DEMO (VES-242): the jar's data/ files by kind (tags, loot tables, advancements, worldgen), laid
// out like the pack viewer's file lists: a filterable list with the detail panel beside it.
// Tags and loot tables show their entries as item slots above the raw JSON.
import { For, Show, createMemo, createSignal, untrack } from 'solid-js';
import { TextField } from '@vesta/ui';
import { Icon } from '../../components/icon';
import { VirtualList } from '../../components/virtual-list';
import { createSearchQuery } from '../../components/search-query';
import { TextView } from '../pack-viewer-demo/code-view';
import { DetailPanel } from '../pack-viewer-demo/viewer';
import type { ContentIndex, ModSession } from './api';
import { ItemIcon } from './parts';

export interface DataRow { id: string; note: string; path: string }
export type DataKind = 'tags' | 'loot' | 'advancements' | 'worldgen';

export const dataKinds: Record<DataKind, { label: string; rows: (c: ContentIndex) => DataRow[] }> = {
  tags: { label: 'Tags', rows: (c) => c.tags.map((t) => ({ id: `#${t.id}`, note: `${t.registry} · ${t.values.length}${t.replace ? ' · replaces' : ''}`, path: t.path })) },
  loot: { label: 'Loot tables', rows: (c) => c.loot.map((l) => ({ id: l.id, note: `${l.kind || 'loot'} · ${l.drops.length} drop${l.drops.length === 1 ? '' : 's'}`, path: l.path })) },
  advancements: { label: 'Advancements', rows: (c) => c.advancements.map((a) => ({ id: a.id, note: a.kind, path: a.path })) },
  worldgen: { label: 'Worldgen', rows: (c) => c.worldgen.map((w) => ({ id: w.id, note: w.kind, path: w.path })) },
};

export function DataView(props: { session: ModSession; kind: DataKind; selected?: string; onSelect: (path?: string) => void; onItem: (id: string) => void }) {
  const rows = createMemo(() => dataKinds[props.kind].rows(props.session.report.content));
  const search = createSearchQuery(untrack(() => `mod-data:${props.kind}`));
  const shown = createMemo(() => { const q = search.applied().toLowerCase(); return q ? rows().filter((r) => r.id.toLowerCase().includes(q) || r.note.toLowerCase().includes(q)) : rows(); });
  const [scroller, setScroller] = createSignal<HTMLDivElement>();
  const row = () => rows().find((r) => r.path === props.selected);
  return (
    <div class="pv-browse" data-kind="list" data-open={row() ? '' : undefined}>
      <div class="pv-browse-main">
        <div class="pv-bar">
          <span class="pv-bar-title">{dataKinds[props.kind].label}</span>
          <span class="pv-bar-gap" />
          <TextField size="sm" class="pv-bar-search" placeholder="Search" value={search.text()} onChange={search.set} icon={<Icon name="icons/content/search" />} aria-label={`Search ${dataKinds[props.kind].label.toLowerCase()}`} />
          <span class="pv-count">{shown().length.toLocaleString()}</span>
        </div>
        <div class="pv-browse-body">
          <Show when={shown().length} fallback={<p class="pv-empty">Nothing here matches.</p>}>
            <div class="pv-scroll" ref={setScroller}>
              <VirtualList items={shown()} key={(r) => r.path} rowHeight={36} scrollElement={scroller()}>
                {(r) => (
                  <button type="button" class="pv-file-row md-data-row" title={r().path} data-selected={r().path === props.selected ? '' : undefined} onClick={() => props.onSelect(r().path)}>
                    <span class="pv-file-name">{r().id}</span>
                    <span class="pv-file-where">{r().note}</span>
                  </button>
                )}
              </VirtualList>
            </div>
          </Show>
        </div>
      </div>
      <Show when={row()}>
        {(r) => (
          <DetailPanel title={r().id} subtitle={r().path} subtitleTip={r().path} facts={<span>{r().note}</span>} onClose={() => props.onSelect(undefined)}>
            <Show when={r().path} keyed>{(path) => <DataFile session={props.session} path={path} onItem={props.onItem} />}</Show>
          </DetailPanel>
        )}
      </Show>
    </div>
  );
}

/** A data file in the code view; tags and loot tables also show their entries as slots. */
function DataFile(props: { session: ModSession; path: string; onItem: (id: string) => void }) {
  const tag = () => props.session.report.content.tags.find((t) => t.path === props.path);
  const loot = () => props.session.report.content.loot.find((l) => l.path === props.path);
  const ids = () => tag()?.values ?? loot()?.drops ?? [];
  return (
    <>
      <Show when={ids().length}>
        <h3 class="pv-heading md-first">{tag() ? 'Entries' : 'Drops'}</h3>
        <div class="md-slots">
          <For each={ids()}>
            {(id) => {
              const clean = id.replace(/\?$/, '');
              return clean.startsWith('#')
                ? <span class="pv-slot md-slot md-slot-tagged" title={`${id}: a tag`}><span class="md-slot-mark">#</span></span>
                : <button type="button" class="pv-slot md-slot" title={id} onClick={() => props.onItem(clean)}><ItemIcon session={props.session} id={clean} /></button>;
            }}
          </For>
        </div>
      </Show>
      <h3 class="pv-heading">File</h3>
      <div class="md-code"><TextView session={props.session.pack} path={props.path} size={0} /></div>
    </>
  );
}
