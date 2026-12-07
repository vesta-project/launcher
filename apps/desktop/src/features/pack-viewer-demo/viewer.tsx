// DEMO (VES-241): dev-only resource pack viewer. Opened from an instance's
// resource pack row menu (see entry.tsx). Read-only; delete this folder to remove it.
import { For, Show, createEffect, createMemo, createSignal, onCleanup, onSettled, untrack } from 'solid-js';
import { Badge, Button, Dialog, IconButton, Select, Tab, TabList, Tabs, TextField } from '@vesta/ui';
import { Icon } from '../../components/icon';
import { Notice } from '../../components/notice';
import { VirtualList } from '../../components/virtual-list';
import { createSearchQuery } from '../../components/search-query';
import { fileTree } from '../../components/file-tree-picker';
import { openPack, packSession, type PackCategory, type PackEntry, type PackSession, type VanillaState } from './api';
import { declaredRange } from './format-versions';
import { TextureDetail, TextureGrid } from './textures';
import { LangTable, PlayButton, SoundsView, stopSound } from './lang-sounds';
import { ModelView } from './model-view';
import { FontView } from './fonts';
import { TextView } from './code-view';
import { PackOverview } from './overview';
import { StackLine, StackView } from './stack';
import { isOptifineEntry } from './optifine';
import { OptifineDetail, OptifineOverview, optifineDetailKind } from './optifine-view';
import { useLoaded } from './use-loaded';
import './viewer.css';

type TabId = 'overview' | 'stack' | 'textures' | 'models' | 'fonts' | 'lang' | 'sounds' | 'shaders' | 'optifine' | 'other' | 'all';
/** `match` tabs cut across categories (by path) instead of owning them. */
const tabs: { id: TabId; label: string; categories: PackCategory[]; match?: (entry: PackEntry) => boolean }[] = [
  { id: 'overview', label: 'Overview', categories: [] },
  { id: 'stack', label: 'Pack stack', categories: [] },
  { id: 'textures', label: 'Textures', categories: ['textures'] },
  { id: 'models', label: 'Models', categories: ['models'] },
  { id: 'fonts', label: 'Fonts', categories: ['fonts'] },
  { id: 'lang', label: 'Languages', categories: ['lang'] },
  { id: 'sounds', label: 'Sounds', categories: ['sounds'] },
  { id: 'shaders', label: 'Shaders', categories: ['shaders'] },
  { id: 'optifine', label: 'OptiFine', categories: [], match: isOptifineEntry },
  { id: 'other', label: 'Other', categories: ['other', 'meta', 'texture-meta'] },
  { id: 'all', label: 'All files', categories: [] },
];
/** Tabs that show a whole-pack page instead of the file tree. */
const fullPageTabs: TabId[] = ['overview', 'stack'];
const tabFor = (category: PackCategory): TabId => tabs.find((t) => t.categories.includes(category))?.id ?? 'all';

type VanillaFilter = 'all' | VanillaState;

export function PackViewerDemo(props: { instanceId: number; resourceId: number; onClose: () => void }) {
  const opened = useLoaded(() => `${props.instanceId}:${props.resourceId}`, async () => packSession(await openPack(props.instanceId, props.resourceId)), 'pack-viewer:open');
  onCleanup(() => { stopSound(); opened.value()?.close(); });
  return (
    <Dialog open onOpenChange={(open) => { if (!open) props.onClose(); }} size="lg" class="pv-dialog" localOverlays
      title={<span class="pv-title">{opened.value()?.pack.name ?? 'Resource pack'} <Badge size="sm" tone="warning">Demo</Badge></span>}>
      <Show when={opened.value()} fallback={
        <Show when={opened.error()} fallback={<p class="pv-muted pv-pad">Opening pack…</p>}>
          <Notice tone="danger" details={opened.error()}>This pack could not be opened.</Notice>
        </Show>
      }>
        {(session) => <PackBody session={session()} />}
      </Show>
    </Dialog>
  );
}

