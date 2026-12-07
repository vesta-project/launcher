// DEMO (VES-242): recipes as crafting-book cards in the pack viewer's browse layout. Vanilla types
// (shaped, shapeless, the smelting family, stonecutting, smithing) are drawn with item slots.
// Modded types are read from common field names (inputs -> outputs, or a pattern grid) and named
// after the block that probably makes them; the rest say so. Every card opens its raw JSON.
import { For, Show, createMemo, createSignal, untrack } from 'solid-js';
import { Button, Select, TextField } from '@vesta/ui';
import { Icon } from '../../components/icon';
import { createSearchQuery } from '../../components/search-query';
import { TextView } from '../pack-viewer-demo/code-view';
import { DetailPanel } from '../pack-viewer-demo/viewer';
import { namesOf, shortId, type ModSession, type Product, type Recipe, type Tag } from './api';
import { ItemIcon, Slot } from './parts';

const families: { value: string; label: string }[] = [
  { value: 'all', label: 'All recipes' },
  { value: 'shaped', label: 'Shaped crafting' },
  { value: 'shapeless', label: 'Shapeless crafting' },
  { value: 'cooking', label: 'Smelting and cooking' },
  { value: 'stonecutting', label: 'Stonecutting' },
  { value: 'smithing', label: 'Smithing' },
  { value: 'machine', label: 'Mod workstations' },
  { value: 'special', label: 'Special (game code)' },
  { value: 'other', label: 'Unreadable modded types' },
];
/** Families whose type filter lists the modded types inside them. */
const typed = new Set(['machine', 'other', 'shaped']);
const vanilla = (kind: string) => !kind.includes(':') || kind.startsWith('minecraft:');
const PAGE = 120;

/** Recipe helpers shared with the items section. */
export function recipeContext(session: ModSession) {
  const tags = new Map<string, Tag>();
  for (const t of session.report.content.tags) if (t.registry === 'item') tags.set(t.id, t);
  return { tags, names: namesOf(session.report) };
}

export function RecipesView(props: { session: ModSession; onItem: (id: string) => void }) {
  const recipes = () => props.session.report.content.recipes;
  const ctx = untrack(() => recipeContext(props.session));
  const [family, setFamily] = createSignal('all', { name: 'mod-recipes:family' });
  const [type, setType] = createSignal('all', { name: 'mod-recipes:type' });
  const search = createSearchQuery('mod-recipes:query');
  const [limit, setLimit] = createSignal(PAGE, { name: 'mod-recipes:limit' });
  const [open, setOpen] = createSignal<Recipe | undefined>(undefined, { name: 'mod-recipes:open' });
  const counts = createMemo(() => {
    const c: Record<string, number> = {};
    for (const r of recipes()) c[r.family] = (c[r.family] ?? 0) + 1;
    return c;
  });
  const otherTypes = createMemo(() => {
    const c = new Map<string, number>();
    for (const r of recipes()) if (r.family === family() && typed.has(r.family)) c.set(r.kind || '(no type)', (c.get(r.kind || '(no type)') ?? 0) + 1);
    return [...c.entries()].sort((a, b) => b[1] - a[1]);
  });
  const shown = createMemo(() => {
    const q = search.applied().toLowerCase();
    return recipes().filter((r) => {
      if (family() !== 'all' && r.family !== family()) return false;
      if (typed.has(family()) && type() !== 'all' && (r.kind || '(no type)') !== type()) return false;
      if (!q) return true;
      const name = r.result ? ctx.names.get(r.result.id) ?? '' : '';
      return r.id.includes(q) || r.kind.includes(q) || name.toLowerCase().includes(q) || r.result?.id.includes(q) || r.slots.some((s) => s?.some((c) => c.includes(q)));
    });
  });
  return (
    <div class="pv-browse" data-kind="list" data-open={open() ? '' : undefined}>
      <div class="pv-browse-main">
        <div class="pv-bar">
          <Select size="sm" class="pv-bar-filter" aria-label="Recipe type" value={family()} onChange={(v) => { setFamily(v); setType('all'); setLimit(PAGE); }}
            options={families.filter((f) => f.value === 'all' || counts()[f.value]).map((f) => ({ value: f.value, label: `${f.label} · ${f.value === 'all' ? recipes().length : counts()[f.value]}` }))} />
          <Show when={typed.has(family()) && otherTypes().length > 1}>
            <Select size="sm" class="pv-bar-filter" aria-label="Recipe type" value={type()} onChange={(v) => { setType(v); setLimit(PAGE); }}
              options={[{ value: 'all', label: 'Every type' }, ...otherTypes().map(([kind, n]) => ({ value: kind, label: `${kind} · ${n}` }))]} />
          </Show>
          <span class="pv-bar-gap" />
          <TextField size="sm" class="pv-bar-search" placeholder="Search" value={search.text()} onChange={(v) => { search.set(v); setLimit(PAGE); }} icon={<Icon name="icons/content/search" />} aria-label="Search recipes, items or ingredients" />
          <span class="pv-count">{shown().length.toLocaleString()}</span>
        </div>
        <div class="pv-browse-body">
          <Show when={shown().length} fallback={<p class="pv-empty">{recipes().length ? 'Nothing here matches.' : 'This mod has no recipe files.'}</p>}>
            <div class="pv-scroll md-recipe-scroll">
              <div class="md-recipes">
                <For each={shown().slice(0, limit())}>
                  {(r) => <RecipeCard session={props.session} recipe={r} ctx={ctx} selected={open() === r} onItem={props.onItem} onOpen={() => setOpen(open() === r ? undefined : r)} />}
                </For>
              </div>
              <Show when={shown().length > limit()}>
                <div class="md-more"><Button size="sm" variant="ghost" onClick={() => setLimit(limit() + PAGE * 2)}>Show more ({(shown().length - limit()).toLocaleString()} left)</Button></div>
              </Show>
            </div>
          </Show>
        </div>
      </div>
      <Show when={open()} keyed>
        {(r) => (
          <DetailPanel title={r.id} subtitle={r.path} subtitleTip={r.path} facts={<><span>{r.kind || 'No type'}</span><Show when={r.wrapper}><span>Inside {r.wrapper}</span></Show></>} onClose={() => setOpen(undefined)}>
            <div class="md-code md-code-fill"><TextView session={props.session.pack} path={r.path} size={0} /></div>
          </DetailPanel>
        )}
      </Show>
    </div>
  );
}

