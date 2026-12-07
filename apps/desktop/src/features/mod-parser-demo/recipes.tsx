// DEMO (VES-242): recipes as crafting-book style cards. Vanilla types (shaped, shapeless,
// smelting family, stonecutting, smithing) are drawn; modded and unknown types are listed with
// their raw JSON in the pack viewer's code view.
import { For, Show, createMemo, createSignal } from 'solid-js';
import { Badge, Button, IconButton, Select, TextField } from '@vesta/ui';
import { Icon } from '../../components/icon';
import { TextView } from '../pack-viewer-demo/code-view';
import { namesOf, shortId, type ModSession, type Recipe, type Tag } from './api';
import { Slot } from './parts';

const families: { value: string; label: string }[] = [
  { value: 'all', label: 'All types' },
  { value: 'shaped', label: 'Shaped crafting' },
  { value: 'shapeless', label: 'Shapeless crafting' },
  { value: 'cooking', label: 'Smelting, blasting, smoking, campfire' },
  { value: 'stonecutting', label: 'Stonecutting' },
  { value: 'smithing', label: 'Smithing' },
  { value: 'special', label: 'Special (game code)' },
  { value: 'other', label: 'Modded or unknown types' },
];
const PAGE = 120;

/** Recipe helpers shared with the items tab. */
export function recipeContext(session: ModSession) {
  const tags = new Map<string, Tag>();
  for (const t of session.report.content.tags) if (t.registry === 'item') tags.set(t.id, t);
  return { tags, names: namesOf(session.report) };
}

export function RecipesView(props: { session: ModSession; onItem: (id: string) => void }) {
  const recipes = () => props.session.report.content.recipes;
  const ctx = recipeContext(props.session);
  const [family, setFamily] = createSignal('all', { name: 'mod-recipes:family' });
  const [type, setType] = createSignal<string>();
  const [query, setQuery] = createSignal('');
  const [limit, setLimit] = createSignal(PAGE);
  const [open, setOpen] = createSignal<Recipe>();
  const counts = createMemo(() => {
    const c: Record<string, number> = {};
    for (const r of recipes()) c[r.family] = (c[r.family] ?? 0) + 1;
    return c;
  });
  const otherTypes = createMemo(() => {
    const c = new Map<string, number>();
    for (const r of recipes()) if (r.family === 'other') c.set(r.kind || '(no type)', (c.get(r.kind || '(no type)') ?? 0) + 1);
    return [...c.entries()].sort((a, b) => b[1] - a[1]);
  });
  const filtered = createMemo(() => {
    const q = query().toLowerCase();
    return recipes().filter((r) => {
      if (family() !== 'all' && r.family !== family()) return false;
      if (type() && (r.kind || '(no type)') !== type()) return false;
      if (!q) return true;
      const name = r.result ? ctx.names.get(r.result.id) ?? '' : '';
      return r.id.includes(q) || r.kind.includes(q) || name.toLowerCase().includes(q) || r.result?.id.includes(q) || r.slots.some((s) => s?.some((c) => c.includes(q)));
    });
  });
  return (
    <div class="md-content md-recipes-split" data-open={open() ? '' : undefined}>
      <div class="md-content-main">
        <div class="md-toolbar">
          <TextField size="sm" placeholder="Search recipes, items or ingredients" value={query()} onChange={(v) => { setQuery(v); setLimit(PAGE); }} icon={<Icon name="icons/content/search" />} aria-label="Search recipes" />
          <Select size="sm" aria-label="Recipe type" value={family()} onChange={(v) => { setFamily(v); setType(undefined); setLimit(PAGE); }}
            options={families.filter((f) => f.value === 'all' || counts()[f.value]).map((f) => ({ value: f.value, label: `${f.label} (${f.value === 'all' ? recipes().length : counts()[f.value]})` }))} />
          <span class="pv-muted">{filtered().length.toLocaleString()} shown</span>
        </div>
        <Show when={family() === 'other' && otherTypes().length}>
          <div class="pv-ov-inline md-types">
            <For each={otherTypes()}>
              {([kind, n]) => <button type="button" class="md-typechip" data-selected={type() === kind ? '' : undefined} onClick={() => setType(type() === kind ? undefined : kind)}><code>{kind}</code> <span class="pv-muted">{n}</span></button>}
            </For>
          </div>
        </Show>
        <div class="md-scroll">
          <Show when={filtered().length} fallback={<p class="pv-muted pv-pad">{recipes().length ? 'No recipes match.' : 'This mod has no recipe files.'}</p>}>
            <div class="md-recipes">
              <For each={filtered().slice(0, limit())}>
                {(r) => <RecipeCard session={props.session} recipe={r} ctx={ctx} selected={open() === r} onItem={props.onItem} onOpen={() => setOpen(open() === r ? undefined : r)} />}
              </For>
            </div>
            <Show when={filtered().length > limit()}>
              <div class="pv-pad"><Button size="sm" variant="ghost" onClick={() => setLimit(limit() + PAGE * 2)}>Show more ({(filtered().length - limit()).toLocaleString()} left)</Button></div>
            </Show>
          </Show>
        </div>
      </div>
      <Show when={open()} keyed>
        {(r) => (
          <aside class="md-recipe-json">
            <div class="pv-crumb">
              <IconButton size="sm" variant="ghost" label="Close" icon={<Icon name="icons/navigation/close" />} onClick={() => setOpen(undefined)} />
              <code title={r.path}>{r.id}</code>
            </div>
            <TextView session={props.session.pack} path={r.path} size={0} />
          </aside>
        )}
      </Show>
    </div>
  );
}