function PackBody(props: { session: PackSession }) {
  const pack = () => props.session.pack;
  const [tab, setTab] = createSignal<TabId>('overview', { name: 'pack-viewer:tab' });
  const [selected, setSelected] = createSignal<string>();
  const [folder, setFolder] = createSignal<string>('');
  const [vanilla, setVanilla] = createSignal<VanillaFilter>('all', { name: 'pack-viewer:vanilla-filter' });
  const byTab = createMemo(() => {
    const out = new Map<TabId, PackEntry[]>();
    for (const t of tabs) out.set(t.id, t.match ? pack().entries.filter(t.match) : t.categories.length ? pack().entries.filter((e) => t.categories.includes(e.category)) : pack().entries);
    return out;
  });
  const visibleTabs = () => tabs.filter((t) => fullPageTabs.includes(t.id) || t.id === 'all' || byTab().get(t.id)!.length);
  const vanillaCounts = createMemo(() => {
    const counts = { changed: 0, same: 0, new: 0 };
    for (const e of byTab().get(tab())!) if (e.vanilla) counts[e.vanilla]++;
    return counts;
  });
  // The overview hides the split view rather than unmounting it, so it gets no entries.
  const inTab = createMemo(() => {
    if (fullPageTabs.includes(tab())) return noEntries;
    const entries = byTab().get(tab())!;
    const v = vanilla();
    return v === 'all' ? entries : entries.filter((e) => e.vanilla === v);
  });
  const byPath = createMemo(() => new Map(pack().entries.map((e) => [e.path, e])));
  const selectedEntry = () => (selected() ? byPath().get(selected()!) : undefined);
  const onOverview = () => fullPageTabs.includes(tab()) && !selectedEntry();
  // The split view (filter, search, tree) mounts in idle time after opening, or on the first
  // switch away from the overview, and then stays mounted (hidden on the overview). File trees
  // for every tab are built in idle time too, so a tab switch reuses one.
  const [splitWanted, setSplitWanted] = createSignal(false, { name: 'pack-viewer:split' });
  onSettled(() => {
    let cancelled = false;
    const queue = tabs.filter((t) => !fullPageTabs.includes(t.id)).map((t) => byTab().get(t.id)!);
    let handle = requestIdleCallback(() => {
      if (cancelled) return;
      setSplitWanted(true);
      const step = (deadline: IdleDeadline) => {
        while (!cancelled && queue.length && deadline.timeRemaining() > 4) cachedTree(queue.shift()!);
        if (!cancelled && queue.length) handle = requestIdleCallback(step, { timeout: 2000 });
      };
      handle = requestIdleCallback(step, { timeout: 2000 });
    }, { timeout: 1500 });
    return () => { cancelled = true; cancelIdleCallback(handle); };
  });
  const changeTab = (next: string) => { setSplitWanted(true); setTab(next as TabId); setSelected(undefined); setFolder(''); };
  /** Opens a file from anywhere (overview links): its tab, then the file. */
  const openFile = (path: string) => {
    const entry = byPath().get(path);
    if (!entry) return;
    setSplitWanted(true); setTab(tabFor(entry.category)); setVanilla('all'); setFolder(''); setSelected(path);
  };
  return (
    <div class="pv-body">
      <PackHeader session={props.session} />
      <Tabs value={tab()} onChange={changeTab} size="sm">
        <TabList>
          <For each={visibleTabs()}>{(t) => <Tab value={t.id} badge={fullPageTabs.includes(t.id) ? undefined : <Badge size="sm">{byTab().get(t.id)!.length}</Badge>}>{t.label}</Tab>}</For>
        </TabList>
      </Tabs>
      <Show when={onOverview() && tab() === 'overview'}>
        <PackOverview session={props.session} onOpen={openFile} onTab={(c) => changeTab(tabFor(c))} />
      </Show>
      <Show when={onOverview() && tab() === 'stack'}>
        <StackView session={props.session} onOpen={openFile} />
      </Show>
      <Show when={splitWanted() || !onOverview()}>
        <div class="pv-split" hidden={onOverview()}>
          <aside class="pv-tree">
            <Select size="sm" aria-label="Compare with vanilla" value={vanilla()} onChange={(v) => { setVanilla(v as VanillaFilter); setSelected(undefined); }}
              disabled={!pack().vanillaVersion}
              options={[
                { value: 'all', label: pack().vanillaVersion ? 'All files' : 'All files (no vanilla to compare)' },
                { value: 'changed', label: `Overrides vanilla (${vanillaCounts().changed})` },
                { value: 'new', label: `Not in vanilla (${vanillaCounts().new})` },
                { value: 'same', label: `Identical to vanilla (${vanillaCounts().same})` },
              ]} />
            <FileTree entries={inTab()} selected={selected()} folder={folder()}
              onFile={(path) => setSelected(path)} onFolder={(path) => { setFolder(path); setSelected(undefined); }} />
          </aside>
          <div class="pv-main">
            <Show when={selectedEntry()} fallback={<TabOverview session={props.session} tab={tab()} entries={inTab()} folder={folder()} onOpen={setSelected} />}>
              {(entry) => (
                <>
                  <div class="pv-crumb">
                    <IconButton size="sm" variant="ghost" label="Back" icon={<Icon name="icons/navigation/arrow-back" />} onClick={() => setSelected(undefined)} />
                    <code>{entry().path}</code>
                    <Show when={entry().overlay}><Badge size="sm" tone="accent">overlay {entry().overlay}</Badge></Show>
                    <StackLine session={props.session} entry={entry()} />
                  </div>
                  <FileDetail session={props.session} entry={entry()} />
                </>
              )}
            </Show>
          </div>
        </div>
      </Show>
    </div>
  );
}

