// DEMO (VES-241): resource pack_format → release versions (minecraft.wiki "Pack format").
// Numbers between rows are snapshot formats. Not verified against game jars.
export const releases: [format: number, versions: string][] = [
  [1, '1.6.1–1.8.9'], [2, '1.9–1.10.2'], [3, '1.11–1.12.2'], [4, '1.13–1.14.4'], [5, '1.15–1.16.1'],
  [6, '1.16.2–1.16.5'], [7, '1.17'], [8, '1.18'], [9, '1.19–1.19.2'], [12, '1.19.3'], [13, '1.19.4'],
  [15, '1.20–1.20.1'], [18, '1.20.2'], [22, '1.20.3–1.20.4'], [32, '1.20.5–1.20.6'], [34, '1.21–1.21.1'],
  [42, '1.21.2–1.21.3'], [46, '1.21.4'], [55, '1.21.5'], [63, '1.21.6'], [64, '1.21.7–1.21.8'],
  [69, '1.21.9–1.21.10'], [75, '1.21.11'], [84, '26.1'], [88, '26.2'], [97.1, '26.3'],
];

const major = (value: string) => Number.parseFloat(value);

/** "1.20–1.20.1", "snapshot after 1.21.4", or undefined for nonsense. */
export function versionsFor(format: string): string | undefined {
  const value = major(format);
  if (!Number.isFinite(value)) return undefined;
  // Minor versions are compatible, so 69.3 is still 1.21.9–1.21.10.
  const exact = releases.find(([f]) => Math.floor(f) === Math.floor(value));
  if (exact) return exact[1];
  const before = [...releases].reverse().find(([f]) => f < value);
  if (!before) return undefined;
  return before === releases[releases.length - 1] ? `newer than ${before[1]}` : `snapshot after ${before[1]}`;
}

/** Human label for the range a pack declares, newest field first. */
export function declaredRange(format: { packFormat?: string | null; minFormat?: string | null; maxFormat?: string | null; supportedFormats?: string | null }) {
  const min = format.minFormat ?? format.supportedFormats?.split('-')[0] ?? format.packFormat ?? undefined;
  const max = format.maxFormat ?? format.supportedFormats?.split('-')[1] ?? min;
  if (!min) return undefined;
  const from = versionsFor(min);
  const to = max ? versionsFor(max) : undefined;
  return { min, max: max ?? min, label: from && to && from !== to ? `${from.split('–')[0]} to ${to.split('–').at(-1)}` : from };
}

/** Compares dotted versions over `b`'s length, so "26.1" covers "26.1.2". */
function compareTo(version: string, bound: string) {
  const a = version.split('.').map(Number), b = bound.split('.').map(Number);
  for (let i = 0; i < b.length; i++) { const d = (a[i] ?? 0) - b[i]; if (d) return d; }
  return 0;
}

/** Resource pack format a release uses (1.21.1 -> 34), or undefined for snapshots and unknowns. */
export function formatForVersion(version: string): number | undefined {
  if (!/^\d+(\.\d+)+$/.test(version)) return undefined;
  for (const [format, label] of releases) {
    const [low, high = low] = label.split('–');
    if (compareTo(version, low) >= 0 && compareTo(version, high) <= 0) return Math.floor(format);
  }
  return undefined;
}
