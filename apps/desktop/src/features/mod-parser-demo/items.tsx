// DEMO (VES-242): searchable grid of the mod's items and blocks. Picking one shows its model
// (pack viewer 3D preview), the recipes that make and use it, the tags it is in (directly or
// through other tags) and the loot tables that drop it.
import { For, Show, createMemo, createSignal, onSettled } from 'solid-js';
import { Badge, SegmentedControl, TextField } from '@vesta/ui';
import { Icon } from '../../components/icon';
import { VirtualList } from '../../components/virtual-list';
import { ModelView } from '../pack-viewer-demo/model-view';
import { TextView } from '../pack-viewer-demo/code-view';
import { shortId, type ModSession, type Tag, type Thing } from './api';
import { ItemIcon } from './parts';
import { RecipeCard, recipeContext } from './recipes';

type Kind = 'all' | 'item' | 'block';
const TILE = 112;

export function ItemsView(props: { session: ModSession; selected?: string; onSelect: (id: string) => void }) {
  const things = () => props.session.report.content.things;
  const [query, setQuery] = createSignal('');
  const [kind, setKind] = createSignal<Kind>('all', { name: 'mod-items:kind' });
  const [scroller, setScroller] = createSignal<HTMLDivElement>();
  const [columns, setColumns] = createSignal(3);
  const filtered = createMemo(() => {
    const q = query().toLowerCase();
    return things().filter((t) => (kind() === 'all' || t[kind() as 'item' | 'block']) && (!q || t.id.includes(q) || t.name?.toLowerCase().includes(q)));
  });
  const rows = createMemo(() => {
    const out: Thing[][] = [];
    for (let i = 0; i < filtered().length; i += columns()) out.push(filtered().slice(i, i + columns()));
    return out;
  });
  // Measured on mount as well: a hidden window never fires ResizeObserver.
  onSettled(() => {
    const el = scroller();
    if (!el) return;
    const measure = () => setColumns(Math.max(1, Math.floor((el.clientWidth - 8) / TILE)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  });
  return (
    <div class="md-items">
      <div class="md-item-list">
        <div class="md-toolbar">
          <TextField size="sm" placeholder="Search items and blocks" value={query()} onChange={setQuery} icon={<Icon name="icons/content/search" />} aria-label="Search items and blocks" />
          <SegmentedControl size="sm" value={kind()} onChange={(v) => setKind(v as Kind)}
            options={[{ value: 'all', label: 'All' }, { value: 'item', label: 'Items' }, { value: 'block', label: 'Blocks' }]} />
        </div>
        <span class="pv-muted">{filtered().length.toLocaleString()} of {things().length.toLocaleString()} · inferred from lang keys, models, blockstates, loot tables, recipes and tags</span>
        <div class="pv-scroll" ref={setScroller}>
          <VirtualList items={rows()} key={(row) => row[0].id} rowHeight={TILE} scrollElement={scroller()}>
            {(row) => (
              <div class="md-tile-row" style={{ 'grid-template-columns': `repeat(${columns()}, ${TILE - 8}px)` }}>
                <For each={row()}>
                  {(t) => (
                    <button type="button" class="md-tile" data-selected={props.selected === t.id ? '' : undefined} title={t.id} onClick={() => props.onSelect(t.id)}>
                      <ItemIcon session={props.session} id={t.id} size={48} />
                      <span class="md-tile-name">{t.name ?? shortId(t.id).split(':').at(-1)}</span>
                    </button>
                  )}
                </For>
              </div>
            )}
          </VirtualList>
        </div>
      </div>
      <div class="md-item-detail">
        <Show when={props.selected} keyed fallback={<p class="pv-muted pv-pad">Pick an item or block.</p>}>
          {(id) => <ItemDetail session={props.session} id={id} onSelect={props.onSelect} />}
        </Show>
      </div>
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

function ItemDetail(props: { session: ModSession; id: string; onSelect: (id: string) => void }) {
  const content = () => props.session.report.content;
  const thing = () => content().things.find((t) => t.id === props.id);
  const ctx = recipeContext(props.session);
  const makes = createMemo(() => content().recipes.filter((r) => r.result?.id === props.id));
  const uses = createMemo(() => {
    const tags = new Set(tagsContaining(content().tags, props.id).filter((t) => t.tag.registry === 'item').map((t) => `#${t.tag.id}`));
    return content().recipes.filter((r) => r.slots.some((s) => s?.some((c) => c === props.id || tags.has(c))));
  });
  const tags = createMemo(() => tagsContaining(content().tags, props.id));
  const loot = createMemo(() => content().loot.filter((l) => l.path === thing()?.loot || l.drops.includes(props.id)));
  const [view, setView] = createSignal<'block' | 'item'>('block');
  const model = () => thing()?.blockstate ?? thing()?.itemModel ?? undefined;
  const [lootPath, setLootPath] = createSignal<string>();
  return (
    <>
      <header class="md-item-head">
        <ItemIcon session={props.session} id={props.id} size={48} />
        <div class="md-item-text">
          <strong>{thing()?.name ?? ctx.names.get(props.id) ?? shortId(props.id)}</strong>
          <code>{props.id}</code>
          <span class="pv-ov-inline">
            <Show when={thing()?.item}><Badge size="sm">item</Badge></Show>
            <Show when={thing()?.block}><Badge size="sm">block</Badge></Show>
            <Show when={!thing()}><Badge size="sm" tone="warning">not from this mod</Badge></Show>
            <Show when={thing()}><span class="pv-muted">seen in {thing()!.seen.join(', ')}</span></Show>
          </span>
        </div>
      </header>
      <Show when={model()} keyed fallback={<p class="pv-muted">{thing() ? 'No model or blockstate in this jar.' : 'Models are only previewed for this mod\'s own items.'}</p>}>
        {(path) => (
          <section>
            <h3 class="pv-heading md-card-title">
              <span>{path.includes('/blockstates/') ? 'Block' : 'Item'} model</span>
              <Show when={thing()?.blockstate && thing()?.itemModel}>
                <SegmentedControl size="sm" value={view()} onChange={(v) => setView(v as 'block' | 'item')} options={[{ value: 'block', label: 'Block' }, { value: 'item', label: 'Item' }]} />
              </Show>
            </h3>
            <Show when={view() === 'item' && thing()?.itemModel ? thing()!.itemModel! : path} keyed>
              {(p) => <ModelView session={props.session.pack} path={p} />}
            </Show>
          </section>
        )}
      </Show>
      <section>
        <h3 class="pv-heading">Made by ({makes().length})</h3>
        <Show when={makes().length} fallback={<p class="pv-muted">No recipe in this mod makes it.</p>}>
          <div class="md-recipes"><For each={makes()}>{(r) => <RecipeCard session={props.session} recipe={r} ctx={ctx} onItem={props.onSelect} />}</For></div>
        </Show>
      </section>
      <section>
        <h3 class="pv-heading">Used in ({uses().length})</h3>
        <Show when={uses().length} fallback={<p class="pv-muted">No recipe in this mod uses it.</p>}>
          <div class="md-recipes"><For each={uses().slice(0, 24)}>{(r) => <RecipeCard session={props.session} recipe={r} ctx={ctx} onItem={props.onSelect} />}</For></div>
          <Show when={uses().length > 24}><p class="pv-muted">…and {uses().length - 24} more.</p></Show>
        </Show>
      </section>
      <section>
        <h3 class="pv-heading">Tags ({tags().length})</h3>
        <Show when={tags().length} fallback={<p class="pv-muted">Not in any tag this mod defines.</p>}>
          <div class="pv-ov-stack">
            <For each={tags()}>{(t) => <span><code>#{t.tag.id}</code> <span class="pv-muted">{t.tag.registry}{t.via ? ` (through ${t.via})` : ''}</span></span>}</For>
          </div>
        </Show>
      </section>
      <section>
        <h3 class="pv-heading">Loot tables ({loot().length})</h3>
        <Show when={loot().length} fallback={<p class="pv-muted">No loot table in this mod drops it.</p>}>
          <div class="pv-ov-stack">
            <For each={loot()}>
              {(l) => (
                <button type="button" class="pv-ov-row" onClick={() => setLootPath(lootPath() === l.path ? undefined : l.path)}>
                  <code>{l.id}</code><span class="pv-muted">{l.path === thing()?.loot ? 'block drops' : l.kind} · {l.drops.map(shortId).join(', ')}</span>
                </button>
              )}
            </For>
          </div>
          <Show when={lootPath()} keyed>{(p) => <div class="md-loot-json"><TextView session={props.session.pack} path={p} size={0} /></div>}</Show>
        </Show>
      </section>
    </>
  );
}
