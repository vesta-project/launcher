// Small PNG pictures for fixture mode (server icons, image previews). Stored (uncompressed)
// deflate blocks keep it dependency free; the files are only a few hundred KiB at most.

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array) {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array) {
  let a = 1, b = 0;
  for (const byte of bytes) { a = (a + byte) % 65521; b = (b + a) % 65521; }
  return ((b << 16) | a) >>> 0;
}

const u32 = (value: number) => [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];

function chunk(type: string, data: Uint8Array) {
  const body = new Uint8Array(4 + data.length);
  body.set([...type].map((char) => char.charCodeAt(0)), 0);
  body.set(data, 4);
  return [...u32(data.length), ...body, ...u32(crc32(body))];
}

/** Zlib stream of stored blocks (at most 65535 bytes each). */
function zlibStored(raw: Uint8Array) {
  const out: number[] = [0x78, 0x01];
  for (let offset = 0; offset < raw.length || offset === 0; offset += 0xffff) {
    const block = raw.subarray(offset, offset + 0xffff);
    const last = offset + 0xffff >= raw.length ? 1 : 0;
    out.push(last, block.length & 0xff, block.length >>> 8, ~block.length & 0xff, (~block.length >>> 8) & 0xff);
    for (const byte of block) out.push(byte);
    if (!raw.length) break;
  }
  out.push(...u32(adler32(raw)));
  return new Uint8Array(out);
}

/** An RGB PNG drawn by `pixel(x, y)`, as base64 without a data URL prefix. */
export function fixturePng(width: number, height: number, pixel: (x: number, y: number) => [number, number, number]): string {
  const raw = new Uint8Array(height * (1 + width * 3));
  let index = 0;
  for (let y = 0; y < height; y++) {
    raw[index++] = 0;
    for (let x = 0; x < width; x++) {
      const [r, g, b] = pixel(x, y);
      raw[index++] = r; raw[index++] = g; raw[index++] = b;
    }
  }
  const header = new Uint8Array([...u32(width), ...u32(height), 8, 2, 0, 0, 0]);
  const bytes = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk('IHDR', header), ...chunk('IDAT', zlibStored(raw)), ...chunk('IEND', new Uint8Array()),
  ]);
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
}

/** A blocky grass-and-dirt tile, like a hand-made server-icon.png. */
export const fixtureGameIcon = () => fixturePng(64, 64, (x, y) => {
  const cell = ((x >> 3) * 7 + (y >> 3) * 13) % 5;
  if (y < 20) return [74 + cell * 9, 160 + cell * 8, 60 + cell * 4];
  return [121 + cell * 8, 85 + cell * 6, 58 + cell * 4];
});

/** A wide sunset landscape for the Files preview. */
export const fixtureLandscape = (width = 480, height = 270) => fixturePng(width, height, (x, y) => {
  const t = y / height;
  const hill = height * (0.62 + 0.08 * Math.sin(x / 37) + 0.04 * Math.sin(x / 11));
  if (y > hill) return [46 + ((x >> 4) % 3) * 6, 92 + ((y >> 4) % 2) * 8, 52];
  const sun = Math.hypot(x - width * 0.7, y - height * 0.45) < height * 0.12;
  if (sun) return [255, 214, 140];
  return [Math.round(250 - t * 120), Math.round(150 - t * 60), Math.round(120 + t * 90)];
});
