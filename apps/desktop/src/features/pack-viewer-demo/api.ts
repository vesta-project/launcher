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

/** One open pack: caches bytes and object URLs until `close`. */
export function packSession(pack: PackOpened) {
  const bytes = new Map<string, Promise<ArrayBuffer>>();
  const urls = new Map<string, Promise<string>>();
  const paths = new Set(pack.entries.map((entry) => entry.path));
  const read = (path: string) => {
    let pending = bytes.get(path);
    if (!pending) {
      pending = invoke<ArrayBuffer>('pack_demo_read', { session: pack.session, path });
      bytes.set(path, pending);
      pending.catch(() => bytes.delete(path));
    }
    return pending;
  };
  const vanillaBytes = new Map<string, Promise<ArrayBuffer | undefined>>();
  /** Pack first, then the instance's client jar. Undefined when neither has it. */
  const asset = (path: string): Promise<ArrayBuffer | undefined> => {
    if (paths.has(path)) return read(path);
    return vanillaRead(path);
  };
  /** Reads the client jar's copy even when the pack overrides it (for comparisons). */
  const vanillaRead = (path: string): Promise<ArrayBuffer | undefined> => {
    if (!pack.vanillaVersion) return Promise.resolve(undefined);
    let pending = vanillaBytes.get(path);
    if (!pending) {
      pending = invoke<ArrayBuffer>('pack_demo_read', { session: pack.session, path, vanilla: true }).catch(() => undefined);
      vanillaBytes.set(path, pending);
    }
    return pending;
  };
  // Grid thumbnails: requests made in the same frame go to the backend as one batch.
  const thumbs = new Map<string, Promise<Thumb>>();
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
    }, () => { for (const item of batch) { thumbs.delete(item.path); item.resolve({ width: 0, height: 0 }); } });
  };
  const thumb = (path: string) => {
    let pending = thumbs.get(path);
    if (!pending) {
      pending = new Promise<Thumb>((resolve) => queue.push({ path, resolve }));
      thumbs.set(path, pending);
      // Bounded: drop the oldest entries past 4000 (HD packs are ~64 KB per thumbnail).
      if (thumbs.size > 4000) thumbs.delete(thumbs.keys().next().value!);
      if (!flushing) { flushing = true; requestAnimationFrame(flush); }
    }
    return pending;
  };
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
    url: (path: string) => {
      let pending = urls.get(path);
      if (!pending) {
        pending = read(path).then((buffer) => URL.createObjectURL(new Blob([buffer], { type: mime(path) })));
        urls.set(path, pending);
      }
      return pending;
    },
    close: () => {
      for (const url of urls.values()) void url.then(URL.revokeObjectURL, () => {});
      void invoke('pack_demo_close', { session: pack.session }).catch(() => {});
    },
  };
}

export type PackSession = ReturnType<typeof packSession>;
