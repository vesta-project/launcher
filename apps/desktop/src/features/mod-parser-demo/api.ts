// DEMO (VES-242): thin client for the dev-only mod parser commands in
// crates/vesta-launcher/src/mod_parser_demo. Assets go through a pack viewer session (VES-241).
import { invoke } from '@tauri-apps/api/core';
import { packSession, type PackOpened, type Thumb } from '../pack-viewer-demo/api';

export interface Dependency { id: string; kind: 'required' | 'optional' | 'recommends' | 'suggests' | 'incompatible' | 'discouraged'; range?: string | null; side?: string | null }
export interface ModMeta {
  loader: 'fabric' | 'quilt' | 'forge' | 'neoforge' | 'legacy-forge';
  source: string;
  id: string;
  name?: string | null;
  version?: string | null;
  description?: string | null;
  authors: string[];
  license?: string | null;
  icon?: string | null;
  minecraft?: string | null;
  loaderVersion?: string | null;
  environment?: string | null;
  dependencies: Dependency[];
  provides: string[];
  entrypoints: [string, string[]][];
  mixins: string[];
  accessWidener?: string | null;
  jars: string[];
  homepage?: string | null;
  warnings: string[];
}
export interface Thing { id: string; item: boolean; block: boolean; name?: string | null; itemModel?: string | null; blockstate?: string | null; loot?: string | null; seen: string[] }
export interface Tag { id: string; registry: string; path: string; replace: boolean; values: string[] }
export interface Loot { id: string; path: string; kind: string; drops: string[] }
export interface DataFile { id: string; kind: string; path: string }
/** Any of these: `ns:item` or `#ns:tag`. Empty = unreadable ingredient. */
export type Ingredient = string[];
export interface Recipe {
  id: string;
  path: string;
  kind: string;
  family: 'shaped' | 'shapeless' | 'cooking' | 'stonecutting' | 'smithing' | 'special' | 'other';
  width: number;
  height: number;
  slots: (Ingredient | null)[];
  result?: { id: string; count: number } | null;
  cookingTime?: number | null;
  experience?: number | null;
  group?: string | null;
  conditional: boolean;
  error?: string | null;
}
export interface ContentIndex {
  namespaces: { name: string; assets: number; data: number }[];
  counts: Record<string, number>;
  things: Thing[];
  lang: { languages: string[]; entries: number };
  soundEvents: string[];
  tags: Tag[];
  loot: Loot[];
  recipes: Recipe[];
  advancements: DataFile[];
  worldgen: DataFile[];
  otherData: Record<string, number>;
  invalid: [string, string][];
}
export interface JarReport { file: string; size: number; metas: ModMeta[]; nested: JarReport[]; content: ContentIndex; error?: string | null; millis: number }
export interface InstanceInfo { id: number; name: string; minecraftVersion: string; loader?: string | null; loaderVersion?: string | null }
export interface ModOpened { handle: number; pack: PackOpened; report: JarReport; instance: InstanceInfo; disabled: boolean; openMillis: number }

export interface Warning { kind: string; severity: 'error' | 'warning' | 'info'; message: string; file?: string | null; reference?: string | null }
export interface Warnings { list: Warning[]; counts: Record<string, number>; unverified: number; instanceChecked: boolean; vanillaChecked: boolean; millis: number }

export interface InstanceJar { file: string; size: number; enabled: boolean; cached: boolean }
export interface ModRow {
  file: string; enabled: boolean; size: number; ids: string[]; name?: string | null; version?: string | null; formats: string[];
  namespaces: string[]; counts: Record<string, number>; nested: number; warnings: Record<string, number>; unverified: number; error?: string | null; parseMillis: number;
}
export interface Provider { file: string; version?: string | null; nested?: string | null }
export interface InstanceReport {
  mods: ModRow[];
  totals: Record<string, number>;
  namespaces: { name: string; owners: string[]; files: string[]; expected: boolean }[];
  fileCollisions: { a: string; b: string; count: number; samples: string[] }[];
  duplicates: { id: string; kind: 'duplicate' | 'jij-clash' | 'jij-shadowed'; providers: Provider[] }[];
  warnings: Record<string, number>;
  warningList: [string, Warning][];
  vanillaChecked: boolean;
  timings: Record<string, number>;
}