const familyLabel: Record<Recipe['family'], string> = { shaped: 'Crafting', shapeless: 'Shapeless', cooking: '', stonecutting: 'Stonecutter', smithing: 'Smithing', special: 'Special', other: '' };

export function RecipeCard(props: { session: ModSession; recipe: Recipe; ctx: ReturnType<typeof recipeContext>; selected?: boolean; onItem: (id: string) => void; onOpen?: () => void }) {
  const r = () => props.recipe;
  const label = () => familyLabel[r().family] || shortId(r().kind).replace(/_/g, ' ') || 'No type';
  const columns = () => (r().family === 'shaped' ? Math.max(1, r().width) : r().family === 'shapeless' ? Math.min(3, Math.max(1, Math.ceil(Math.sqrt(r().slots.length)))) : r().slots.length || 1);
  const drawn = () => r().family !== 'other' && r().family !== 'special';
  return (
    <div class="md-recipe" data-selected={props.selected ? '' : undefined}>
      <div class="md-recipe-head">
        <Badge size="sm" tone={drawn() ? 'neutral' : 'warning'}>{label()}</Badge>
        <code title={r().path}>{r().id}</code>
        <Show when={props.onOpen}><button type="button" class="md-link" onClick={() => props.onOpen?.()}>JSON</button></Show>
      </div>
      <Show when={drawn()} fallback={
        <div class="md-recipe-body">
          <span class="pv-muted md-wrap">{r().family === 'special' ? 'Drawn by game code (no ingredients in the file).' : `Type ${r().kind || '(none)'} is not a vanilla recipe; open its JSON to read it.`}</span>
          <Show when={r().result}>{(res) => <><span class="md-arrow">→</span><Slot session={props.session} ingredient={[res().id]} count={res().count} tags={props.ctx.tags} names={props.ctx.names} onItem={props.onItem} /></>}</Show>
        </div>
      }>
        <div class="md-recipe-body">
          <div class="md-grid" style={{ 'grid-template-columns': `repeat(${columns()}, 40px)` }}>
            <For each={r().slots}>{(slot) => <Slot session={props.session} ingredient={slot} tags={props.ctx.tags} names={props.ctx.names} onItem={props.onItem} />}</For>
          </div>
          <span class="md-arrow" title={r().cookingTime ? `${r().cookingTime! / 20} s` : undefined}>→</span>
          <Show when={r().result} fallback={<span class="pv-error">No result</span>}>
            {(res) => <Slot session={props.session} ingredient={[res().id]} count={res().count} tags={props.ctx.tags} names={props.ctx.names} onItem={props.onItem} />}
          </Show>
          <span class="md-recipe-name" title={r().result?.id}>{r().result ? props.ctx.names.get(r().result!.id) ?? shortId(r().result!.id) : ''}</span>
        </div>
      </Show>
      <div class="md-recipe-foot">
        <Show when={r().family === 'cooking'}><span class="pv-muted">{shortId(r().kind)} · {(r().cookingTime ?? 200) / 20} s{r().experience ? ` · ${r().experience} xp` : ''}</span></Show>
        <Show when={r().group}><Badge size="sm">group {r().group}</Badge></Show>
        <Show when={r().conditional}><Badge size="sm" tone="accent" title="Only loads when its conditions pass (usually: another mod is installed)">conditional</Badge></Show>
        <Show when={r().error}><span class="pv-error">{r().error}</span></Show>
      </div>
    </div>
  );
}