const colors: Record<string, string> = {
  0: '#000000', 1: '#0000AA', 2: '#00AA00', 3: '#00AAAA', 4: '#AA0000', 5: '#AA00AA', 6: '#FFAA00', 7: '#AAAAAA',
  8: '#555555', 9: '#5555FF', a: '#55FF55', b: '#55FFFF', c: '#FF5555', d: '#FF55FF', e: '#FFFF55', f: '#FFFFFF',
};
/** `§` formatting codes to styled spans (colour, bold, italic, underline, strike; `r` resets). */
function FormattedText(props: { text: string }) {
  const runs = createMemo(() => {
    const out: { text: string; style: Record<string, string> }[] = [];
    let style: Record<string, string> = {};
    for (const [i, part] of props.text.split('§').entries()) {
      if (i === 0) { out.push({ text: part, style }); continue; }
      const code = part[0]?.toLowerCase();
      if (code in colors) style = { color: colors[code] };
      else if (code === 'l') style = { ...style, 'font-weight': '700' };
      else if (code === 'o') style = { ...style, 'font-style': 'italic' };
      else if (code === 'n') style = { ...style, 'text-decoration': 'underline' };
      else if (code === 'm') style = { ...style, 'text-decoration': 'line-through' };
      else if (code === 'r') style = {};
      out.push({ text: part.slice(1), style });
    }
    return out;
  });
  return <For each={runs()}>{(run) => <span style={run.style}>{run.text}</span>}</For>;
}

function PackHeader(props: { session: PackSession }) {
  const pack = () => props.session.pack;
  const icon = useLoaded(() => (pack().hasIcon ? 'pack.png' : undefined), (p) => props.session.url(p), 'pack-viewer:icon');
  const range = () => declaredRange(pack().format);
  const formatText = () => {
    const r = range();
    if (!r) return undefined;
    return r.min === r.max ? `Format ${r.min}` : `Formats ${r.min}–${r.max}`;
  };
  return (
    <header class="pv-header">
      <span class="pv-icon pv-checker">
        <Show when={icon.value()} fallback={<Icon name="icons/content/resource-pack" size={28} />}>{(src) => <img src={src()} alt="" />}</Show>
      </span>
      <div class="pv-header-text">
        <p class="pv-description"><FormattedText text={pack().description ?? (pack().legacyTexturePack ? 'Texture pack (before 1.6)' : 'No description')} /></p>
        <div class="pv-badges">
          <Show when={formatText()}><Badge size="sm" tone="accent">{formatText()}</Badge></Show>
          <Show when={range()?.label}><Badge size="sm">{range()!.label}</Badge></Show>
          <Show when={pack().legacyTexturePack}><Badge size="sm" tone="warning">Pre-1.6 texture pack</Badge></Show>
          <Badge size="sm">{pack().source === 'zip' ? 'Zip' : 'Folder'}</Badge>
          <Show when={pack().overlays.length}>
            <Badge size="sm" title={pack().overlays.map((o) => `${o.directory}: ${o.formats ?? '?'}`).join('\n')}>{pack().overlays.length} overlay{pack().overlays.length === 1 ? '' : 's'}</Badge>
          </Show>
          <Show when={pack().vanillaVersion}><Badge size="sm" title={`Client jar: ${pack().vanillaVersion}`}>vs vanilla {pack().minecraftVersion}</Badge></Show>
        </div>
      </div>
      <div class="pv-header-notes">
        <Show when={pack().mcmetaError}>
          <Notice tone="danger" variant="inline" details={pack().mcmetaError}>pack.mcmeta is broken, so Minecraft will refuse this pack. Files are still shown.</Notice>
        </Show>
        <Show when={!pack().vanillaVersion}>
          <Notice tone="warning" variant="inline">Vanilla unavailable: no client jar for {pack().minecraftVersion ?? 'this instance'} is installed, so files can't be compared and vanilla parents won't render. Launch the instance once to get it.</Notice>
        </Show>
        <For each={pack().warnings}>{(warning) => <Notice tone="warning" variant="inline">{warning}</Notice>}</For>
      </div>
    </header>
  );
}

