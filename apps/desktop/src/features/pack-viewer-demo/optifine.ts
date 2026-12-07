// DEMO (VES-241): OptiFine-format extras, read-only. Connected textures (optifine/ctm, also read
// by Continuity) and custom item textures (optifine/cit, also read by CIT Resewn, which adds
// citresewn/cit). Parses .properties and says what each file matches and which tiles it uses;
// nothing here renders connected textures in 3D.
import { innerPath, type PackEntry } from './api';

/** Java .properties: `key=value` or `key: value`, # and ! comments, backslash continuations. */
export function parseProperties(text: string): Map<string, string> {
  const out = new Map<string, string>();
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i].trimStart();
    if (!line || line.startsWith('#') || line.startsWith('!')) continue;
    while (/(^|[^\\])(\\\\)*\\$/.test(line) && i + 1 < lines.length) line = line.slice(0, -1) + lines[++i].trimStart();
    const at = line.search(/(?<!\\)[=:]|(?<!\\)\s/);
    const key = (at < 0 ? line : line.slice(0, at)).replace(/\\(.)/g, '$1');
    const value = at < 0 ? '' : line.slice(at).replace(/^\s*[=:]?\s*/, '').replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c === 't' ? '\t' : c));
    out.set(key, value.trim());
  }
  return out;
}

