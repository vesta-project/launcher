// DEMO (VES-241): per-codepoint glyph sources for the font view: `legacy_unicode` (256-glyph
// page PNGs plus a glyph_sizes.bin) and `unihex` (GNU Unifont .hex files inside a zip). Both
// are drawn at half scale like the game (16px source rows -> 8 game pixels).
import type { PackSession } from './api';

export interface Glyph {
  image: CanvasImageSource;
  sx: number; sy: number; sw: number; sh: number;
  /** Advance in game pixels (8 = line height). */
  advance: number;
  /** Drawn width in game pixels. */
  width: number;
}

export interface GlyphSource {
  type: 'legacy_unicode' | 'unihex';
  label: string;
  /** Pages (codepoint >> 8) with at least one glyph, with their glyph counts. */
  pages: Map<number, number>;
  glyph: (cp: number) => Glyph | undefined;
  /** Draws a 16x16 page into a canvas, one cell per codepoint (cellW x 16 px). */
  page: (page: number) => { canvas: HTMLCanvasElement; cellW: number };
  notes: string[];
}

const splitId = (id: string): [string, string] => { const at = id.indexOf(':'); return at < 0 ? ['minecraft', id] : [id.slice(0, at), id.slice(at + 1)]; };
const hex2 = (n: number) => n.toString(16).padStart(2, '0');

// --- legacy_unicode --------------------------------------------------------------------------

export async function legacyUnicode(session: PackSession, provider: { sizes?: string; template?: string }): Promise<GlyphSource> {
  const notes: string[] = [];
  const [sns, spath] = splitId(provider.sizes ?? 'minecraft:font/glyph_sizes.bin');
  const sizes = new Uint8Array((await session.asset(`assets/${sns}/${spath}`).catch(() => undefined)) ?? new ArrayBuffer(0));
  if (sizes.length < 65536) notes.push(`${provider.sizes ?? 'glyph_sizes.bin'} is missing or short (${sizes.length} of 65536 bytes): glyph widths fall back to full cells`);
  const [tns, tpath] = splitId(provider.template ?? 'minecraft:font/unicode_page_%s.png');
  const pagePath = (page: number) => `assets/${tns}/textures/${tpath.replace('%s', hex2(page))}`;
  // Only the pack is listed; a client jar from 1.20+ has no unicode pages.
  const present = Array.from({ length: 256 }, (_, page) => page).filter((page) => session.has(pagePath(page)));
  if (!present.length) notes.push(`No ${tpath.replace('%s', 'XX')} pages in the pack`);
  const images = new Map<number, HTMLImageElement>();
  await Promise.all(present.map(async (page) => {
    const image = await session.assetImage(pagePath(page)).catch(() => undefined);
    if (image) images.set(page, image);
  }));
  const pages = new Map<number, number>();
  for (const page of images.keys()) {
    let count = 0;
    for (let i = 0; i < 256; i++) if (sizes.length < 65536 || sizes[(page << 8) | i]) count++;
    pages.set(page, count);
  }
  const span = (cp: number) => {
    if (sizes.length < 65536) return { start: 0, end: 15 };
    const b = sizes[cp];
    return b ? { start: b >> 4, end: b & 15 } : undefined;
  };
  return {
    type: 'legacy_unicode',
    label: `legacy_unicode ${provider.template ?? ''}`,
    pages,
    notes,
    glyph(cp) {
      const image = images.get(cp >> 8);
      const s = span(cp);
      if (!image || !s || cp > 0xffff) return undefined;
      const cell = image.width / 16;
      const px = cell / 16;
      const col = cp & 15, row = (cp >> 4) & 15;
      const w = s.end - s.start + 1;
      return { image, sx: col * cell + s.start * px, sy: row * cell, sw: w * px, sh: cell, width: w / 2, advance: w / 2 + 1 };
    },
    page(page) {
      const image = images.get(page);
      const canvas = document.createElement('canvas');
      canvas.width = 256; canvas.height = 256;
      if (image) { const ctx = canvas.getContext('2d')!; ctx.imageSmoothingEnabled = false; ctx.drawImage(image, 0, 0, 256, 256); }
      return { canvas, cellW: 16 };
    },
  };
}

// --- unihex ----------------------------------------------------------------------------------

/** Minimal zip reader: stored and deflated entries, via the browser's DecompressionStream. */
async function unzip(bytes: ArrayBuffer, wanted: (name: string) => boolean, budget = 64 * 1024 * 1024): Promise<Map<string, Uint8Array>> {
  const view = new DataView(bytes);
  const out = new Map<string, Uint8Array>();
  let eocd = -1;
  for (let i = bytes.byteLength - 22; i >= Math.max(0, bytes.byteLength - 65558); i--) if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a zip (no end of central directory)');
  const count = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('bad zip central directory');
    const method = view.getUint16(at + 10, true);
    const compressed = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameLen = view.getUint16(at + 28, true), extraLen = view.getUint16(at + 30, true), commentLen = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(bytes, at + 46, nameLen));
    at += 46 + nameLen + extraLen + commentLen;
    if (!wanted(name)) continue;
    total += size;
    if (total > budget) throw new Error(`hex files exceed ${budget / 1024 / 1024} MB uncompressed`);
    const dataAt = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = new Uint8Array(bytes, dataAt, compressed);
    if (method === 0) out.set(name, data);
    else if (method === 8) out.set(name, new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()));
    else throw new Error(`${name}: unsupported zip method ${method}`);
  }
  return out;
}