const noEntries: PackEntry[] = [];
type BuiltTree = { nodes: TreeNode[]; leaves: Map<string, number>; states: Map<string, VanillaState | null | undefined> };
/** Trees are cached per entry list (each tab's list is a stable array), so tab switches reuse them. */
const treeCache = new WeakMap<PackEntry[], BuiltTree>();
function cachedTree(entries: PackEntry[]): BuiltTree {
  let built = treeCache.get(entries);
  if (!built) {
    const nodes = fileTree(entries.map((e) => ({ path: e.path })));
    const leaves = new Map<string, number>();
    const count = (node: TreeNode): number => { const n = node.children.length ? node.children.reduce((sum, c) => sum + count(c), 0) : 1; leaves.set(node.path, n); return n; };
    nodes.forEach(count);
    built = { nodes, leaves, states: new Map(entries.map((e) => [e.path, e.vanilla])) };
    treeCache.set(entries, built);
  }
  return built;
}

interface Row { path: string; name: string; depth: number; directory: boolean; open: boolean; count: number; vanilla?: VanillaState | null }
type TreeNode = ReturnType<typeof fileTree>[number];

function FileTree(props: { entries: PackEntry[]; selected?: string; folder: string; onFile: (path: string) => void; onFolder: (path: string) => void }) {
  const [scroller, setScroller] = createSignal<HTMLDivElement>();
  const search = createSearchQuery('pack-viewer:tree');
  const [toggled, setToggled] = createSignal<ReadonlySet<string>>(new Set(), { name: 'pack-viewer:toggled' });
  // A new entry list (tab switch) reaches the tree one frame later, so the tab's main view paints first.
  const [entries, setEntries] = createSignal<PackEntry[]>(untrack(() => props.entries), { name: 'pack-viewer:tree-entries' });
  createEffect(() => props.entries, (next) => {
    const raf = requestAnimationFrame(() => setEntries(() => next));
    return () => cancelAnimationFrame(raf);
  });
  const filtered = createMemo(() => {
    const q = search.applied().toLowerCase();
    return q ? entries().filter((e) => e.path.toLowerCase().includes(q)) : entries();
  });
  // Built once per entry list (cached across tab switches); toggling folders only re-walks it.
  const tree = createMemo(() => cachedTree(filtered()));
  const rows = createMemo(() => {
    const searching = !!search.applied();
    const { nodes, leaves, states } = tree();
    const out: Row[] = [];
    const walk = (list: TreeNode[], depth: number) => {
      for (const node of list) {
        // Single-child folder chains open by default, as do the first three levels.
        const open = searching || ((depth < 3 || list.length === 1) !== toggled().has(node.path));
        out.push({ path: node.path, name: node.name, depth, directory: node.directory, open, count: node.directory ? leaves.get(node.path) ?? 0 : 0, vanilla: states.get(node.path) });
        if (node.directory && open) walk(node.children, depth + 1);
      }
    };
    walk(nodes, 0);
    return out;
  });
  const toggle = (path: string) => setToggled((prev) => { const next = new Set(prev); if (next.has(path)) next.delete(path); else next.add(path); return next; });
  return (
    <>
      <TextField size="sm" placeholder="Search files" value={search.text()} onChange={search.set} icon={<Icon name="icons/content/search" />} aria-label="Search files" />
      <Show when={props.folder}>
        <Button size="sm" variant="ghost" onClick={() => props.onFolder('')}>Show all ({props.folder.split('/').at(-1)} selected)</Button>
      </Show>
      <div class="pv-scroll" ref={setScroller}>
        <VirtualList items={rows()} key={(row) => row.path} rowHeight={26} scrollElement={scroller()}>
          {(row) => (
            <button type="button" class="pv-tree-row" style={{ 'padding-inline-start': `${row().depth * 12 + 6}px` }}
              data-selected={row().path === props.selected || row().path === props.folder ? '' : undefined}
              title={row().path}
              onClick={() => { if (row().directory) { toggle(row().path); props.onFolder(row().path); } else props.onFile(row().path); }}>
              <span class="pv-tree-caret">{row().directory ? (row().open ? '▾' : '▸') : ''}</span>
              <span class="pv-tree-name">{row().name}</span>
              <span class="pv-muted pv-tree-count">{row().directory ? row().count : ""}</span><span class="pv-vdot" data-state={row().vanilla ?? undefined} />
            </button>
          )}
        </VirtualList>
      </div>
    </>
  );
}

