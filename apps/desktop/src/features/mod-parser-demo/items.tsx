// DEMO (VES-242): the mod's items and blocks as the pack viewer's slot gallery. Picking one opens
// the detail panel beside it: its model (the pack viewer's 3D preview), the recipes that make
// and use it, the tags it is in (directly or through other tags) and what drops it.
import { For, Show, createMemo, createSignal, onSettled, untrack } from 'solid-js';
import { Select, SegmentedControl, TextField } from '@vesta/ui';
import { Icon } from '../../components/icon';
import { VirtualList } from '../../components/virtual-list';
import { createSearchQuery } from '../../components/search-query';
import { ModelView } from '../pack-viewer-demo/model-view';
import { TextView } from '../pack-viewer-demo/code-view';
import { DetailPanel } from '../pack-viewer-demo/viewer';
import { shortId, type ModSession, type Tag, type Thing } from './api';
import { ItemIcon } from './parts';
import { RecipeCard, recipeContext } from './recipes';

type Kind = 'all' | 'item' | 'block';
const BOX = 48;

export function ItemsView(props: { session: ModSession; selected?: string; onSelect: (id?: string) => void }) {
  const things = () => props.session.report.content.things;
  const search = createSearchQuery('mod-items:query');
  const [kind, setKind] = createSignal<Kind>('all', { name: 'mod-items:kind' });
  const shown = createMemo(() => {
    const q = search.applied().toLowerCase(), k = kind();
    if (k === 'all' && !q) return things();
    return things().filter((t) => (k === 'all' || t[k]) && (!q || t.id.includes(q) || t.name?.toLowerCase().includes(q)));
  });
  onSettled(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && props.selected) props.onSelect(undefined); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  return (
    <div class="pv-browse" data-kind="gallery" data-open={props.selected ? '' : undefined}>
      <div class="pv-browse-main">
        <div class="pv-bar">
          <span class="pv-bar-title">Items & blocks</span>
          <span class="pv-bar-gap" />
          <TextField size="sm" class="pv-bar-search" placeholder="Search" value={search.text()} onChange={search.set} icon={<Icon name="icons/content/search" />} aria-label="Search items and blocks" />
          <Select size="sm" class="pv-bar-filter" aria-label="Show" value={kind()} onChange={(v) => setKind(v as Kind)}
            options={[{ value: 'all', label: 'Items and blocks' }, { value: 'item', label: 'Items' }, { value: 'block', label: 'Blocks' }]} />
          <span class="pv-count">{shown().length.toLocaleString()}</span>
        </div>
        <div class="pv-browse-body">
          <Show when={shown().length} fallback={<p class="pv-empty">{things().length ? 'Nothing here matches.' : 'No items or blocks found in its assets or data.'}</p>}>
            <ItemGrid session={props.session} things={shown()} selected={props.selected} onOpen={props.onSelect} />
          </Show>
        </div>
      </div>
      <Show when={props.selected} keyed>
        {(id) => <ItemDetail session={props.session} id={id} onSelect={props.onSelect} />}
      </Show>
    </div>
  );
}

/** The pack viewer's texture gallery layout (.pv-grid, .pv-tile), with item icons in the slots. */
function ItemGrid(props: { session: ModSession; things: Thing[]; selected?: string; onOpen: (id: string) => void }) {
  const [scroller, setScroller] = createSignal<HTMLDivElement>();
  const [width, setWidth] = createSignal(0, { name: 'mod-items:width' });
  const attach = (el: HTMLDivElement) => { setWidth(el.clientWidth); setScroller(el); };
  onSettled(() => {
    const el = scroller();
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  });
  const columns = () => Math.max(1, Math.floor(((width() || 800) - 32 + 8) / (BOX + 16)));
  const rows = createMemo(() => {
    const cols = columns(), out: Thing[][] = [];
    for (let i = 0; i < props.things.length; i += cols) out.push(props.things.slice(i, i + cols));
    return out;
  });
  return (
    <div class="pv-grid" ref={attach} style={{ '--pv-box': `${BOX}px` }}>
      <VirtualList items={rows()} key={(row) => row[0].id} rowHeight={BOX + 36} scrollElement={scroller()}>
        {(row) => (
          <div class="pv-grid-row">
            <For each={row()}>
              {(t) => (
                <button type="button" class="pv-tile" title={t.name ? `${t.name}\n${t.id}` : t.id} data-selected={props.selected === t.id ? '' : undefined} onClick={() => props.onOpen(t.id)}>
                  <span class="pv-slot pv-tile-slot"><ItemIcon session={props.session} id={t.id} size={BOX} /></span>
                  <span class="pv-tile-name">{t.name ?? shortId(t.id).split(':').at(-1)}</span>
                </button>
              )}
            </For>
          </div>
        )}
      </VirtualList>
    </div>
  );
}

/** Tags containing `id`, directly or through tags that include those tags. */
function tagsContaining(tags: Tag[], id: string) {
  const byValue = new Map<string, Tag[]>();
  for (const t of tags) for (const v of t.values) {
    const key = v.replace(/\?$/, '');
    if (!byValue.has(key)) byValue.set(key, []);
    byValue.get(key)!.push(t);
  }
  const out = new Map<string, { tag: Tag; via?: string }>();
  const queue: { key: string; via?: string }[] = [{ key: id }];
  while (queue.length) {
    const { key, via } = queue.shift()!;
    for (const t of byValue.get(key) ?? []) {
      const k = `${t.registry}|${t.id}`;
      if (out.has(k)) continue;
      out.set(k, { tag: t, via });
      queue.push({ key: `#${t.id}`, via: via ?? `#${t.id}` });
    }
  }
  return [...out.values()];
}

