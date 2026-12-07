// DEMO (VES-242): dev-only mod inspector, in its own window (window.tsx). Opened from a mod's
// row menu in an instance (entry.tsx). Read-only; delete this folder to remove it.
//
// Built from the resource pack viewer's parts (features/pack-viewer-demo): the window shell,
// the instance-page banner woven from the jar's textures, the section sidebar, the keep-alive
// section deck, the file browser with its inspector, and the detail panel. Mod-only sections
// (items, recipes, data, metadata) use the same slots, cards and panels.
import type { JSX } from '@solidjs/web';
import { Show, For, createMemo, createSignal, onCleanup, onSettled, untrack } from 'solid-js';
import { Icon } from '../../components/icon';
import { Notice } from '../../components/notice';
import { useLoaded } from '../pack-viewer-demo/use-loaded';
import { stopSound } from '../pack-viewer-demo/lang-sounds';
import { packBanner } from '../pack-viewer-demo/banner';
import { Browser, SectionNav, ViewerBanner, createDeck, formatSize, sectionForCategory, sectionOf, type NavItem, type SectionId } from '../pack-viewer-demo/viewer';
import type { PackEntry } from '../pack-viewer-demo/api';
import { openMod, warningLabels, type JarReport, type ModMeta, type ModSession, type Warnings } from './api';
import { OverviewView } from './overview';
import { ItemsView } from './items';
import { RecipesView } from './recipes';
import { DataView, dataKinds, type DataKind } from './data';
import { MetadataView } from './metadata';
import '../../components/page-header.css';
import '../pack-viewer-demo/viewer.css';
import './mod-viewer.css';

/** Asset sections come straight from the pack viewer; the rest are the inspector's own. */
type AssetId = Extract<SectionId, 'textures' | 'models' | 'lang' | 'sounds' | 'all'>;
export type ModSectionId = 'overview' | 'items' | 'recipes' | AssetId | DataKind | 'metadata';
const assetIds: AssetId[] = ['textures', 'models', 'lang', 'sounds'];
const isAsset = (id: ModSectionId): id is AssetId => (assetIds as string[]).includes(id) || id === 'all';
const isData = (id: string): id is DataKind => id in dataKinds;

export interface ModTitle { name: string; icon?: string }

export function ModViewer(props: { instanceId: number; resourceId: number; titlebar: (title: () => ModTitle) => JSX.Element }) {
  const opened = useLoaded(() => `${props.instanceId}:${props.resourceId}`, () => openMod(props.instanceId, props.resourceId), 'mod-viewer:open');
  onCleanup(() => { stopSound(); opened.value()?.close(); });
  const meta = () => { const s = opened.value(); return s ? primaryMeta(s) : undefined; };
  const icon = useLoaded(() => (opened.value() && meta()?.icon ? `${opened.value()!.handle}:${meta()!.icon}` : undefined), () => opened.value()!.pack.url(meta()!.icon!), 'mod-viewer:icon');
  const title = createMemo(() => ({ name: meta()?.name ?? meta()?.id ?? opened.value()?.report.file ?? 'Mod', icon: icon.value() }));
  return (
    <>
      {props.titlebar(title)}
      <main class="pv-board">
        <Show when={opened.value()} fallback={
          <div class="pv-opening">
            <Show when={opened.error()} fallback={<><span class="pv-slot pv-opening-slot" /><p class="pv-muted">Reading the jar</p></>}>
              <Notice tone="danger" details={opened.error()}>This mod could not be read.</Notice>
            </Show>
          </div>
        }>
          {(session) => <ModBody session={session()} icon={icon.value()} />}
        </Show>
      </main>
    </>
  );
}

/** The metadata the instance's loader would read (Quilt falls back to Fabric, NeoForge to Forge). */
export function activeMetas(metas: ModMeta[], loader?: string | null): ModMeta[] {
  const order: Record<string, string[]> = { fabric: ['fabric'], quilt: ['quilt', 'fabric'], forge: ['forge', 'legacy-forge'], neoforge: ['neoforge', 'forge'] };
  for (const kind of order[loader ?? ''] ?? ['fabric', 'quilt', 'neoforge', 'forge', 'legacy-forge']) {
    const found = metas.filter((m) => m.loader === kind && m.id);
    if (found.length) return found;
  }
  return [];
}

export const primaryMeta = (s: ModSession): ModMeta | undefined => activeMetas(s.report.metas, s.instance.loader)[0] ?? s.report.metas[0];