function TabOverview(props: { session: PackSession; tab: TabId; entries: PackEntry[]; folder: string; onOpen: (path: string) => void }) {
  const inFolder = () => (props.folder ? props.entries.filter((e) => e.path.startsWith(`${props.folder}/`)) : props.entries);
  // Prefer en_us (any case, .json or .lang) as the default language file.
  const defaultLang = () => {
    const langs = inFolder();
    return (langs.find((e) => /\/en_us\.(json|lang)$/i.test(e.path)) ?? langs[0])?.path;
  };
  const defaultFont = () => {
    const fonts = inFolder().filter((e) => e.path.endsWith('.json'));
    return (fonts.find((e) => e.path.endsWith('/font/default.json')) ?? fonts[0])?.path;
  };
  return (
    <Show when={props.entries.length} fallback={<p class="pv-muted pv-pad">No files of this kind match.</p>}>
      <Show when={props.tab === 'textures'}><TextureGrid session={props.session} entries={inFolder()} onOpen={props.onOpen} /></Show>
      <Show when={props.tab === 'lang' && defaultLang()}>{(path) => <LangTable session={props.session} path={path()} />}</Show>
      <Show when={props.tab === 'sounds'}><SoundsView session={props.session} entries={inFolder()} /></Show>
      <Show when={props.tab === 'fonts' && defaultFont()}>{(path) => <FontView session={props.session} path={path()} />}</Show>
      <Show when={props.tab === 'optifine'}><OptifineOverview session={props.session} entries={inFolder()} onOpen={props.onOpen} /></Show>
      <Show when={['models', 'shaders', 'other', 'all'].includes(props.tab)}>
        <p class="pv-muted pv-pad">Pick a file on the left to preview it.</p>
      </Show>
    </Show>
  );
}

function FileDetail(props: { session: PackSession; entry: PackEntry }) {
  const path = () => props.entry.path;
  const category = () => props.entry.category;
  const view = () => {
    if (optifineDetailKind(props.entry)) return 'optifine';
    if (category() === 'textures' || path().endsWith('.png')) return 'texture';
    if (category() === 'lang') return 'lang';
    if (path().endsWith('.ogg')) return 'sound';
    if (category() === 'models') return 'model';
    if (category() === 'fonts' && path().endsWith('.json')) return 'font';
    return 'text';
  };
  return (
    <>
      <Show when={view() === 'texture'}><TextureDetail session={props.session} path={path()} entry={props.entry} /></Show>
      <Show when={view() === 'lang'}><LangTable session={props.session} path={path()} /></Show>
      <Show when={view() === 'sound'}><div class="pv-pad pv-sound-row"><PlayButton session={props.session} path={path()} /> {path().split('/').at(-1)}</div></Show>
      <Show when={view() === 'model'}><ModelView session={props.session} path={path()} /></Show>
      <Show when={view() === 'font'}><FontView session={props.session} path={path()} /></Show>
      <Show when={view() === 'optifine'}><OptifineDetail session={props.session} entry={props.entry} /></Show>
      <Show when={view() === 'text'}><TextView session={props.session} path={path()} size={props.entry.size} /></Show>
    </>
  );
}