export type OptifineKind = 'ctm' | 'cit' | 'random' | 'emissive' | 'cem';
/** Which OptiFine-style feature a pack path belongs to, if any. */
export function optifineKind(path: string): OptifineKind | undefined {
  if (/^assets\/[^/]+\/(optifine|mcpatcher)\/ctm\//.test(path)) return 'ctm';
  if (/^assets\/[^/]+\/((optifine|mcpatcher)\/cit|citresewn\/cit)\//.test(path)) return 'cit';
  if (/^assets\/[^/]+\/optifine\/(random|mob)\//.test(path)) return 'random';
  if (/^assets\/[^/]+\/optifine\/emissive\.properties$/.test(path)) return 'emissive';
  if (/^assets\/[^/]+\/(optifine|emf)\/cem\/.+\.(jem|jpm)$/.test(path)) return 'cem';
  return undefined;
}
export const isOptifineEntry = (entry: PackEntry) => !!optifineKind(innerPath(entry));

const dirOf = (path: string) => path.slice(0, path.lastIndexOf('/'));
const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');
const namespaceOf = (path: string) => path.split('/')[1] ?? 'minecraft';
export const fileLabel = (path: string) => path.replace(/^assets\/[^/]+\/(optifine|mcpatcher)\//, '').replace(/^assets\/[^/]+\//, '');

/**
 * OptiFine texture paths (doc "Paths"): a bare name is next to the .properties file, `./` is the
 * same folder, `~/` is assets/minecraft/optifine, `ns:path` and paths starting with textures/ or
 * optifine/ are from the namespace root, other paths with a slash are under textures/.
 * Returns candidates, most likely first.
 */
export function texturePathsFor(reference: string, propertiesPath: string): string[] {
  const ref = reference.trim().replace(/\.png$/, '');
  const dir = dirOf(propertiesPath);
  const ns = namespaceOf(propertiesPath);
  if (ref.startsWith('./')) return [`${dir}/${ref.slice(2)}.png`];
  if (ref.startsWith('~/')) return [`assets/${ns}/optifine/${ref.slice(2)}.png`];
  const colon = ref.indexOf(':');
  const [space, rest] = colon > 0 ? [ref.slice(0, colon), ref.slice(colon + 1)] : [ns, ref];
  if (colon > 0 || rest.includes('/')) {
    const rooted = /^(textures|optifine)\//.test(rest) ? [`assets/${space}/${rest}.png`] : [`assets/${space}/textures/${rest}.png`, `${dir}/${rest}.png`];
    return colon > 0 ? rooted : [...rooted, `assets/${space}/${rest}.png`];
  }
  return [`${dir}/${rest}.png`];
}

export interface TileRef { label: string; candidates: string[]; special?: '<skip>' | '<default>' }

/** `0-46`, `0-3 7 9`, `name name2`, `<skip>`, `<default>`. */
export function parseTiles(value: string, propertiesPath: string): TileRef[] {
  const out: TileRef[] = [];
  for (const token of value.split(/[\s,]+/).filter(Boolean)) {
    if (token === '<skip>' || token === '<default>') { out.push({ label: token, candidates: [], special: token }); continue; }
    const range = /^(\d+)-(\d+)$/.exec(token);
    if (range) {
      const [a, b] = [Number(range[1]), Number(range[2])];
      for (let i = a; i <= b && out.length < 512; i++) out.push({ label: String(i), candidates: texturePathsFor(String(i), propertiesPath) });
      continue;
    }
    out.push({ label: token.replace(/\.png$/, ''), candidates: texturePathsFor(token, propertiesPath) });
  }
  return out;
}

/** Tile count each CTM method expects (undefined: any number). Also the preview's columns. */
const ctmShapes: Record<string, { tiles?: number; columns: number; about: string }> = {
  ctm: { tiles: 47, columns: 12, about: 'full connected textures: 47 tiles for every combination of neighbours' },
  ctm_compact: { tiles: 5, columns: 5, about: 'compact connected textures: 5 tiles cut into quarters' },
  horizontal: { tiles: 4, columns: 4, about: 'connects left and right only' },
  vertical: { tiles: 4, columns: 4, about: 'connects up and down only' },
  'horizontal+vertical': { tiles: 7, columns: 7, about: 'horizontal first, then vertical' },
  'vertical+horizontal': { tiles: 7, columns: 7, about: 'vertical first, then horizontal' },
  top: { tiles: 1, columns: 1, about: 'uses the tile on sides when the block above matches' },
  fixed: { tiles: 1, columns: 1, about: 'always the same tile' },
  random: { columns: 8, about: 'a random tile per block (weights optional)' },
  repeat: { columns: 0, about: 'a width x height pattern repeated across faces' },
  overlay: { tiles: 17, columns: 7, about: 'overlay drawn over neighbouring blocks (17 tiles)' },
  overlay_ctm: { tiles: 47, columns: 12, about: 'overlay with full connected textures' },
  overlay_random: { columns: 8, about: 'random overlay tiles' },
  overlay_repeat: { columns: 0, about: 'repeating overlay pattern' },
  overlay_fixed: { tiles: 1, columns: 1, about: 'one overlay tile' },
};
const methodAliases: Record<string, string> = { glass: 'ctm', bookshelf: 'horizontal', sandstone: 'top' };

export interface Rule { key: string; value: string }
export interface CtmInfo {
  path: string;
  method: string;
  about: string;
  /** e.g. ['blocks: glass', 'tiles: stone']; from the file name when neither key is set. */
  matches: string[];
  tiles: TileRef[];
  expected?: number;
  columns: number;
  conditions: Rule[];
  problems: string[];
}

const ctmStructural = new Set(['method', 'matchBlocks', 'matchTiles', 'tiles', 'width', 'height']);

export function describeCtm(path: string, props: Map<string, string>): CtmInfo {
  const raw = (props.get('method') ?? 'default').toLowerCase();
  const method = methodAliases[raw] ?? raw;
  const shape = ctmShapes[method];
  const problems: string[] = [];
  if (!shape) problems.push(`Unknown method "${raw}".`);
  const matches: string[] = [];
  if (props.get('matchBlocks')) matches.push(`blocks: ${props.get('matchBlocks')}`);
  if (props.get('matchTiles')) matches.push(`textures: ${props.get('matchTiles')}`);
  if (!matches.length) {
    // OptiFine: block_<name>.properties matches that block, otherwise the texture of that name.
    const name = baseName(path);
    matches.push(name.startsWith('block_') ? `blocks: ${name.slice(6)} (from the file name)` : `textures: ${name} (from the file name)`);
  }
  const tiles = parseTiles(props.get('tiles') ?? '', path);
  if (!props.get('tiles')) problems.push('No tiles= key.');
  const width = Number(props.get('width') ?? 0), height = Number(props.get('height') ?? 0);
  let expected = shape?.tiles;
  if (method.endsWith('repeat')) {
    if (!width || !height) problems.push('repeat needs width= and height=.');
    else expected = width * height;
  }
  if (expected !== undefined && tiles.length && tiles.length !== expected) problems.push(`${method} expects ${expected} tiles, this lists ${tiles.length}.`);
  const conditions = [...props].filter(([k]) => !ctmStructural.has(k)).map(([key, value]) => ({ key, value }));
  return { path, method, about: shape?.about ?? '', matches, tiles, expected, columns: shape?.columns || width || 8, conditions, problems };
}

export interface CitInfo {
  path: string;
  type: string;
  items: string[];
  /** texture= and texture.<name>= references, with the default (file name) when none. */
  textures: { key: string; candidates: string[] }[];
  models: Rule[];
  conditions: Rule[];
  problems: string[];
  /** citresewn/cit only CIT Resewn reads; optifine/cit both do. */
  reader: string;
}

export function describeCit(path: string, props: Map<string, string>): CitInfo {
  const type = (props.get('type') ?? 'item').toLowerCase();
  const items = (props.get('items') ?? props.get('matchItems') ?? '').split(/\s+/).filter(Boolean);
  const problems: string[] = [];
  if (!items.length && type !== 'enchantment') problems.push(`type=${type} without items= matches nothing.`);
  const textures: CitInfo['textures'] = [];
  const models: Rule[] = [];
  const conditions: Rule[] = [];
  for (const [key, value] of props) {
    if (key === 'texture' || key.startsWith('texture.')) textures.push({ key, candidates: texturePathsFor(value, path) });
    else if (key === 'model' || key.startsWith('model.')) models.push({ key, value });
    else if (!['type', 'items', 'matchItems'].includes(key)) conditions.push({ key, value });
  }
  if (!textures.length && !models.length) textures.push({ key: 'texture (from the file name)', candidates: [path.replace(/\.properties$/, '.png')] });
  const reader = path.includes('/citresewn/') ? 'CIT Resewn only' : 'OptiFine and CIT Resewn';
  return { path, type, items, textures, models, conditions, problems, reader };
}

/** First candidate the pack (or vanilla) has; the first one otherwise. */
export const pickPath = (candidates: string[], has: (path: string) => boolean) => candidates.find(has) ?? candidates[0];

// --- Random / conditional entity textures (OptiFine, also read by Entity Texture Features)

/** Keys OptiFine documents for random entities; anything else is an ETF (or other mod) extension. */
const optifineRandomKeys = new Set(['textures', 'skins', 'weights', 'biomes', 'heights', 'minHeight', 'maxHeight', 'name', 'professions', 'collarColors', 'baby', 'health', 'moonPhase', 'dayTime', 'weather', 'sizes', 'colors', 'nbt', 'blocks']);

export interface RandomEntity {
  /** e.g. entity/cow/cow: the texture under textures/ the variants replace. */
  key: string;
  namespace: string;
  base: string;
  properties?: string;
  /** Variant index -> png; 1 is the original texture unless the pack replaces it here. */
  variants: Map<number, string>;
  /** Variant index -> emissive overlay png. */
  emissive: Map<number, string>;
  legacyFolder: boolean;
}

export interface RandomRule { index: number; textures: number[]; weights: number[]; conditions: (Rule & { etf: boolean })[] }

const numberList = (value: string) => value.split(/[\s,]+/).filter(Boolean).flatMap((token) => {
  const range = /^(\d+)-(\d+)$/.exec(token);
  if (!range) return Number.isFinite(Number(token)) ? [Number(token)] : [];
  const out: number[] = [];
  for (let i = Number(range[1]); i <= Number(range[2]) && out.length < 256; i++) out.push(i);
  return out;
});

/** Numbered rules (`textures.2=...`, `biomes.2=...`), in index order: the first that matches wins. */
export function randomRules(props: Map<string, string>): RandomRule[] {
  const rules = new Map<number, RandomRule>();
  const rule = (index: number) => { let r = rules.get(index); if (!r) rules.set(index, (r = { index, textures: [], weights: [], conditions: [] })); return r; };
  for (const [key, value] of props) {
    const m = /^([A-Za-z_]+)\.(\d+)(?:\.(.+))?$/.exec(key);
    if (!m) continue;
    const [, name, n, sub] = m;
    const r = rule(Number(n));
    if (name === 'textures' || name === 'skins') r.textures = numberList(value);
    else if (name === 'weights') r.weights = numberList(value);
    else r.conditions.push({ key: sub ? `${name}.${sub}` : name, value, etf: !optifineRandomKeys.has(name) });
  }
  return [...rules.values()].sort((a, b) => a.index - b.index);
}

/** Groups optifine/random (and legacy optifine/mob) files by the texture they vary. */
export function randomEntities(paths: string[], has: (path: string) => boolean, suffix: string): RandomEntity[] {
  const byKey = new Map<string, RandomEntity>();
  const entity = (namespace: string, key: string, legacy: boolean) => {
    const id = `${namespace}:${key}`;
    let e = byKey.get(id);
    if (!e) byKey.set(id, (e = { key, namespace, base: `assets/${namespace}/textures/${key}.png`, variants: new Map(), emissive: new Map(), legacyFolder: legacy }));
    return e;
  };
  for (const path of paths) {
    const m = /^assets\/([^/]+)\/optifine\/(random|mob)\/(.+)\.(png|properties)$/.exec(path);
    if (!m) continue;
    const [, namespace, folder, rest, ext] = m;
    const legacy = folder === 'mob';
    // optifine/mob mirrors textures/entity.
    const name = legacy ? `entity/${rest}` : rest;
    if (ext === 'properties') { entity(namespace, name, legacy).properties = path; continue; }
    const glow = name.endsWith(suffix);
    const plain = glow ? name.slice(0, -suffix.length) : name;
    const numbered = /^(.*?)(\d+)$/.exec(plain);
    const e = entity(namespace, numbered ? numbered[1] : plain, legacy);
    (glow ? e.emissive : e.variants).set(numbered ? Number(numbered[2]) : 1, path);
  }
  // Variants can also sit next to the original texture (textures/entity/cow/cow2.png).
  for (const e of byKey.values()) {
    for (let n = 2; n <= 64; n++) {
      const beside = `assets/${e.namespace}/textures/${e.key}${n}.png`;
      if (!e.variants.has(n) && has(beside)) e.variants.set(n, beside);
      const glow = `assets/${e.namespace}/textures/${e.key}${n}${suffix}.png`;
      if (!e.emissive.has(n) && has(glow)) e.emissive.set(n, glow);
    }
    if (!e.variants.has(1)) e.variants.set(1, e.base);
    if (!e.emissive.has(1) && has(e.base.replace(/\.png$/, `${suffix}.png`))) e.emissive.set(1, e.base.replace(/\.png$/, `${suffix}.png`));
  }
  return [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key));
}

// --- Emissive textures (OptiFine emissive.properties; ETF reads the same, default suffix _e)

export interface EmissivePair { base: string; emissive: string }

/** The emissive suffix: optifine/emissive.properties `suffix=`, else the usual `_e`. */
export const emissiveSuffix = (values: Map<string, string> | undefined) => values?.get('suffix') || '_e';

export function emissivePairs(paths: string[], suffix: string): EmissivePair[] {
  const tail = `${suffix}.png`;
  return paths
    .filter((p) => p.endsWith(tail) && /^assets\/[^/]+\/(textures|optifine)\//.test(p))
    .map((emissive) => ({ emissive, base: emissive.slice(0, -tail.length) + '.png' }));
}
