// DEMO (VES-241): thin client for the dev-only pack viewer commands in
// crates/vesta-launcher/src/pack_viewer_demo. Bytes are fetched per file, on demand.
import { invoke } from '@tauri-apps/api/core';

export type PackCategory = 'textures' | 'texture-meta' | 'models' | 'lang' | 'sounds' | 'fonts' | 'shaders' | 'meta' | 'other';
/** Compared with the instance's client jar. */
export type VanillaState = 'same' | 'changed' | 'new';

export interface PackEntry {
  path: string;
  size: number;
  category: PackCategory;
  namespace?: string | null;
  overlay?: string | null;
  vanilla?: VanillaState | null;
}

/** Path with any overlay folder stripped: where the game looks for the file. */
export const innerPath = (entry: PackEntry) => (entry.overlay ? entry.path.slice(entry.overlay.length + 1) : entry.path);

export interface BrokenRef { file: string; reference: string; kind: 'parent' | 'texture' | 'override' | 'blockstate' | 'item' | 'json' }
export interface RefReport {
  checkedFiles: number;
  missingTextures: BrokenRef[];
  missingTextureCount: number;
  brokenModels: BrokenRef[];
  brokenModelCount: number;
  invalidJson: BrokenRef[];
  unverified: number;
  vanillaChecked: boolean;
  millis: number;
}

export interface StackLayer { id: string; name: string; kind: 'pack' | 'vanilla' | 'builtin' | 'missing'; files: number; thisPack: boolean; markedIncompatible: boolean; error?: string }
/** A path two or more layers provide; layers are indexes into StackReport.layers, winner first. */
export interface StackPath { path: string; layers: number[]; identical: boolean }
export interface StackReport { optionsPath: string; optionsFound: boolean; layers: StackLayer[]; thisEnabled: boolean; shared: StackPath[]; sharedCount: number; millis: number }

export interface Thumb { width: number; height: number; data?: ImageData }

export interface PackOpened {
  session: number;
  name: string;
  /** Client jar backing vanilla lookups (models, textures), if installed. */
  vanillaVersion?: string | null;
  minecraftVersion?: string | null;
  openMillis: number;
  /** The index came from the backend cache (same path, mtime and size). */
  cached: boolean;
  source: 'zip' | 'folder';
  description?: string | null;
  format: { packFormat?: string | null; minFormat?: string | null; maxFormat?: string | null; supportedFormats?: string | null };
  overlays: { directory: string; formats?: string | null }[];
  legacyTexturePack: boolean;
  mcmetaError?: string | null;
  warnings: string[];
  hasIcon: boolean;
  entries: PackEntry[];
}

export const openPack = (instanceId: number, resourceId: number) =>
  invoke<PackOpened>('pack_demo_open', { instanceId, resourceId });

/** Byte budgets for what a session keeps in memory (least recently used goes first). */
export const CACHE_BUDGET = { files: 8 * 1024 * 1024, vanillaFiles: 8 * 1024 * 1024, thumbs: 16 * 1024 * 1024 };

/**
 * Promise cache with a byte budget. Loads in flight are shared; finished values are kept in
 * least-recently-used order until their sizes pass the budget. A size below 0 means "don't
 * keep" (failed loads, so they are retried next time).
 */
export function boundedCache<V>(budget: number, sizeOf: (value: V) => number) {
  const done = new Map<string, { value: V; size: number }>();
  const pending = new Map<string, Promise<V>>();
  let total = 0;
  const get = (key: string, load: () => Promise<V>): Promise<V> => {
    const hit = done.get(key);
    if (hit) { done.delete(key); done.set(key, hit); return Promise.resolve(hit.value); }
    let promise = pending.get(key);
    if (!promise) {
      const started = load();
      promise = started;
      pending.set(key, started);
      started.then((value) => {
        if (pending.get(key) !== started) return;
        pending.delete(key);
        const size = sizeOf(value);
        if (size < 0 || size > budget) return;
        done.set(key, { value, size });
        total += size;
        for (const [old, entry] of done) {
          if (total <= budget) break;
          done.delete(old);
          total -= entry.size;
        }
      }, () => { if (pending.get(key) === started) pending.delete(key); });
    }
    return promise;
  };
  return { get, clear: () => { done.clear(); pending.clear(); total = 0; }, stats: () => ({ entries: done.size, bytes: total }) };
}

/**
 * One open pack. File bytes and grid thumbnails are cached within byte budgets; decoded images
 * are never cached here (their users hold them while shown), and object URLs are handed out
 * fresh, for the caller to revoke.
 */