const familyLabel: Record<Recipe['family'], string> = { shaped: 'Crafting', shapeless: 'Shapeless', cooking: '', stonecutting: 'Stonecutter', smithing: 'Smithing', special: 'Special', machine: '', other: '' };
const words = (id: string) => shortId(id).split(':').at(-1)!.split('/').at(-1)!.replace(/_/g, ' ');
const percent = (c: number) => `${c < 0.1 ? Math.round(c * 1000) / 10 : Math.round(c * 100)}%`;

export function RecipeCard(props: { session: ModSession; recipe: Recipe; ctx: ReturnType<typeof recipeContext>; selected?: boolean; onItem: (id: string) => void; onOpen?: () => void }) {
  const r = () => props.recipe;
  const modded = () => !vanilla(r().kind);
  const label = () => (modded() ? '' : familyLabel[r().family]) || words(r().kind) || 'No type';
  const wide = () => r().family === 'shaped' && Math.max(r().width, r().height) > 3;
  const columns = () => (r().family === 'shaped' ? Math.max(1, r().width) : r().family === 'shapeless' ? Math.min(3, Math.max(1, Math.ceil(Math.sqrt(r().slots.length)))) : r().family === 'machine' ? Math.min(4, Math.max(1, r().slots.length)) : r().slots.length || 1);
  const drawn = () => r().family !== 'other' && r().family !== 'special';
  const result = () => r().result;
  const time = () => r().cookingTime;
  const station = () => r().station;
  return (
    <div class="md-recipe" data-selected={props.selected ? '' : undefined} data-drawn={drawn() ? '' : undefined}>
      <div class="md-recipe-head">
        <Show when={station()}>
          {(id) => (
            <button type="button" class="md-recipe-station" title={`Probably made in ${id()} (a guess from the recipe type's name)`} onClick={() => props.onItem(id())}>
              <ItemIcon session={props.session} id={id()} size={16} />
            </button>
          )}
        </Show>
        <span class="md-recipe-kind" title={r().kind}>{label()}</span>
        <span class="md-recipe-id" title={r().path}>{r().id}</span>
        <Show when={props.onOpen}><button type="button" class="pv-link" onClick={() => props.onOpen?.()}>JSON</button></Show>
      </div>
      <div class="md-recipe-body" data-wide={wide() ? '' : undefined}>
        <Show when={drawn()} fallback={<span class="pv-muted md-recipe-note">{r().family === 'special' ? 'Made by game code; the file has no ingredients.' : `Can't read ${r().kind || 'this type'}: it doesn't list item inputs and outputs.`}</span>}>
          <Show when={r().tools.length}>
            <div class="md-slots md-recipe-tools" title="Needed but not used up">
              <For each={r().tools}>{(tool) => <Slot session={props.session} ingredient={tool} tags={props.ctx.tags} names={props.ctx.names} onItem={props.onItem} />}</For>
            </div>
          </Show>
          <div class="md-grid" data-wide={wide() ? '' : undefined} style={{ 'grid-template-columns': `repeat(${columns()}, var(--md-slot, 36px))` }}>
            <For each={r().slots}>{(slot) => <Slot session={props.session} ingredient={slot} tags={props.ctx.tags} names={props.ctx.names} onItem={props.onItem} />}</For>
            <For each={r().fluids}>{(f) => <FluidChip fluid={f} />}</For>
          </div>
        </Show>
        <Show when={result()} fallback={<Show when={drawn()}><Show when={r().extras.length} fallback={<span class="pv-error">No result</span>}><span class="md-arrow"><Icon name="icons/navigation/arrow-forward" size={16} /></span></Show></Show>}>
          {(res) => (
            <>
              <span class="md-arrow" title={time() ? `${time()! / 20} s` : undefined}><Icon name="icons/navigation/arrow-forward" size={16} /></span>
              <span class="md-out">
                <Slot session={props.session} ingredient={[res().id]} count={res().count} tags={props.ctx.tags} names={props.ctx.names} onItem={props.onItem} />
                <Show when={r().chance}>{(c) => <span class="md-chance">{percent(c())}</span>}</Show>
              </span>
              <Show when={!r().extras.length}><span class="md-recipe-name" title={res().id}>{props.ctx.names.get(res().id) ?? shortId(res().id)}</span></Show>
            </>
          )}
        </Show>
        <Show when={r().extras.length}>
          <div class="md-slots md-recipe-extras">
            <For each={r().extras}>
              {(p) => (
                <Show when={!p.fluid} fallback={<FluidChip fluid={p} />}>
                  <span class="md-out">
                    <Slot session={props.session} ingredient={[p.id]} count={p.count} tags={props.ctx.tags} names={props.ctx.names} onItem={props.onItem} />
                    <Show when={p.chance}>{(c) => <span class="md-chance">{percent(c())}</span>}</Show>
                  </span>
                </Show>
              )}
            </For>
          </div>
        </Show>
      </div>
      <Show when={r().family === 'cooking' || (r().family === 'machine' && (time() || r().experience)) || r().notes.length || r().group || r().conditional || r().error}>
        <div class="md-recipe-foot">
          <Show when={r().family === 'cooking'}><span>{shortId(r().kind).replace(/_/g, ' ')} · {(time() ?? 200) / 20} s{r().experience ? ` · ${r().experience} xp` : ''}</span></Show>
          <Show when={r().family === 'machine' && time()}><span>{time()! / 20} s</span></Show>
          <Show when={r().family === 'machine' && r().experience}><span>{r().experience} xp</span></Show>
          <For each={r().notes}>{(n) => <span>{n}</span>}</For>
          <Show when={r().group}><span>Group {r().group}</span></Show>
          <Show when={r().conditional}><span title={r().wrapper ? `Wrapped in ${r().wrapper}, which only loads it when its conditions pass` : 'Only loads when its conditions pass, usually when another mod is installed'}>Conditional</span></Show>
          <Show when={r().error}><span class="pv-error">{r().error}</span></Show>
        </div>
      </Show>
    </div>
  );
}

function FluidChip(props: { fluid: Product }) {
  const f = () => props.fluid;
  return (
    <span class="md-fluid" title={`${f().id}${f().amount ? `, ${f().amount} mB` : ''}${f().chance ? `, ${percent(f().chance!)} chance` : ''}`}>
      <span class="md-fluid-name">{words(f().id)}</span>
      <Show when={f().amount}><span class="md-fluid-amount">{f().amount! >= 1000 && f().amount! % 1000 === 0 ? `${f().amount! / 1000} B` : `${f().amount} mB`}</span></Show>
    </span>
  );
}
