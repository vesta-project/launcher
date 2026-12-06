// DEMO (VES-241): block/item model resolution, independent of the viewer so it can be reused.
// Follows `parent` chains, merges `textures`, resolves `#ref` chains and picks the nearest
// `elements`. Works for 1.8+ model JSON. Blockstates (variants and multipart) and 1.21.4+
// `items/*.json` definitions are parsed into the models they place.

export interface ModelFace { texture: string; uv?: [number, number, number, number]; rotation?: number; tintindex?: number; cullface?: string }
export interface ModelElement {
  from: [number, number, number];
  to: [number, number, number];
  rotation?: { origin: [number, number, number]; axis: 'x' | 'y' | 'z'; angle: number; rescale?: boolean };
  faces: Partial<Record<'north' | 'south' | 'east' | 'west' | 'up' | 'down', ModelFace>>;
  shade?: boolean;
}
interface ModelJson { parent?: string; textures?: Record<string, string | { sprite: string }>; elements?: ModelElement[] }

export interface ResolvedModel {
  id: string;
  /** Parent chain, child first. */
  chain: string[];
  elements: ModelElement[];
  /** Texture variable -> resource id (e.g. `minecraft:block/stone`), refs resolved. */
  textures: Record<string, string>;
  /** `builtin/generated` item: render layer textures as a flat sprite. */
  generated: boolean;
  /** `builtin/entity` and friends: rendered by game code, not model JSON. */
  builtin?: string;
  problems: string[];
}

/** Loads a JSON asset by pack-relative path, from the pack or a vanilla base layer. */
export type JsonLoader = (path: string) => Promise<unknown | undefined>;

/** `stone`, `block/stone`, `minecraft:block/stone` -> namespace and path. */
export function splitId(id: string): [string, string] {
  const at = id.indexOf(':');
  return at < 0 ? ['minecraft', id] : [id.slice(0, at), id.slice(at + 1)];
}
export const modelPath = (id: string) => { const [ns, p] = splitId(id); return `assets/${ns}/models/${p}.json`; };
export const texturePath = (id: string) => { const [ns, p] = splitId(id); return `assets/${ns}/textures/${p}.png`; };

/** Model id for a file path under `assets/<ns>/models/`. */
export function modelIdFromPath(path: string): string | undefined {
  const m = /^(?:[^/]+\/)?assets\/([^/]+)\/models\/(.+)\.json$/.exec(path);
  return m ? `${m[1]}:${m[2]}` : undefined;
}

/** First model id referenced by a blockstate (variants or multipart) or an items/*.json definition. */
export function firstModelId(json: unknown): string | undefined {
  const seen = new Set<unknown>();
  const walk = (node: unknown): string | undefined => {
    if (!node || typeof node !== 'object' || seen.has(node)) return undefined;
    seen.add(node);
    const obj = node as Record<string, unknown>;
    if (typeof obj.model === 'string') return obj.model;
    for (const value of Object.values(obj)) { const found = walk(value); if (found) return found; }
    return undefined;
  };
  return walk(json);
}

export async function resolveModel(id: string, load: JsonLoader): Promise<ResolvedModel> {
  const out: ResolvedModel = { id, chain: [], elements: [], textures: {}, generated: false, problems: [] };
  const raw: Record<string, string> = {};
  let elements: ModelElement[] | undefined;
  let current: string | undefined = id;
  while (current && out.chain.length < 16) {
    const [, p] = splitId(current);
    if (p === 'builtin/generated') { out.generated = true; break; }
    if (p.startsWith('builtin/')) { out.builtin = p; break; }
    out.chain.push(current);
    const json = (await load(modelPath(current))) as ModelJson | undefined;
    if (!json) { out.problems.push(`Missing model ${current}`); break; }
    for (const [key, value] of Object.entries(json.textures ?? {})) {
      // Child definitions win over parents; 1.21.5+ allows { sprite } objects.
      if (!(key in raw)) raw[key] = typeof value === 'string' ? value : value.sprite;
    }
    if (!elements && json.elements) elements = json.elements;
    current = json.parent;
  }
  if (out.chain.length >= 16) out.problems.push('Parent chain is too deep (loop?)');
  out.elements = elements ?? [];
  for (const key of Object.keys(raw)) {
    let value = raw[key];
    for (let hops = 0; value?.startsWith('#') && hops < 16; hops++) value = raw[value.slice(1)];
    if (value && !value.startsWith('#')) out.textures[key] = value;
  }
  if (!out.generated && !out.builtin && !out.elements.length) out.problems.push('Model has no elements');
  // Template models leave variables for children to fill; the game shows the missing texture too.
  const unresolved = new Set(out.elements.flatMap((e) => Object.values(e.faces).map((f) => f?.texture).filter((t): t is string => !!t?.startsWith('#') && !(t.slice(1) in out.textures))));
  if (unresolved.size) out.problems.push(`Undefined texture ${[...unresolved].join(', ')} (shown as missing; a template for child models?)`);
  return out;
}

