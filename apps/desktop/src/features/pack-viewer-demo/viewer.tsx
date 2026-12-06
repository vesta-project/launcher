// DEMO (VES-241): dev-only resource pack viewer. Opened from an instance's
// resource pack row menu (see entry.tsx). Read-only; delete this folder to remove it.
import { For, Show, createMemo, createSignal, onCleanup } from 'solid-js';
import { Badge, Button, Dialog, IconButton, Tab, TabList, Tabs, TextField } from '@vesta/ui';
import { Icon } from '../../components/icon';
import { Notice } from '../../components/notice';
import { VirtualList } from '../../components/virtual-list';
import { createSearchQuery } from '../../components/search-query';
import { fileTree } from '../../components/file-tree-picker';
import { openPack, packSession, type PackCategory, type PackEntry, type PackSession } from './api';
import { declaredRange } from './format-versions';
import { TextureDetail, TextureGrid } from './textures';
import { LangTable, PlayButton, SoundsView, stopSound } from './lang-sounds';
import { ModelView } from './model-view';
import { useLoaded } from './use-loaded';
import './viewer.css';

type TabId = 'textures' | 'models' | 'lang' | 'sounds' | 'other' | 'all';
const tabs: { id: TabId; label: string; categories: PackCategory[] }[] = [
  { id: 'textures', label: 'Textures', categories: ['textures'] },
  { id: 'models', label: 'Models', categories: ['models'] },
  { id: 'lang', label: 'Languages', categories: ['lang'] },
  { id: 'sounds', label: 'Sounds', categories: ['sounds'] },
  { id: 'other', label: 'Other', categories: ['other', 'meta'] },
  { id: 'all', label: 'All files', categories: [] },
];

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
  const [tab, setTab] = createSignal<TabId>('textures', { name: 'pack-viewer:tab' });
  const [selected, setSelected] = createSignal<string>();
  const [folder, setFolder] = createSignal<string>('');
  const counts = createMemo(() => {
    const out = {} as Record<TabId, number>;
    for (const t of tabs) out[t.id] = t.categories.length ? pack().entries.filter((e) => t.categories.includes(e.category)).length : pack().entries.length;
    return out;
  });
  const inTab = createMemo(() => {
    const t = tabs.find((x) => x.id === tab())!;
    return t.categories.length ? pack().entries.filter((e) => t.categories.includes(e.category)) : pack().entries;
  });
  const selectedEntry = () => pack().entries.find((e) => e.path === selected());
  const changeTab = (next: string) => { setTab(next as TabId); setSelected(undefined); setFolder(''); };
  return (
    <div class="pv-body">
      <PackHeader session={props.session} />
      <Tabs value={tab()} onChange={changeTab} size="sm">
        <TabList>
          <For each={tabs}>{(t) => <Tab value={t.id} badge={<Badge size="sm">{counts()[t.id]}</Badge>}>{t.label}</Tab>}</For>
        </TabList>
      </Tabs>
      <div class="pv-split">
        <FileTree entries={inTab()} selected={selected()} folder={folder()}
          onFile={(path) => setSelected(path)} onFolder={(path) => { setFolder(path); setSelected(undefined); }} />
        <div class="pv-main">
          <Show when={selectedEntry()} fallback={<TabOverview session={props.session} tab={tab()} entries={inTab()} folder={folder()} onOpen={setSelected} />}>
            {(entry) => (
              <>
                <div class="pv-crumb">
                  <IconButton size="sm" variant="ghost" label="Back" icon={<Icon name="icons/navigation/arrow-back" />} onClick={() => setSelected(undefined)} />
                  <code>{entry().path}</code>
                  <Show when={entry().overlay}><Badge size="sm" tone="accent">overlay {entry().overlay}</Badge></Show>
                </div>
                <FileDetail session={props.session} entry={entry()} />
              </>
            )}
          </Show>
        </div>
      </div>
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
        </div>
      </div>
      <div class="pv-header-notes">
        <Show when={pack().mcmetaError}>
          <Notice tone="danger" variant="inline" details={pack().mcmetaError}>pack.mcmeta is broken, so Minecraft will refuse this pack. Files are still shown.</Notice>
        </Show>
        <For each={pack().warnings}>{(warning) => <Notice tone="warning" variant="inline">{warning}</Notice>}</For>
      </div>
    </header>
  );
}

interface Row { path: string; name: string; depth: number; directory: boolean; open: boolean; count: number }
type TreeNode = ReturnType<typeof fileTree>[number];

