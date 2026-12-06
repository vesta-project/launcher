// DEMO (VES-241): model / blockstate / item definition view. A 3D preview (model-preview/)
// beside a picker: blockstate variants, multipart state, 1.21.4+ item definition cases, or
// pre-1.21.4 item overrides. Parents and textures resolve from the pack, then the client jar.
import { For, Show, createEffect, createMemo, createSignal, onSettled } from 'solid-js';
import { Badge, Select, TextField } from '@vesta/ui';
import { VirtualList } from '../../components/virtual-list';
import type { PackSession } from './api';
import { TextView } from './code-view';
import { useLoaded } from './use-loaded';
import {
  itemCases, modelIdFromPath, modelOverrides, parseBlockstate, resolveModel, texturePath, whenMatches,
  type Blockstate, type ItemCase, type PlacedModel, type ResolvedModel,
} from './model-preview/resolve';
import { createModelPreview, type ModelPart } from './model-preview/renderer';

/** Resolved models are cached per session: blockstates reuse the same few models a lot. */
const resolvedCache = new WeakMap<PackSession, Map<string, Promise<ResolvedModel>>>();
function resolveCached(session: PackSession, id: string) {
  let cache = resolvedCache.get(session);
  if (!cache) resolvedCache.set(session, (cache = new Map()));
  let pending = cache.get(id);
  if (!pending) { pending = resolveModel(id, (p) => session.assetJson(p)); cache.set(id, pending); }
  return pending;
}