/** Texture resource id for a face's `#var` (or a literal id). */
export function faceTexture(model: ResolvedModel, ref: string): string | undefined {
  return ref.startsWith('#') ? model.textures[ref.slice(1)] : ref;
}

/** One model a blockstate places, with its rotation. */
export interface PlacedModel { model: string; x?: number; y?: number; uvlock?: boolean; weight?: number }

export interface Blockstate {
  kind: 'variants' | 'multipart';
  /** `variants`: state key ("facing=north,half=top", or "") -> weighted model choices. */
  variants: { key: string; models: PlacedModel[] }[];
  /** `multipart`: every case whose `when` matches is drawn together. */
  parts: { when?: unknown; apply: PlacedModel[] }[];
  /** Property -> values seen in variant keys or `when` clauses, for the state picker. */
  properties: Record<string, string[]>;
}

const placed = (value: unknown): PlacedModel[] =>
  (Array.isArray(value) ? value : [value]).filter((v): v is PlacedModel => !!v && typeof (v as PlacedModel).model === 'string');

export function parseBlockstate(json: unknown): Blockstate | undefined {
  if (!json || typeof json !== 'object') return undefined;
  const root = json as { variants?: Record<string, unknown>; multipart?: { when?: unknown; apply?: unknown }[] };
  const properties: Record<string, Set<string>> = {};
  const note = (key: string, value: unknown) => {
    for (const v of String(value).split('|')) (properties[key] ??= new Set()).add(v);
  };
  if (root.variants && typeof root.variants === 'object') {
    const variants = Object.entries(root.variants).map(([key, value]) => {
      for (const pair of key.split(',').filter(Boolean)) { const [k, v] = pair.split('='); if (k && v !== undefined) note(k, v); }
      return { key, models: placed(value) };
    });
    return { kind: 'variants', variants, parts: [], properties: sortProps(properties) };
  }
  if (Array.isArray(root.multipart)) {
    const walk = (when: unknown) => {
      if (!when || typeof when !== 'object') return;
      for (const [key, value] of Object.entries(when)) {
        if ((key === 'OR' || key === 'AND') && Array.isArray(value)) value.forEach(walk);
        else note(key, value);
      }
    };
    const parts = root.multipart.map((part) => { walk(part.when); return { when: part.when, apply: placed(part.apply) }; });
    // `when` only names the values that add a part; offer the "off" value too (false, or none of them).
    for (const values of Object.values(properties)) {
      if (values.has('true') && !values.has('false')) values.add('false');
      else if (!values.has('true')) values.add('(other)');
    }
    return { kind: 'multipart', variants: [], parts, properties: sortProps(properties) };
  }
  return undefined;
}

function sortProps(properties: Record<string, Set<string>>) {
  return Object.fromEntries(Object.entries(properties).map(([k, v]) => [k, [...v]]));
}