/** Depth-first list of a jar and its nested jars, with the chain of paths to reach each. */
export function flatten(report: JarReport, chain: string[] = []): { report: JarReport; chain: string[] }[] {
  return [{ report, chain }, ...report.nested.flatMap((n) => flatten(n, [...chain, n.file]))];
}

const icons: Record<string, () => JSX.Element> = {
  overview: () => <Icon name="icons/navigation/home" />,
  items: () => <Icon name="icons/content/cube" />,
  recipes: () => <Icon name="icons/content/list" />,
  tags: () => <Icon name="icons/content/link" />,
  loot: () => <Icon name="icons/content/storage" />,
  advancements: () => <Icon name="icons/controls/success" />,
  worldgen: () => <Icon name="icons/content/layers" />,
  metadata: () => <Icon name="icons/content/code" />,
};

function ModBody(props: { session: ModSession; icon?: string }) {
  const s = () => props.session;
  const content = () => s().report.content;
  const pack = () => s().pack.pack;
  const [section, setSection] = createSignal<ModSectionId>('overview', { name: 'mod-viewer:section' });
  const [selected, setSelected] = createSignal<string>();
  const [item, setItem] = createSignal<string>();
  const byPath = createMemo(() => new Map(pack().entries.map((e) => [e.path, e])));
  const assets = createMemo(() => {
    const out = new Map<AssetId, PackEntry[]>();
    for (const id of assetIds) {
      const categories = sectionOf(id).categories ?? [];
      out.set(id, pack().entries.filter((e) => e.path.startsWith('assets/') && categories.includes(e.category)));
    }
    out.set('all', pack().entries);
    return out;
  });
  const nav = createMemo<NavItem[]>(() => {
    const out: NavItem[] = [
      { id: 'overview', label: 'Overview', icon: icons.overview() },
      { id: 'items', label: 'Items & blocks', icon: icons.items(), count: content().things.length },
      { id: 'recipes', label: 'Recipes', icon: icons.recipes(), count: content().recipes.length },
    ];
    let group: string | undefined = 'Assets';
    for (const id of assetIds) {
      const n = assets().get(id)!.length;
      if (!n) continue;
      const def = sectionOf(id);
      out.push({ id, label: def.label, icon: def.icon, count: n, group });
      group = undefined;
    }
    group = 'Data';
    for (const kind of Object.keys(dataKinds) as DataKind[]) {
      const n = dataKinds[kind].rows(content()).length;
      if (!n) continue;
      out.push({ id: kind, label: dataKinds[kind].label, icon: icons[kind](), count: n, group });
      group = undefined;
    }
    out.push({ id: 'metadata', label: 'Metadata', icon: icons.metadata(), count: s().report.metas.length, rule: true });
    out.push({ id: 'all', label: 'All files', icon: sectionOf('all').icon, count: pack().entries.length });
    return out;
  });
  const deck = createDeck<ModSectionId>(section, 'overview', 'mod-viewer');
  const show = (next: ModSectionId) => { deck.show(next); setSection(next); };
  const go = (next: ModSectionId) => { show(next); setSelected(undefined); };
  /** Opens a file from anywhere: an asset in its pack viewer section, a data file in its list. */
  const openFile = (path: string) => {
    const kind = (Object.keys(dataKinds) as DataKind[]).find((k) => dataKinds[k].rows(content()).some((r) => r.path === path));
    const entry = byPath().get(path);
    const asset = entry && path.startsWith('assets/') ? (sectionForCategory(entry.category) as ModSectionId) : undefined;
    show(kind ?? (asset && isAsset(asset) ? asset : 'all'));
    setSelected(path);
  };
  const openItem = (id: string) => { setItem(id); show('items'); };
  // Items is the usual first stop: build it while the overview is idle.
  onSettled(() => {
    const handle = requestIdleCallback(() => { if (untrack(content).things.length) deck.mount('items'); }, { timeout: 1500 });
    return () => cancelIdleCallback(handle);
  });
  const [run, setRun] = createSignal(0, { name: 'mod-viewer:check-run' });
  const warnings = useLoaded(() => `${s().handle}:${run()}`, () => s().warnings(), 'mod-viewer:warnings');
  const meta = () => primaryMeta(s());
  return (
    <div class="pv-page md-page" data-section={section()}>
      <ModBanner session={s()} icon={props.icon} warnings={warnings.value()} compact={section() !== 'overview'} onStatus={() => go('overview')} />
      <div class="pv-layout">
        <SectionNav label="Mod sections" value={section()} onChange={(v) => go(v as ModSectionId)} items={nav()}
          facts={[
            ['Mod id', meta()?.id || 'none'],
            ['Version', meta()?.version ?? 'none'],
            ['Jar', formatSize(s().report.size)],
            ['Nested jars', String(flatten(s().report).length - 1)],
            ['Opened in', `${s().openMillis} ms`],
          ]} />
        <section class="pv-pane">
          <For each={deck.mounted()}>
            {(id) => (
              <div class="pv-deck" data-state={deck.state(id)} inert={section() !== id}>
                <Show when={id === 'overview'}>
                  <OverviewView session={s()} warnings={warnings.value()} error={warnings.error()} onRecheck={() => setRun((n) => n + 1)}
                    onSection={(v) => go(v as ModSectionId)} onItem={openItem} onOpen={openFile} />
                </Show>
                <Show when={id === 'items'}><ItemsView session={s()} selected={item()} onSelect={setItem} /></Show>
                <Show when={id === 'recipes'}><RecipesView session={s()} onItem={openItem} /></Show>
                <Show when={isAsset(id)}>
                  <Browser session={s().pack} section={sectionOf(id as AssetId)} entries={assets().get(id as AssetId)!} stack={false}
                    selected={section() === id ? selected() : undefined} onSelect={setSelected} byPath={byPath()} />
                </Show>
                <Show when={isData(id)}>
                  <DataView session={s()} kind={id as DataKind} selected={section() === id ? selected() : undefined} onSelect={setSelected} onItem={openItem} />
                </Show>
                <Show when={id === 'metadata'}><MetadataView session={s()} /></Show>
              </div>
            )}
          </For>
        </section>
      </div>
    </div>
  );
}