function ItemDetail(props: { session: ModSession; id: string; onSelect: (id?: string) => void }) {
  const content = () => props.session.report.content;
  const thing = () => content().things.find((t) => t.id === props.id);
  // A panel lives for one open mod, so its lookups are built once.
  const ctx = untrack(() => recipeContext(props.session));
  const makes = createMemo(() => content().recipes.filter((r) => r.result?.id === props.id));
  const tags = createMemo(() => tagsContaining(content().tags, props.id));
  const uses = createMemo(() => {
    const via = new Set(tags().filter((t) => t.tag.registry === 'item').map((t) => `#${t.tag.id}`));
    return content().recipes.filter((r) => r.slots.some((s) => s?.some((c) => c === props.id || via.has(c))));
  });
  const loot = createMemo(() => content().loot.filter((l) => l.path === thing()?.loot || l.drops.includes(props.id)));
  const [view, setView] = createSignal<'block' | 'item'>('block', { name: 'mod-items:model-view' });
  const model = () => (view() === 'item' && thing()?.itemModel ? thing()!.itemModel! : thing()?.blockstate ?? thing()?.itemModel ?? undefined);
  const [lootPath, setLootPath] = createSignal<string | undefined>(undefined, { name: 'mod-items:loot' });
  const kind = () => [thing()?.item ? 'Item' : '', thing()?.block ? 'Block' : ''].filter(Boolean).join(' and ') || 'Not from this mod';
  return (
    <DetailPanel title={thing()?.name ?? ctx.names.get(props.id) ?? shortId(props.id)} subtitle={props.id} onClose={() => props.onSelect(undefined)}
      facts={<><span>{kind()}</span><Show when={thing()}><span>Seen in {thing()!.seen.join(', ')}</span></Show></>}>
      <Show when={model()} keyed fallback={<div class="md-item-hero"><span class="pv-slot md-hero-slot"><ItemIcon session={props.session} id={props.id} size={64} /></span><p class="pv-muted">{thing() ? 'No model or blockstate in this jar.' : 'Models are only previewed for this mod\'s own items.'}</p></div>}>
        {(path) => (
          <>
            <Show when={thing()?.blockstate && thing()?.itemModel}>
              <SegmentedControl size="sm" class="md-model-switch" value={view()} onChange={(v) => setView(v as 'block' | 'item')} options={[{ value: 'block', label: 'Block' }, { value: 'item', label: 'Item' }]} />
            </Show>
            <div class="md-model"><ModelView session={props.session.pack} path={path} /></div>
          </>
        )}
      </Show>
      <h3 class="pv-heading">Made by<span class="pv-count">{makes().length}</span></h3>
      <Show when={makes().length} fallback={<p class="pv-muted">No recipe in this mod makes it.</p>}>
        <div class="md-recipes md-recipes-narrow"><For each={makes()}>{(r) => <RecipeCard session={props.session} recipe={r} ctx={ctx} onItem={props.onSelect} />}</For></div>
      </Show>
      <h3 class="pv-heading">Used in<span class="pv-count">{uses().length}</span></h3>
      <Show when={uses().length} fallback={<p class="pv-muted">No recipe in this mod uses it.</p>}>
        <div class="md-recipes md-recipes-narrow"><For each={uses().slice(0, 24)}>{(r) => <RecipeCard session={props.session} recipe={r} ctx={ctx} onItem={props.onSelect} />}</For></div>
        <Show when={uses().length > 24}><p class="pv-muted">And {uses().length - 24} more.</p></Show>
      </Show>
      <h3 class="pv-heading">Tags<span class="pv-count">{tags().length}</span></h3>
      <Show when={tags().length} fallback={<p class="pv-muted">Not in any tag this mod defines.</p>}>
        <dl class="pv-facts">
          <For each={tags()}>{(t) => <div><dt><code>#{t.tag.id}</code></dt><dd class="pv-muted">{t.tag.registry}{t.via ? `, through ${t.via}` : ''}</dd></div>}</For>
        </dl>
      </Show>
      <h3 class="pv-heading">Dropped by<span class="pv-count">{loot().length}</span></h3>
      <Show when={loot().length} fallback={<p class="pv-muted">No loot table in this mod drops it.</p>}>
        <div class="pv-ranked">
          <For each={loot()}>
            {(l) => (
              <button type="button" class="pv-file-line" title={l.path} onClick={() => setLootPath(lootPath() === l.path ? undefined : l.path)}>
                <span class="pv-file-name">{l.id}</span>
                <span class="pv-file-where">{l.path === thing()?.loot ? 'block drops' : l.kind}</span>
                <span class="pv-file-size">{l.drops.length} drop{l.drops.length === 1 ? '' : 's'}</span>
              </button>
            )}
          </For>
        </div>
        <Show when={lootPath()} keyed>{(p) => <div class="md-code"><TextView session={props.session.pack} path={p} size={0} /></div>}</Show>
      </Show>
    </DetailPanel>
  );
}