/** Multipart `when`: { prop: "a|b" }, { OR: [...] }, { AND: [...] }. No `when` always applies. */
export function whenMatches(when: unknown, state: Record<string, string>): boolean {
  if (!when || typeof when !== 'object') return true;
  return Object.entries(when).every(([key, value]) => {
    if (key === 'OR' && Array.isArray(value)) return value.some((w) => whenMatches(w, state));
    if (key === 'AND' && Array.isArray(value)) return value.every((w) => whenMatches(w, state));
    const wanted = String(value);
    return wanted.split('|').includes(state[key]);
  });
}

/** One model an item definition can show, with the condition path that leads to it. */
export interface ItemCase { label: string; models: string[]; note?: string }

/**
 * 1.21.4+ `assets/<ns>/items/*.json`: walks model / composite / condition / select /
 * range_dispatch / special / bundle nodes down to the models they can show.
 */
export function itemCases(json: unknown): ItemCase[] {
  const out: ItemCase[] = [];
  const walk = (node: unknown, label: string) => {
    if (!node || typeof node !== 'object') return;
    const n = node as Record<string, unknown>;
    const type = String(n.type ?? '').replace(/^minecraft:/, '');
    const join = (part: string) => (label ? `${label} › ${part}` : part);
    switch (type) {
      case 'model':
        if (typeof n.model === 'string') out.push({ label: label || 'model', models: [n.model], note: Array.isArray(n.tints) && n.tints.length ? `${n.tints.length} tint source${n.tints.length === 1 ? '' : 's'}` : undefined });
        break;
      case 'composite': {
        // All parts draw together: one case with every leaf model.
        const start = out.length;
        (Array.isArray(n.models) ? n.models : []).forEach((m, i) => walk(m, join(`part ${i + 1}`)));
        const leaves = out.splice(start);
        if (leaves.length) out.push({ label: label || 'composite', models: leaves.flatMap((l) => l.models), note: `composite of ${leaves.length}` }, ...leaves);
        break;
      }
      case 'condition':
        walk(n.on_true, join(`${String(n.property ?? '?')} = true`));
        walk(n.on_false, join(`${String(n.property ?? '?')} = false`));
        break;
      case 'select':
        for (const c of Array.isArray(n.cases) ? (n.cases as { when?: unknown; model?: unknown }[]) : []) walk(c.model, join(`${String(n.property ?? '?')} = ${Array.isArray(c.when) ? c.when.join(' | ') : JSON.stringify(c.when)}`));
        if (n.fallback) walk(n.fallback, join(`${String(n.property ?? '?')}: fallback`));
        break;
      case 'range_dispatch':
        for (const e of Array.isArray(n.entries) ? (n.entries as { threshold?: number; model?: unknown }[]) : []) walk(e.model, join(`${String(n.property ?? '?')} ≥ ${e.threshold}`));
        if (n.fallback) walk(n.fallback, join(`${String(n.property ?? '?')}: fallback`));
        break;
      case 'special':
        if (typeof n.base === 'string') out.push({ label: join(`special ${String((n.model as { type?: string } | undefined)?.type ?? '?')}`), models: [n.base], note: 'drawn by game code; base model shown' });
        break;
      case 'bundle/selected_item':
        out.push({ label: join('selected bundle item'), models: [], note: 'drawn by game code' });
        break;
      case 'empty':
        out.push({ label: join('empty'), models: [], note: 'draws nothing' });
        break;
      default:
        out.push({ label: join(type || 'unknown'), models: [], note: `unknown model type ${type || '(none)'}` });
    }
  };
  const root = json as { model?: unknown } | undefined;
  walk(root?.model, '');
  return out;
}

/** Pre-1.21.4 item model `overrides` (predicate -> model). */
export function modelOverrides(json: unknown): ItemCase[] {
  const overrides = (json as { overrides?: { predicate?: Record<string, unknown>; model?: string }[] } | undefined)?.overrides;
  return (Array.isArray(overrides) ? overrides : []).filter((o) => typeof o.model === 'string').map((o) => ({
    label: Object.entries(o.predicate ?? {}).map(([k, v]) => `${k} ≥ ${String(v)}`).join(', ') || 'override',
    models: [o.model!],
  }));
}
