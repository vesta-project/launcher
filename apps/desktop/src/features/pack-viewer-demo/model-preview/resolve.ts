// DEMO (VES-241): block/item model resolution, independent of the viewer so it can be reused.
// Follows `parent` chains, merges `textures`, resolves `#ref` chains and picks the nearest
// `elements`. Works for 1.8+ model JSON; 1.21.4 `items/*.json` and blockstates are reduced
// to one model id by `firstModelId`.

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