export const warningLabels: Record<string, string> = {
  'unmet-dependency': 'Unmet dependencies',
  incompatible: 'Incompatible mods',
  'version-mismatch': 'Wrong Minecraft version',
  'wrong-loader': 'Wrong loader',
  'missing-texture': 'Missing textures',
  'missing-model': 'Missing models',
  'no-model': 'Items or blocks without models',
  'broken-recipe': 'Broken recipe references',
  'invalid-file': 'Invalid files',
};

export const instanceList = (instanceId: number) => invoke<InstanceJar[]>('mod_demo_instance_list', { instanceId });
export const instanceIndex = (instanceId: number, files: string[]) => invoke<{ indexed: number; errors: [string, string][]; millis: number }>('mod_demo_instance_index', { instanceId, files });
export const instanceReport = (instanceId: number) => invoke<InstanceReport>('mod_demo_instance_report', { instanceId });

/** One open mod: its pack session (assets), report, and batched item icons. */
export async function openMod(instanceId: number, resourceId: number) {
  const opened = await invoke<ModOpened>('mod_demo_open', { instanceId, resourceId });
  const pack = packSession(opened.pack);
  const icons = new Map<string, Promise<Thumb>>();
  let queue: { id: string; resolve: (t: Thumb) => void }[] = [];
  let flushing = false;
  const flush = () => {
    flushing = false;
    const batch = queue.splice(0, 128);
    if (queue.length) { flushing = true; requestAnimationFrame(flush); }
    if (!batch.length) return;
    invoke<ArrayBuffer>('mod_demo_icons', { handle: opened.handle, ids: batch.map((b) => b.id), max: 32 }).then((buffer) => {
      const view = new DataView(buffer);
      let at = 0;
      for (const item of batch) {
        const width = view.getUint32(at, true), height = view.getUint32(at + 4, true);
        at += 8;
        const size = width * height * 4;
        item.resolve({ width, height, data: size ? new ImageData(new Uint8ClampedArray(buffer, at, size).slice(), width, height) : undefined });
        at += size;
      }
    }, () => { for (const item of batch) { icons.delete(item.id); item.resolve({ width: 0, height: 0 }); } });
  };
  /** Item icon by id (`ns:id`); tags have none. */
  const icon = (id: string) => {
    let pending = icons.get(id);
    if (!pending) {
      pending = new Promise<Thumb>((resolve) => queue.push({ id, resolve }));
      icons.set(id, pending);
      if (!flushing) { flushing = true; requestAnimationFrame(flush); }
    }
    return pending;
  };
  return {
    ...opened,
    pack,
    icon,
    /** Forget cached icons (after the instance index makes other mods' textures resolvable). */
    resetIcons: () => icons.clear(),
    warnings: () => invoke<Warnings>('mod_demo_warnings', { handle: opened.handle }),
    readNested: (chain: string[], path: string) => invoke<ArrayBuffer>('mod_demo_read_nested', { handle: opened.handle, chain, path }),
    close: () => { pack.close(); void invoke('mod_demo_close', { handle: opened.handle }).catch(() => {}); },
  };
}

export type ModSession = Awaited<ReturnType<typeof openMod>>;

/** Lang lookups across this mod: display names by item id. */
export function namesOf(report: JarReport) {
  const names = new Map<string, string>();
  const walk = (r: JarReport) => { for (const t of r.content.things) if (t.name) names.set(t.id, t.name); r.nested.forEach(walk); };
  walk(report);
  return names;
}

/** Pretty id for a slot: `minecraft:stick` -> `stick`, keeps other namespaces. */
export const shortId = (id: string) => id.replace(/^#?minecraft:/, (m) => (m.startsWith('#') ? '#' : ''));
