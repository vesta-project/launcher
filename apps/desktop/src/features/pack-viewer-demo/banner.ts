// DEMO (VES-241): the header art for a pack, woven from its own textures. Picks up to 48
// square block and item textures (the pack's own first, vanilla copies last), lays them on a
// seeded grid so the same pack always gets the same banner, and returns an object URL.
import { innerPath, type PackEntry, type PackSession } from './api';

const COLUMNS = 40;
const ROWS = 6;
const CELL = 32;

/** Stable per pack, so reopening shows the same weave. */
function seeded(text: string) {
  let seed = 2166136261;
  for (let i = 0; i < text.length; i++) seed = Math.imul(seed ^ text.charCodeAt(i), 16777619);
  return () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
}

/** Blocks, then items, then OptiFine tiles (CTM, CIT, random mobs), then other textures; the pack's own first. */
const kindOf = (path: string) =>
  /\/textures\/blocks?\//.test(path) ? 0 : /\/textures\/items?\//.test(path) ? 1 : /\/(optifine|mcpatcher)\/(ctm|cit|random|mob)\//.test(path) ? 2 : 3;
const rank = (entry: PackEntry) => {
  const own = entry.vanilla === 'same' ? 2 : entry.vanilla === 'changed' ? 0 : 1;
  return kindOf(innerPath(entry)) * 3 + own;
};
/** Fonts, GUI sheets, colour maps and skies read as noise in a weave. */
const noise = /\/(font|gui|colormap|misc|environment|map|painting)\//;

/** Candidate textures for the weave, best first. */
export function bannerTextures(session: PackSession, limit = 48) {
  return session.pack.entries
    .filter((e) => e.path.endsWith('.png') && !session.has(`${e.path}.mcmeta`) && /\/(textures|optifine|mcpatcher)\//.test(innerPath(e)) && !noise.test(innerPath(e)))
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, limit);
}

export async function packBanner(session: PackSession): Promise<string | undefined> {
  const picks = bannerTextures(session);
  if (picks.length < 4) return undefined;
  const thumbs = await Promise.all(picks.map((e) => session.thumb(e.path)));
  // Square, opaque-enough tiles only: strips (animations without .mcmeta) and huge sheets read as noise.
  const tiles = thumbs.flatMap((t) => {
    if (!t.data || t.width !== t.height) return [];
    const canvas = document.createElement('canvas');
    canvas.width = t.width; canvas.height = t.height;
    canvas.getContext('2d')!.putImageData(t.data, 0, 0);
    return [canvas];
  });
  if (tiles.length < 4) return undefined;
  const random = seeded(session.pack.name);
  const canvas = document.createElement('canvas');
  canvas.width = COLUMNS * CELL; canvas.height = ROWS * CELL;
  const ctx = canvas.getContext('2d')!;
  // Blocks tile edge to edge like a wall; a gap here and there lets the shade through.
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLUMNS; x++) {
      if (random() < 0.08) continue;
      const tile = tiles[Math.floor(random() * tiles.length)];
      ctx.imageSmoothingEnabled = tile.width > CELL;
      ctx.drawImage(tile, x * CELL, y * CELL, CELL, CELL);
    }
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  return blob ? URL.createObjectURL(blob) : undefined;
}