interface SizeOverride { from: string; to: string; left: number; right: number }

export async function unihex(session: PackSession, provider: { hex_file?: string; size_overrides?: SizeOverride[] }): Promise<GlyphSource> {
  const notes: string[] = [];
  const [ns, path] = splitId(provider.hex_file ?? '');
  const bytes = provider.hex_file ? await session.asset(`assets/${ns}/${path}`).catch(() => undefined) : undefined;
  const rows = new Map<number, string>();
  if (!bytes) {
    notes.push(`${provider.hex_file ?? '(no hex_file)'} is not in the pack or the client jar. Vanilla 1.20+ ships unifont through the asset index, which this demo doesn't read.`);
  } else {
    const files = await unzip(bytes, (name) => name.endsWith('.hex'));
    if (!files.size) notes.push(`${provider.hex_file} has no .hex files`);
    for (const data of files.values()) {
      for (const line of new TextDecoder().decode(data).split('\n')) {
        const m = /^([0-9a-fA-F]{4,6}):([0-9a-fA-F]+)\s*$/.exec(line);
        // 16 rows of 8, 16, 24 or 32 bits.
        if (m && [32, 64, 96, 128].includes(m[2].length)) rows.set(parseInt(m[1], 16), m[2]);
      }
    }
  }
  const overrides = (provider.size_overrides ?? []).map((o) => ({ from: o.from?.codePointAt(0) ?? 0, to: o.to?.codePointAt(0) ?? 0, left: o.left, right: o.right }));
  const cache = new Map<number, { canvas: HTMLCanvasElement; left: number; right: number } | undefined>();
  const draw = (cp: number) => {
    if (cache.has(cp)) return cache.get(cp);
    const data = rows.get(cp);
    if (!data) { cache.set(cp, undefined); return undefined; }
    const bits = data.length / 4; // per row
    const canvas = document.createElement('canvas');
    canvas.width = bits; canvas.height = 16;
    const ctx = canvas.getContext('2d')!;
    const img = ctx.createImageData(bits, 16);
    let left = bits, right = -1;
    for (let y = 0; y < 16; y++) {
      const row = data.slice((y * bits) / 4, ((y + 1) * bits) / 4);
      for (let x = 0; x < bits; x++) {
        if (!((parseInt(row[x >> 2], 16) >> (3 - (x & 3))) & 1)) continue;
        img.data.set([255, 255, 255, 255], (y * bits + x) * 4);
        left = Math.min(left, x); right = Math.max(right, x);
      }
    }
    ctx.putImageData(img, 0, 0);
    const o = overrides.find((r) => cp >= r.from && cp <= r.to);
    const entry = o ? { canvas, left: o.left, right: o.right } : { canvas, left: right < 0 ? 0 : left, right: right < 0 ? -1 : right };
    cache.set(cp, entry);
    return entry;
  };
  const pages = new Map<number, number>();
  for (const cp of rows.keys()) pages.set(cp >> 8, (pages.get(cp >> 8) ?? 0) + 1);
  if (rows.size) notes.push(`${rows.size.toLocaleString()} glyphs from ${provider.hex_file}`);
  return {
    type: 'unihex',
    label: `unihex ${provider.hex_file ?? ''}`,
    pages,
    notes,
    glyph(cp) {
      const g = draw(cp);
      if (!g) return undefined;
      const w = g.right - g.left + 1;
      // Blank glyphs (spaces) still advance.
      if (w <= 0) return { image: g.canvas, sx: 0, sy: 0, sw: 0, sh: 16, width: 0, advance: (g.canvas.width / 2) + 1 };
      return { image: g.canvas, sx: g.left, sy: 0, sw: w, sh: 16, width: w / 2, advance: w / 2 + 1 };
    },
    page(page) {
      let cellW = 16;
      for (let i = 0; i < 256; i++) { const d = rows.get((page << 8) | i); if (d) cellW = Math.max(cellW, d.length / 4); }
      const canvas = document.createElement('canvas');
      canvas.width = cellW * 16; canvas.height = 256;
      const ctx = canvas.getContext('2d')!;
      for (let i = 0; i < 256; i++) {
        const g = draw((page << 8) | i);
        if (g) ctx.drawImage(g.canvas, (i & 15) * cellW, (i >> 4) * 16);
      }
      return { canvas, cellW };
    },
  };
}