/** Problems as the banner's status: red for errors, amber for warnings. */
function statusOf(w?: Warnings) {
  if (!w) return { level: 'unknown', text: 'Checking' };
  const sum = (severity: string) => w.list.filter((x) => x.severity === severity).length;
  const errors = sum('error'), warns = sum('warning');
  if (errors) return { level: 'incompatible', text: `${errors} problem${errors === 1 ? '' : 's'}` };
  if (warns) return { level: 'partial', text: `${warns} warning${warns === 1 ? '' : 's'}` };
  return { level: 'compatible', text: 'Nothing looks broken' };
}

function ModBanner(props: { session: ModSession; icon?: string; warnings?: Warnings; compact: boolean; onStatus: () => void }) {
  const s = () => props.session;
  const art = useLoaded(() => String(s().handle), () => packBanner(s().pack), 'mod-viewer:banner');
  onCleanup(() => { const url = art.value(); if (url) URL.revokeObjectURL(url); });
  const meta = () => primaryMeta(s());
  const loaders = () => [...new Set(s().report.metas.map((m) => m.loader))];
  const wrongLoader = () => s().report.metas.length > 0 && !activeMetas(s().report.metas, s().instance.loader).length;
  const status = () => statusOf(props.warnings);
  const tip = () => (props.warnings ? Object.entries(props.warnings.counts).map(([k, n]) => `${n} ${warningLabels[k] ?? k}`).join('\n') : undefined);
  return (
    <ViewerBanner art={art.value()} icon={props.icon} fallbackIcon="icons/content/cube" compact={props.compact}
      title={meta()?.name ?? meta()?.id ?? s().report.file} titleTip={s().report.file}
      description={<>{meta()?.description ?? `${loaders().join(', ') || 'No mod metadata'} · ${s().report.file}`}</>}
      descriptionTip={meta()?.description ?? undefined}
      status={{ ...status(), tip: tip(), onClick: props.onStatus }}>
      <Show when={wrongLoader()}>
        <div data-vesta="instance-notice" data-tone="danger"><Icon name="icons/status/error" /><p>No metadata for {s().instance.loader ?? 'this instance'}'s loader, so it won't load here. <span>It has {loaders().join(', ')}.</span></p></div>
      </Show>
      <Show when={s().disabled}>
        <div data-vesta="instance-notice" data-tone="neutral"><Icon name="icons/status/info" /><p>This mod is disabled in {s().instance.name}. <span>Nothing in it loads.</span></p></div>
      </Show>
      <Show when={s().report.error}>
        <div data-vesta="instance-notice" data-tone="danger"><Icon name="icons/status/error" /><p>{s().report.error}</p></div>
      </Show>
    </ViewerBanner>
  );
}