type Kind = 'model' | 'blockstate' | 'item';
const kindOf = (path: string): Kind => (/\/blockstates\//.test(path) ? 'blockstate' : /\/items\//.test(path) ? 'item' : 'model');

/** The 3D stage: draws whatever placed models it is given. */
function ModelStage(props: { session: PackSession; placed: PlacedModel[]; onResolved: (models: ResolvedModel[]) => void }) {
  let canvas!: HTMLCanvasElement;
  let stage!: HTMLDivElement;
  const [preview, setPreview] = createSignal<ReturnType<typeof createModelPreview>>();
  onSettled(() => {
    const view = createModelPreview(canvas);
    const resize = () => { const r = stage.getBoundingClientRect(); view.resize(r.width, r.height); };
    const observer = new ResizeObserver(resize);
    observer.observe(stage);
    resize();
    setPreview(view);
    return () => { observer.disconnect(); view.dispose(); };
  });
  createEffect(
    () => ({ view: preview(), placed: props.placed, session: props.session }),
    ({ view, placed, session }) => {
      if (!view) return;
      let alive = true;
      void Promise.all(placed.map(async (p): Promise<ModelPart> => ({ model: await resolveCached(session, p.model), x: p.x, y: p.y }))).then((parts) => {
        if (!alive) return;
        props.onResolved(parts.map((p) => p.model));
        return view.show(parts, (id) => session.assetImage(texturePath(id)));
      });
      return () => { alive = false; };
    },
  );
  return (
    <div class="pv-model-stage pv-checker" ref={stage}>
      <canvas ref={canvas} />
    </div>
  );
}

export function ModelView(props: { session: PackSession; path: string }) {
  const kind = () => kindOf(props.path);
  const json = useLoaded(() => props.path, (p) => props.session.json(p), 'pack-model:json');
  const blockstate = createMemo(() => (kind() === 'blockstate' ? parseBlockstate(json.value()) : undefined));
  const cases = createMemo<ItemCase[]>(() => (kind() === 'item' ? itemCases(json.value()) : kind() === 'model' ? modelOverrides(json.value()) : []));
  const [placed, setPlaced] = createSignal<PlacedModel[]>([], { name: 'pack-model:placed' });
  const [resolved, setResolved] = createSignal<ResolvedModel[]>([], { name: 'pack-model:resolved' });
  const self = () => { const id = modelIdFromPath(props.path); return id ? [{ model: id }] : []; };
  // A plain model shows itself until an override is picked.
  createEffect(() => ({ path: props.path, kind: kind() }), ({ kind: k }) => { if (k === 'model') setPlaced(self()); });
  const notes = () => {
    const models = resolved();
    if (json.error()) return `Could not read this file: ${json.error()}`;
    if (!models.length) return placed().length ? 'Resolving model…' : 'Pick a state or case to preview it.';
    const vanilla = props.session.pack.vanillaVersion ? `vanilla from ${props.session.pack.vanillaVersion} jar` : 'no client jar, so vanilla parents and textures show as missing';
    return [
      ...models.map((m, i) => {
        const place = placed()[i];
        const rotation = place && (place.x || place.y) ? ` (x ${place.x ?? 0}°, y ${place.y ?? 0}°${place.uvlock ? ', uvlock ignored' : ''})` : '';
        return `${m.chain.join(' → ')}${m.generated ? ' → builtin/generated' : ''}${m.builtin ? ` → ${m.builtin} (drawn by game code, not shown)` : ''}${rotation}`;
      }),
      models.length === 1 ? Object.entries(models[0].textures).map(([k, v]) => `#${k} = ${v}`).join(', ') : '',
      vanilla,
      ...new Set(models.flatMap((m) => m.problems)),
    ].filter(Boolean).join('\n');
  };
  return (
    <div class="pv-detail">
      <div class="pv-model">
        <div class="pv-model-top">
          <ModelStage session={props.session} placed={placed()} onResolved={setResolved} />
          <Show when={blockstate() || cases().length}>
            <aside class="pv-model-picker">
              <Show when={blockstate()}>{(state) => <BlockstatePicker state={state()} onPlace={setPlaced} />}</Show>
              <Show when={cases().length}>
                <CasePicker cases={cases()} title={kind() === 'item' ? 'Item model cases' : 'Overrides'} self={kind() === 'model' ? self() : undefined} onPlace={setPlaced} />
              </Show>
            </aside>
          </Show>
        </div>
        <pre class="pv-model-notes">{notes()}</pre>
      </div>
      <TextView session={props.session} path={props.path} size={0} class="pv-model-source" />
    </div>
  );
}

/** Variants: pick one state key (first weighted choice shown). Multipart: set each property. */
function BlockstatePicker(props: { state: Blockstate; onPlace: (placed: PlacedModel[]) => void }) {
  const [scroller, setScroller] = createSignal<HTMLDivElement>();
  const [filter, setFilter] = createSignal('', { name: 'pack-model:variant-filter' });
  const [key, setKey] = createSignal<string>();
  const [values, setValues] = createSignal<Record<string, string>>({}, { name: 'pack-model:state' });
  const props_ = () => Object.entries(props.state.properties);
  const stateOf = () => Object.fromEntries(props_().map(([k, v]) => [k, values()[k] ?? v[0]]));
  const variants = createMemo(() => {
    const q = filter().toLowerCase();
    return q ? props.state.variants.filter((v) => v.key.toLowerCase().includes(q)) : props.state.variants;
  });
  const current = () => props.state.variants.find((v) => v.key === key()) ?? props.state.variants[0];
  const matching = createMemo(() => props.state.parts.filter((p) => whenMatches(p.when, stateOf())));
  createEffect(
    () => (props.state.kind === 'variants' ? current()?.models.slice(0, 1) ?? [] : matching().flatMap((p) => p.apply.slice(0, 1))),
    (placed) => { props.onPlace(placed); },
  );
  return (
    <Show when={props.state.kind === 'variants'} fallback={
      <div class="pv-picker-body">
        <p class="pv-heading">Multipart: {matching().length} of {props.state.parts.length} parts match</p>
        <For each={props_()}>
          {([name, options]) => (
            <Select size="sm" label={name} value={stateOf()[name]} onChange={(v) => setValues((prev) => ({ ...prev, [name]: v }))}
              options={options.map((o) => ({ value: o, label: o }))} />
          )}
        </For>
      </div>
    }>
      <div class="pv-picker-body">
        <p class="pv-heading">{props.state.variants.length} variant{props.state.variants.length === 1 ? '' : 's'}</p>
        <Show when={props.state.variants.length > 8}>
          <TextField size="sm" placeholder="Filter states" value={filter()} onChange={setFilter} aria-label="Filter states" />
        </Show>
        <div class="pv-scroll pv-picker-list" ref={setScroller}>
          <VirtualList items={variants()} key={(v) => v.key} rowHeight={26} scrollElement={scroller()}>
            {(variant) => (
              <button type="button" class="pv-tree-row" data-selected={variant().key === current()?.key ? '' : undefined}
                title={variant().models.map((m) => `${m.model}${m.x ? ` x${m.x}` : ''}${m.y ? ` y${m.y}` : ''}`).join('\n')}
                onClick={() => setKey(variant().key)}>
                <span class="pv-tree-name">{variant().key || '(default)'}</span>
                <Show when={variant().models.length > 1}><Badge size="sm">{variant().models.length}×</Badge></Show>
              </button>
            )}
          </VirtualList>
        </div>
      </div>
    </Show>
  );
}

function CasePicker(props: { cases: ItemCase[]; title: string; self?: PlacedModel[]; onPlace: (placed: PlacedModel[]) => void }) {
  // -1 = the model itself (overrides only); undefined = default (itself, else the first case).
  const [chosen, setPicked] = createSignal<number>();
  const picked = () => chosen() ?? (props.self ? -1 : 0);
  createEffect(
    (): PlacedModel[] => (picked() < 0 ? props.self ?? [] : (props.cases[picked()]?.models ?? []).map((model) => ({ model }))),
    (placed) => { props.onPlace(placed); },
  );
  return (
    <div class="pv-picker-body">
      <p class="pv-heading">{props.title} ({props.cases.length})</p>
      <div class="pv-scroll-y pv-picker-list">
        <Show when={props.self}>
          <button type="button" class="pv-case-row" data-selected={picked() < 0 ? '' : undefined} onClick={() => setPicked(-1)}>
            <span>This model</span>
          </button>
        </Show>
        <For each={props.cases}>
          {(item, index) => (
            <button type="button" class="pv-case-row" data-selected={picked() === index() ? '' : undefined} disabled={!item.models.length} onClick={() => setPicked(index())}>
              <span>{item.label}</span>
              <code class="pv-muted">{item.models.join(' + ') || '—'}</code>
              <Show when={item.note}><span class="pv-muted">{item.note}</span></Show>
            </button>
          )}
        </For>
      </div>
    </div>
  );
}
