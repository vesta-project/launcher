// DEMO (VES-241): model / blockstate / item definition view. A 3D preview (model-preview/)
// beside a picker: blockstate variants, multipart state, 1.21.4+ item definition cases, or
// pre-1.21.4 item overrides. Parents and textures resolve from the pack, then the client jar.
import { For, Show, createEffect, createMemo, createSignal, onSettled } from 'solid-js';
import { Badge, SegmentedControl, Select, Slider, Switch, TextField } from '@vesta/ui';
import { VirtualList } from '../../components/virtual-list';
import type { PackSession } from './api';
import { TextView } from './code-view';
import { useLoaded } from './use-loaded';
import {
  SELECT_FALLBACK, evaluateItem, evaluateOverrides, itemCases, itemInputs, modelIdFromPath, modelOverrides, overrideInputs, parseBlockstate,
  displayContexts, resolveModel, texturePath, whenMatches,
  type Blockstate, type DisplayContext, type DisplayTransform, type ItemCase, type ItemInput, type ItemInputValues, type PlacedModel, type ResolvedModel,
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

interface ShownDisplay { context: DisplayContext; transform?: DisplayTransform; from?: string }
const contextLabels: Record<DisplayContext, string> = {
  gui: 'Inventory (gui)', ground: 'On the ground', fixed: 'Item frame (fixed)', head: 'On the head',
  thirdperson_righthand: 'Third person, right hand', thirdperson_lefthand: 'Third person, left hand',
  firstperson_righthand: 'First person, right hand', firstperson_lefthand: 'First person, left hand',
};
/** The transform the game uses for a context: left hands fall back to the right hand's (mirrored when drawn). */
function displayFor(model: ResolvedModel, context: DisplayContext): ShownDisplay {
  const own = model.display[context];
  if (own) return { context, transform: own, from: own.from };
  const right = context.endsWith('lefthand') ? model.display[context.replace('left', 'right') as DisplayContext] : undefined;
  if (right) return { context, transform: right, from: `${right.from}, mirrored from the right hand` };
  return { context };
}
const fmt = (v?: number[]) => (v ? v.map((n) => Math.round(n * 1000) / 1000).join(', ') : undefined);
const kindOf = (path: string): Kind => (/\/blockstates\//.test(path) ? 'blockstate' : /\/items\//.test(path) ? 'item' : 'model');

/** The 3D stage: draws whatever placed models it is given. */
function ModelStage(props: { session: PackSession; placed: PlacedModel[]; display?: ShownDisplay; onResolved: (models: ResolvedModel[]) => void }) {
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
      void Promise.all(placed.map(async (p): Promise<ModelPart> => ({ model: await resolveCached(session, p.model), x: p.x, y: p.y, uvlock: p.uvlock }))).then((parts) => {
        if (!alive) return;
        props.onResolved(parts.map((p) => p.model));
        return view.show(parts, (id) => session.assetImage(texturePath(id)));
      });
      return () => { alive = false; };
    },
  );
  createEffect(
    () => ({ view: preview(), display: props.display }),
    ({ view, display }) => { view?.setDisplay(display?.context, display?.transform); },
  );
  return (
    <div class="pv-model-stage" ref={stage}>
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
  const [context, setContext] = createSignal<DisplayContext | 'none'>('none', { name: 'pack-model:display-context' });
  // Display transforms belong to item models; a block's placed state has none.
  const display = createMemo(() => {
    const c = context();
    const first = resolved()[0];
    return c === 'none' || kind() === 'blockstate' || !first ? undefined : displayFor(first, c);
  });
  const displayText = () => {
    const d = display();
    if (!d) return '';
    if (!d.transform) return `${contextLabels[d.context]}: no transform in the parent chain, drawn as is`;
    const t = d.transform;
    return `${contextLabels[d.context]} from ${d.from}: ${[t.rotation && `rotation ${fmt(t.rotation)}`, t.translation && `translation ${fmt(t.translation)}`, t.scale && `scale ${fmt(t.scale)}`].filter(Boolean).join('; ') || 'identity'}${resolved().length > 1 ? ' (first model only)' : ''}. The grey cube is the untransformed 16px model space.`;
  };
  // A plain model shows itself until an override is picked.
  createEffect(() => ({ path: props.path, kind: kind() }), ({ kind: k }) => { if (k === 'model') setPlaced(self()); });
  /** What the preview shows, as labelled facts: the parent chain, transform, textures, and problems. */
  const notes = (): { label: string; value: string; tone?: 'danger' }[] => {
    const models = resolved();
    if (json.error()) return [{ label: 'Error', value: `Could not read this file: ${json.error()}`, tone: 'danger' }];
    if (!models.length) return [{ label: 'Preview', value: placed().length ? 'Resolving model' : 'Pick a state or case to preview it' }];
    const out: { label: string; value: string; tone?: 'danger' }[] = models.map((m, i) => {
      const place = placed()[i];
      const rotation = place && (place.x || place.y) ? `, turned x ${place.x ?? 0}° y ${place.y ?? 0}°${place.uvlock ? ' with uvlock' : ''}` : '';
      return { label: models.length > 1 ? `Part ${i + 1}` : 'Chain', value: `${m.chain.join(' › ')}${m.generated ? ' › builtin/generated' : ''}${m.builtin ? ` › ${m.builtin}, drawn by game code and not shown` : ''}${rotation}` };
    });
    if (displayText()) out.push({ label: 'Held as', value: displayText() });
    if (models.length === 1 && Object.keys(models[0].textures).length) out.push({ label: 'Textures', value: Object.entries(models[0].textures).map(([k, v]) => `#${k} ${v}`).join(', ') });
    out.push({ label: 'Vanilla', value: props.session.pack.vanillaVersion ? `Parents and textures from the ${props.session.pack.vanillaVersion} game files` : 'No game files installed, so vanilla parents and textures show as missing' });
    for (const problem of new Set(models.flatMap((m) => m.problems))) out.push({ label: 'Problem', value: problem, tone: 'danger' });
    return out;
  };
  return (
    <div class="pv-detail">
      <div class="pv-model">
        <div class="pv-model-top">
          <ModelStage session={props.session} placed={placed()} display={display()} onResolved={setResolved} />
          <Show when={blockstate() || cases().length}>
            <aside class="pv-model-picker">
              <Show when={blockstate()}>{(state) => <BlockstatePicker state={state()} onPlace={setPlaced} />}</Show>
              <Show when={cases().length}>
                <ItemPicker json={json.value()} kind={kind() === 'item' ? 'item' : 'model'} cases={cases()} self={kind() === 'model' ? self() : undefined} onPlace={setPlaced} />
              </Show>
            </aside>
          </Show>
        </div>
        <Show when={kind() !== 'blockstate' && resolved().length}>
          <div class="pv-toolbar pv-model-display">
            <Select size="sm" aria-label="Display transform" value={context()} onChange={(v) => setContext(v as DisplayContext | 'none')}
              options={[{ value: 'none', label: 'Model space (no transform)' }, ...displayContexts.map((c) => ({
                value: c, label: `${contextLabels[c]}${resolved()[0] && !displayFor(resolved()[0], c).transform ? ' · none' : ''}`,
              }))]} />
          </div>
        </Show>
        <dl class="pv-facts pv-model-notes"><For each={notes()}>{(n) => <div data-tone={n.tone}><dt>{n.label}</dt><dd>{n.value}</dd></div>}</For></dl>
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

function defaultValue(input: ItemInput): string | number | boolean {
  if (input.kind === 'condition') return false;
  if (input.kind === 'select') return input.hasFallback || !input.options?.length ? SELECT_FALLBACK : input.options[0];
  return 0;
}

/** One control per input the definition reads; the preview shows what those inputs pick. */
function ItemPicker(props: { json: unknown; kind: 'item' | 'model'; cases: ItemCase[]; self?: PlacedModel[]; onPlace: (placed: PlacedModel[]) => void }) {
  const [mode, setMode] = createSignal<'evaluate' | 'cases'>('evaluate', { name: 'pack-item:mode' });
  const [values, setValues] = createSignal<ItemInputValues>({}, { name: 'pack-item:inputs' });
  const inputs = createMemo(() => (props.kind === 'item' ? itemInputs(props.json) : overrideInputs(props.json)));
  const valueOf = (input: ItemInput) => values()[input.key] ?? defaultValue(input);
  const all = () => Object.fromEntries(inputs().map((i) => [i.key, valueOf(i)]));
  const result = createMemo(() => {
    if (props.kind === 'item') return evaluateItem(props.json, all());
    const hit = evaluateOverrides(props.json, all());
    return hit.model
      ? { models: [hit.model], path: [`override ${hit.index + 1} matches`], notes: [] }
      : { models: (props.self ?? []).map((p) => p.model), path: ['no override matches: the model itself'], notes: [] };
  });
  const set = (key: string, value: string | number | boolean) => setValues((prev) => ({ ...prev, [key]: value }));
  createEffect(
    () => (mode() === 'evaluate' ? result().models : undefined),
    (models) => { if (models) props.onPlace(models.map((model) => ({ model }))); },
  );
  return (
    <div class="pv-picker-body">
      <SegmentedControl size="sm" value={mode()} onChange={(v) => setMode(v as 'evaluate' | 'cases')}
        options={[{ value: 'evaluate', label: 'Inputs' }, { value: 'cases', label: `All cases (${props.cases.length})` }]} />
      <Show when={mode() === 'evaluate'} fallback={<CasePicker cases={props.cases} title={props.kind === 'item' ? 'Item model cases' : 'Overrides'} self={props.self} onPlace={props.onPlace} />}>
        <div class="pv-scroll-y pv-picker-list pv-item-inputs">
          <Show when={inputs().length} fallback={<p class="pv-muted">This definition reads no inputs.</p>}>
            <For each={inputs()}>
              {(input) => (
                <Show when={input.kind === 'condition'} fallback={
                  <Show when={input.kind === 'select'} fallback={<RangeInput input={input} value={Number(valueOf(input))} onChange={(v) => set(input.key, v)} />}>
                    <Select size="sm" label={input.label} value={String(valueOf(input))} onChange={(v) => set(input.key, v)}
                      options={[...(input.options ?? []), ...(input.hasFallback ? [SELECT_FALLBACK] : [])].map((o) => ({ value: o, label: o }))} />
                  </Show>
                }>
                  <Switch size="sm" label={input.label} checked={valueOf(input) === true} onChange={(v) => set(input.key, v)} />
                </Show>
              )}
            </For>
          </Show>
          <div class="pv-item-result">
            <p class="pv-heading">Shows</p>
            <code>{result().models.join(' + ') || 'nothing'}</code>
            <For each={result().path}>{(step) => <span class="pv-muted">› {step}</span>}</For>
            <For each={result().notes}>{(note) => <span class="pv-muted">{note}</span>}</For>
          </div>
        </div>
      </Show>
    </div>
  );
}

/** Range inputs slide from 0 to a little past the highest threshold, snapping near thresholds. */
function RangeInput(props: { input: ItemInput; value: number; onChange: (value: number) => void }) {
  const top = () => Math.max(1, (props.input.thresholds?.at(-1) ?? 1) * 1.25);
  const step = () => (top() <= 2 ? 0.01 : top() <= 20 ? 0.1 : 1);
  return (
    <Slider class="pv-item-range" size="sm" label={props.input.label} value={[props.value]} min={0} max={top()} step={step()} onChange={([v]) => props.onChange(v)}
      getValueLabel={([v]) => `${Math.round(v * 100) / 100}${props.input.thresholds?.length ? ` (steps at ${props.input.thresholds.map((t) => Math.round(t * 1000) / 1000).join(', ')})` : ''}`} />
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
