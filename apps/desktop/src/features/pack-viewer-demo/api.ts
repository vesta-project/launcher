// DEMO (VES-241): thin client for the dev-only pack viewer commands in
// crates/vesta-launcher/src/pack_viewer_demo. Bytes are fetched per file, on demand.
import { invoke } from '@tauri-apps/api/core';

export type PackCategory = 'textures' | 'texture-meta' | 'models' | 'lang' | 'sounds' | 'meta' | 'other';

export interface PackEntry {
  path: string;
  size: number;
  category: PackCategory;
  namespace?: string | null;
  overlay?: string | null;
}

export interface PackOpened {
  session: number;
  name: string;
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
  const mime = (path: string) => (path.endsWith('.png') ? 'image/png' : path.endsWith('.ogg') ? 'audio/ogg' : 'application/octet-stream');
  return {
    pack,
    has: (path: string) => paths.has(path),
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
