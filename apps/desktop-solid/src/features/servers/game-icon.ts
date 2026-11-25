// The icon Minecraft's multiplayer list shows for a server while Vesta Server answers for it
// (asleep, stopped, starting). Vesta Server keeps it in the server list message document as
// `normalIconPng`; without one it draws a plain placeholder. This makes it the same picture
// the launcher shows: the server's own icon, or the art made from its name.
import type { ConnectionId } from './native';
import type { MotdDocument } from './native-presence';
import { seedServerResource } from './resources';
import { motdPolicyResource } from './server-resources';
import { serverCommand } from './store';
import { newIntentId } from './model';

/** Minecraft's server icon size. */
export const GAME_ICON_SIZE = 64;
/**
 * Vesta Server re-encodes the icon and drops it for its placeholder when the result is over
 * 4096 bytes, so stay under that with room for its own encoder.
 */
export const GAME_ICON_MAX_BYTES = 3800;

const loadImage = (src: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = () => reject(new Error('unreadable image'));
  image.src = src;
});

const toBase64 = async (blob: Blob) => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
};

/** Fewer colour steps per channel compress better; used only when the full picture is too big. */
function posterize(data: Uint8ClampedArray, levels: number) {
  const step = 255 / (levels - 1);
  for (let index = 0; index < data.length; index += 4) {
    for (let channel = 0; channel < 3; channel++) data[index + channel] = Math.round(Math.round(data[index + channel]! / step) * step);
    data[index + 3] = 255;
  }
}

/**
 * Any image (the generated SVG art or an uploaded PNG) as a 64×64 PNG in base64, small enough
 * for Vesta Server to serve. Null when even a simplified version is too big.
 */
export async function gameIconPng(src: string): Promise<string | null> {
  const image = await loadImage(src);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = GAME_ICON_SIZE;
  const context = canvas.getContext('2d');
  if (!context) return null;
  const side = Math.min(image.naturalWidth || GAME_ICON_SIZE, image.naturalHeight || GAME_ICON_SIZE);
  const sx = ((image.naturalWidth || side) - side) / 2, sy = ((image.naturalHeight || side) - side) / 2;
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, sx, sy, side, side, 0, 0, GAME_ICON_SIZE, GAME_ICON_SIZE);
  const original = context.getImageData(0, 0, GAME_ICON_SIZE, GAME_ICON_SIZE);
  for (const levels of [0, 32, 16, 8]) {
    if (levels) {
      const copy = new ImageData(new Uint8ClampedArray(original.data), GAME_ICON_SIZE, GAME_ICON_SIZE);
      posterize(copy.data, levels);
      context.putImageData(copy, 0, 0);
    }
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (blob && blob.size <= GAME_ICON_MAX_BYTES) return toBase64(blob);
  }
  return null;
}

export type GameIconResult = 'set' | 'kept' | 'unchanged' | 'too-big';

/**
 * Puts `next` in Minecraft's server list. Without `force` it only replaces an empty icon or
 * the one Vesta made from `previous`, so an icon someone set on purpose is never overwritten.
 * Errors (offline, no permission, a stale revision) reject for the caller to report.
 */
export async function syncGameIcon(id: ConnectionId, next: string, options: { previous?: string | null; force?: boolean } = {}): Promise<GameIconResult> {
  const current = await serverCommand((client) => client.motdPolicy(id));
  const existing = current.document.normalIconPng;
  if (existing && !options.force) {
    const previous = options.previous ? await gameIconPng(options.previous).catch(() => null) : null;
    if (existing !== previous) return 'kept';
  }
  const icon = await gameIconPng(next);
  if (!icon) return 'too-big';
  if (icon === existing) return 'unchanged';
  const document: MotdDocument = { ...current.document, normalIconPng: icon };
  seedServerResource(id, motdPolicyResource, await serverCommand((client) => client.updateMotdPolicy(id, document, current.revision, newIntentId())));
  return 'set';
}
