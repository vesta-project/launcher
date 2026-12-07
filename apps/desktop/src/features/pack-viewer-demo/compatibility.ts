// DEMO (VES-241): compatible / partially compatible / incompatible verdict for a pack on the
// instance's Minecraft version. Mirrors how the game decides (exact pack_format before 1.20.2,
// the declared range after; overlays from 1.20.2) and adds what the game doesn't warn about:
// pre-1.13 folders, .lang files, and overrides of names this version doesn't have.
import { innerPath, type PackOpened } from './api';
import { declaredRange, formatForVersion, versionsFor } from './format-versions';

export type VerdictLevel = 'compatible' | 'partial' | 'incompatible' | 'unknown';
export interface Verdict {
  level: VerdictLevel;
  headline: string;
  reasons: string[];
  activeOverlays: string[];
}

/** First version 1.20.2 (format 18) reads supported_formats and overlays. */
const RANGE_AWARE = 18;

const parseRange = (formats: string): [number, number] => {
  const [a, b = a] = formats.split('-');
  return [Math.floor(Number.parseFloat(a)), Math.floor(Number.parseFloat(b))];
};
const versionsLabel = (min: number, max: number) => {
  const from = versionsFor(String(min))?.split('–')[0];
  const to = versionsFor(String(max))?.split('–').at(-1);
  return from && to ? (from === to ? from : `${from} to ${to}`) : undefined;
};

export function packVerdict(pack: PackOpened): Verdict {
  const mc = pack.minecraftVersion ?? undefined;
  const format = mc ? formatForVersion(mc) : undefined;
  const reasons: string[] = [];
  if (pack.mcmetaError) return { level: 'incompatible', headline: 'Minecraft refuses this pack', reasons: [`pack.mcmeta can't be read: ${pack.mcmetaError}`], activeOverlays: [] };
  if (pack.legacyTexturePack) return { level: 'incompatible', headline: 'Texture pack from before 1.6', reasons: ['It has no pack.mcmeta; versions since 1.6 need a converted resource pack.'], activeOverlays: [] };
  if (!mc || format === undefined) return { level: 'unknown', headline: "Can't tell", reasons: [`No pack format is known for ${mc ?? 'this instance'}'s version.`], activeOverlays: [] };

  const declared = declaredRange(pack.format);
  if (!declared) return { level: 'unknown', headline: "Can't tell", reasons: ['The pack declares no format.'], activeOverlays: [] };
  // Before 1.20.2 the game only compares pack_format, exactly.
  const own = pack.format.packFormat ? Math.floor(Number.parseFloat(pack.format.packFormat)) : undefined;
  const [min, max] = format < RANGE_AWARE && own !== undefined ? [own, own] : [Math.floor(Number.parseFloat(declared.min)), Math.floor(Number.parseFloat(declared.max))];
  const inRange = min <= format && format <= max;
  const rangeText = min === max ? `format ${min}` : `formats ${min} to ${max}`;
  const madeFor = versionsLabel(min, max);
  if (inRange) reasons.push(`${mc} uses format ${format}, inside the declared ${rangeText}.`);
  else reasons.push(`${mc} uses format ${format}; the pack declares ${rangeText}${madeFor ? ` (${madeFor})` : ''}. The game lists it as made for ${format < min ? 'a newer' : 'an older'} version and loads it only after a warning.`);
  if (format < RANGE_AWARE && pack.format.supportedFormats) reasons.push(`supported_formats (${pack.format.supportedFormats}) is ignored before 1.20.2; only pack_format counts.`);

  const activeOverlays: string[] = [];
  if (pack.overlays.length) {
    if (format < RANGE_AWARE) reasons.push(`${pack.overlays.length} overlay${pack.overlays.length === 1 ? '' : 's'} ignored: overlays need 1.20.2 or newer.`);
    else {
      for (const o of pack.overlays) {
        if (!o.formats) continue;
        const [a, b] = parseRange(o.formats);
        if (a <= format && format <= b) activeOverlays.push(o.directory);
      }
      reasons.push(activeOverlays.length
        ? `Overlay${activeOverlays.length === 1 ? '' : 's'} ${activeOverlays.join(', ')} appl${activeOverlays.length === 1 ? 'ies' : 'y'} on ${mc}; ${pack.overlays.length - activeOverlays.length} other${pack.overlays.length - activeOverlays.length === 1 ? '' : 's'} don't.`
        : `None of the ${pack.overlays.length} overlays target ${mc}.`);
    }
  }

  // Layout problems the game doesn't warn about.
  const issues: string[] = [];
  const base = pack.entries.filter((e) => !e.overlay || activeOverlays.includes(e.overlay));
  if (format >= 4) {
    const legacy = base.filter((e) => /^assets\/minecraft\/textures\/(blocks|items)\//.test(innerPath(e))).length;
    if (legacy) issues.push(`${legacy} textures sit in pre-1.13 folders (textures/blocks, textures/items) that ${mc} doesn't read.`);
    const lang = base.filter((e) => /\/lang\/[^/]+\.lang$/.test(innerPath(e))).length;
    if (lang) issues.push(`${lang} .lang language file${lang === 1 ? '' : 's'}: ${mc} only reads .json.`);
  }
  if (pack.vanillaVersion) {
    // Blockstates and item definitions are named after game ids, so a minecraft/ one the jar
    // doesn't have targets a block or item this version doesn't have (renamed, removed, or
    // newer). New model and texture names are fine: the pack's own files can point at them.
    const kinds = /^assets\/minecraft\/(blockstates|items)\/[^/]+\.json$/;
    const touched = base.filter((e) => kinds.test(innerPath(e)) && e.vanilla);
    const dead = touched.filter((e) => e.vanilla === 'new');
    if (dead.length) issues.push(`${dead.length} of ${touched.length} blockstate and item definitions are for blocks or items ${mc} doesn't have (renamed, removed, or newer), e.g. ${dead.slice(0, 3).map((e) => innerPath(e).split('/').slice(-2).join('/')).join(', ')}.`);
  }
  reasons.push(...issues);

  let level: VerdictLevel;
  if (!inRange) level = activeOverlays.length ? 'partial' : 'incompatible';
  else level = issues.length ? 'partial' : 'compatible';
  const headline = {
    compatible: `Compatible with ${mc}`,
    partial: `Partly compatible with ${mc}`,
    incompatible: `Not made for ${mc}`,
    unknown: "Can't tell",
  }[level];
  return { level, headline, reasons, activeOverlays };
}