function FileTree(props: { entries: PackEntry[]; selected?: string; folder: string; onFile: (path: string) => void; onFolder: (path: string) => void }) {
  const [scroller, setScroller] = createSignal<HTMLDivElement>();
  const search = createSearchQuery('pack-viewer:tree');
  const [toggled, setToggled] = createSignal<ReadonlySet<string>>(new Set(), { name: 'pack-viewer:toggled' });
  const filtered = createMemo(() => {
    const q = search.applied().toLowerCase();
    return q ? props.entries.filter((e) => e.path.toLowerCase().includes(q)) : props.entries;
  });
  const rows = createMemo(() => {
    const searching = !!search.applied();
    const out: Row[] = [];
    const leaves = (node: TreeNode): number => node.children.length ? node.children.reduce((n, c) => n + leaves(c), 0) : 1;
    const walk = (nodes: TreeNode[], depth: number) => {
      for (const node of nodes) {
        // Single-child folder chains open by default, as do the first three levels.
        const open = searching || ((depth < 3 || nodes.length === 1) !== toggled().has(node.path));
        out.push({ path: node.path, name: node.name, depth, directory: node.directory, open, count: node.directory ? leaves(node) : 0 });
        if (node.directory && open) walk(node.children, depth + 1);
      }
    };
    walk(fileTree(filtered().map((e) => ({ path: e.path }))), 0);
    return out;
  });
  const toggle = (path: string) => setToggled((prev) => { const next = new Set(prev); if (next.has(path)) next.delete(path); else next.add(path); return next; });
  return (
    <aside class="pv-tree">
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
              <Show when={row().directory}><span class="pv-muted pv-tree-count">{row().count}</span></Show>
            </button>
          )}
        </VirtualList>
      </div>
    </aside>
  );
}

function TabOverview(props: { session: PackSession; tab: TabId; entries: PackEntry[]; folder: string; onOpen: (path: string) => void }) {
  const inFolder = () => (props.folder ? props.entries.filter((e) => e.path.startsWith(`${props.folder}/`)) : props.entries);
  // Prefer en_us (any case, .json or .lang) as the default language file.
  const defaultLang = () => {
    const langs = inFolder();
    return (langs.find((e) => /\/en_us\.(json|lang)$/i.test(e.path)) ?? langs[0])?.path;
  };
  return (
    <Show when={props.entries.length} fallback={<p class="pv-muted pv-pad">This pack has no files of this kind.</p>}>
      <Show when={props.tab === 'textures'}><TextureGrid session={props.session} entries={inFolder()} onOpen={props.onOpen} /></Show>
      <Show when={props.tab === 'lang' && defaultLang()}>{(path) => <LangTable session={props.session} path={path()} />}</Show>
      <Show when={props.tab === 'sounds'}><SoundsView session={props.session} entries={inFolder()} /></Show>
      <Show when={props.tab === 'models' || props.tab === 'other' || props.tab === 'all'}>
        <p class="pv-muted pv-pad">Pick a file on the left to preview it.</p>
      </Show>
    </Show>
  );
}

const textLike = /\.(json|mcmeta|txt|lang|properties|vsh|fsh|glsl|json5|md|cfg|toml)$/i;

function FileDetail(props: { session: PackSession; entry: PackEntry }) {
  const path = () => props.entry.path;
  return (
    <Show when={props.entry.category !== 'textures'} fallback={<TextureDetail session={props.session} path={path()} />}>
      <Show when={props.entry.category !== 'lang'} fallback={<LangTable session={props.session} path={path()} />}>
        <Show when={!path().endsWith('.ogg')} fallback={<div class="pv-pad pv-sound-row"><PlayButton session={props.session} path={path()} /> {path().split('/').at(-1)}</div>}>
          <Show when={props.entry.category !== 'models'} fallback={<ModelView session={props.session} path={path()} />}>
            <Show when={path().endsWith('.png')} fallback={<TextView session={props.session} path={path()} size={props.entry.size} />}>
              <TextureDetail session={props.session} path={path()} />
            </Show>
          </Show>
        </Show>
      </Show>
    </Show>
  );
}

export function TextView(props: { session: PackSession; path: string; size: number }) {
  const text = useLoaded(
    () => (textLike.test(props.path) ? props.path : undefined),
    async (p) => {
      const raw = await props.session.text(p);
      // Pretty-print JSON when it parses; keep the original otherwise.
      try { return /\.(json|mcmeta)$/i.test(p) ? JSON.stringify(JSON.parse(raw), null, 2) : raw; } catch { return raw; }
    },
    'pack-viewer:text',
  );
  return (
    <Show when={textLike.test(props.path)} fallback={<p class="pv-muted pv-pad">{(props.size / 1024).toFixed(1)} KB binary file. No preview in this demo.</p>}>
      <Show when={!text.error()} fallback={<p class="pv-error pv-pad">{text.error()}</p>}>
        <pre class="pv-code pv-scroll-y">{(text.value() ?? '').slice(0, 300_000)}</pre>
      </Show>
    </Show>
  );
}