export function packSession(pack: PackOpened) {
  const bytes = boundedCache<ArrayBuffer>(CACHE_BUDGET.files, (b) => b.byteLength);
  const paths = new Set(pack.entries.map((entry) => entry.path));
  const read = (path: string) => bytes.get(path, () => invoke<ArrayBuffer>('pack_demo_read', { session: pack.session, path }));
  const vanillaBytes = boundedCache<ArrayBuffer | undefined>(CACHE_BUDGET.vanillaFiles, (b) => (b ? b.byteLength : -1));
  /** Pack first, then the instance's client jar. Undefined when neither has it. */
  const asset = (path: string): Promise<ArrayBuffer | undefined> => {
    if (paths.has(path)) return read(path);
    return vanillaRead(path);
  };
  /** Reads the client jar's copy even when the pack overrides it (for comparisons). */
  const vanillaRead = (path: string): Promise<ArrayBuffer | undefined> => {
    if (!pack.vanillaVersion) return Promise.resolve(undefined);
    return vanillaBytes.get(path, () => invoke<ArrayBuffer>('pack_demo_read', { session: pack.session, path, vanilla: true }).catch(() => undefined));
  };
  // Grid thumbnails (at most 128 px, so never a full-size image): requests made in the same
  // frame go to the backend as one batch. Failed ones are not kept, so they are asked again.
  const thumbs = boundedCache<Thumb>(CACHE_BUDGET.thumbs, (t) => (t.data ? t.data.data.byteLength : t.width ? 0 : -1));
  let queue: { path: string; resolve: (t: Thumb) => void }[] = [];
  let flushing = false;
  const flush = () => {
    flushing = false;
    const batch = queue.splice(0, 96);
    if (queue.length) { flushing = true; requestAnimationFrame(flush); }
    if (!batch.length) return;
    invoke<ArrayBuffer>('pack_demo_thumbs', { session: pack.session, paths: batch.map((b) => b.path), max: 128 }).then((buffer) => {
      const view = new DataView(buffer);
      let at = 0;
      for (const item of batch) {
        const width = view.getUint32(at, true), height = view.getUint32(at + 4, true);
        at += 8;
        const size = width * height * 4;
        item.resolve({ width, height, data: size ? new ImageData(new Uint8ClampedArray(buffer, at, size).slice(), width, height) : undefined });
        at += size;
      }
    }, () => { for (const item of batch) item.resolve({ width: 0, height: 0 }); });
  };
  const thumb = (path: string) => thumbs.get(path, () => {
    if (!flushing) { flushing = true; requestAnimationFrame(flush); }
    return new Promise<Thumb>((resolve) => queue.push({ path, resolve }));
  });
  const decodeImage = async (b: ArrayBuffer | undefined) => {
    if (!b) return undefined;
    const url = URL.createObjectURL(new Blob([b], { type: 'image/png' }));
    const image = new Image(); image.src = url;
    try { await image.decode(); return image; } finally { URL.revokeObjectURL(url); }
  };
  let report: Promise<RefReport> | undefined;
  let stackReport: Promise<StackReport> | undefined;
  const mime = (path: string) => (path.endsWith('.png') ? 'image/png' : path.endsWith('.ogg') ? 'audio/ogg' : 'application/octet-stream');
  return {
    pack,
    has: (path: string) => paths.has(path),
    asset,
    assetJson: async (path: string) => { const b = await asset(path); return b ? JSON.parse(new TextDecoder().decode(b).replace(/^﻿/, '')) as unknown : undefined; },
    assetImage: async (path: string) => decodeImage(await asset(path)),
    vanillaRead,
    vanillaImage: async (path: string) => decodeImage(await vanillaRead(path)),
    vanillaText: async (path: string) => { const b = await vanillaRead(path); return b ? new TextDecoder().decode(b).replace(/^﻿/, '') : undefined; },
    thumb,
    /** Reference check (missing textures, broken model refs), run once per session. */
    check: () => (report ??= invoke<RefReport>('pack_demo_check', { session: pack.session })),
    /** The instance's enabled pack stack (options.txt), read once per session. */
    stack: () => (stackReport ??= invoke<StackReport>('pack_demo_stack', { session: pack.session })),
    read,
    text: async (path: string) => new TextDecoder().decode(await read(path)).replace(/^﻿/, ''),
    json: async <T = unknown>(path: string): Promise<T> => JSON.parse(new TextDecoder().decode(await read(path)).replace(/^﻿/, '')) as T,
    /** A new object URL for one file; the caller revokes it when done. */
    url: async (path: string) => URL.createObjectURL(new Blob([await read(path)], { type: mime(path) })),
    /** Cache sizes, for the memory notes. */
    stats: () => ({ files: bytes.stats(), vanillaFiles: vanillaBytes.stats(), thumbs: thumbs.stats() }),
    close: () => {
      bytes.clear(); vanillaBytes.clear(); thumbs.clear();
      void invoke('pack_demo_close', { session: pack.session }).catch(() => {});
    },
  };
}

export type PackSession = ReturnType<typeof packSession>;
