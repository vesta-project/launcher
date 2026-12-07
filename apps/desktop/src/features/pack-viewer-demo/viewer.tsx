// DEMO (VES-241): dev-only resource pack viewer, in its own window (see window.tsx). Opened from
// an instance's resource pack row menu (entry.tsx). Read-only; delete this folder to remove it.
//
// Layout follows the instance page: an art header (woven from the pack's own textures), a section
// sidebar with counts, and a pane. File sections are a gallery or list with an inspector beside
// it, so opening a file never loses your place.
import type { JSX } from '@solidjs/web';
import { For, Show, createEffect, createMemo, createSignal, onCleanup, onSettled, untrack } from 'solid-js';
import { IconButton, Menu, MenuItem, Select, Slider, Tab, TabList, Tabs, TextField } from '@vesta/ui';
import { Icon } from '../../components/icon';
import { Notice } from '../../components/notice';
import { VirtualList } from '../../components/virtual-list';
import { createSearchQuery } from '../../components/search-query';
import { fileTree } from '../../components/file-tree-picker';
import { innerPath, openPack, packSession, type PackCategory, type PackEntry, type PackSession, type VanillaState } from './api';
import { declaredRange } from './format-versions';
import { packVerdict, type Verdict } from './compatibility';
import { TextureDetail, TextureGrid } from './textures';
import { LangTable, PlayButton, SoundsView, stopSound } from './lang-sounds';
import { ModelView } from './model-view';
import { FontView } from './fonts';
import { TextView } from './code-view';
import { PackOverview } from './overview';
import { StackLine, StackView } from './stack';
import { isOptifineEntry } from './optifine';
import { OptifineDetail, OptifineOverview, optifineDetailKind } from './optifine-view';
import { packBanner } from './banner';
import { useAfterPaint, useLoaded } from './use-loaded';
import '../../components/page-header.css';
import './viewer.css';

export type SectionId = 'overview' | 'stack' | 'textures' | 'models' | 'fonts' | 'lang' | 'sounds' | 'shaders' | 'optifine' | 'other' | 'all';
/** How a section shows its files. */
type Kind = 'page' | 'gallery' | 'list' | 'tree' | 'lang' | 'fonts' | 'sounds' | 'optifine';
interface Section { id: SectionId; label: string; icon: JSX.Element; kind: Kind; categories?: PackCategory[]; match?: (entry: PackEntry) => boolean }

/** Glyphs the bundled icon set lacks, drawn like its Lucide outlines. */
const glyph = (paths: JSX.Element) => (
  <span data-vesta="icon" data-scale-stroke="" aria-hidden="true" style={{ '--icon-size': '16px' }}>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">{paths}</svg>
  </span>
);
const typeGlyph = () => glyph(<><path d="M4 7V4h16v3" /><path d="M9 20h6" /><path d="M12 4v16" /></>);
const musicGlyph = () => glyph(<><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></>);

const sections: Section[] = [
  { id: 'overview', label: 'Overview', icon: <Icon name="icons/navigation/home" />, kind: 'page' },
  { id: 'stack', label: 'In game', icon: <Icon name="icons/content/layers" />, kind: 'page' },
  { id: 'textures', label: 'Textures', icon: <Icon name="icons/content/palette" />, kind: 'gallery', categories: ['textures'] },
  { id: 'models', label: 'Models', icon: <Icon name="icons/content/cube" />, kind: 'list', categories: ['models'] },
  { id: 'fonts', label: 'Fonts', icon: typeGlyph(), kind: 'fonts', categories: ['fonts'] },
  { id: 'lang', label: 'Languages', icon: <Icon name="icons/content/globe" />, kind: 'lang', categories: ['lang'] },
  { id: 'sounds', label: 'Sounds', icon: musicGlyph(), kind: 'sounds', categories: ['sounds'] },
  { id: 'shaders', label: 'Shaders', icon: <Icon name="icons/content/shader" />, kind: 'list', categories: ['shaders'] },
  { id: 'optifine', label: 'OptiFine', icon: <Icon name="icons/content/sliders" />, kind: 'optifine', match: isOptifineEntry },
  { id: 'other', label: 'Other', icon: <Icon name="icons/content/file" />, kind: 'list', categories: ['other', 'meta', 'texture-meta'] },
  { id: 'all', label: 'All files', icon: <Icon name="icons/content/folder" />, kind: 'tree' },
];
const sectionOf = (id: SectionId) => sections.find((s) => s.id === id)!;
export const sectionForCategory = (category: PackCategory): SectionId => sections.find((s) => s.categories?.includes(category))?.id ?? 'all';
const sectionForEntry = (entry: PackEntry): SectionId => (isOptifineEntry(entry) && optifineDetailKind(entry) ? 'optifine' : sectionForCategory(entry.category));

export const formatSize = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`);

export interface PackTitle { name: string; icon?: string }

/** Sections kept built at once: the current one plus the two most recently used. */
const KEPT_SECTIONS = 3;

/** The viewer and its window chrome: `titlebar` draws the window's titlebar from the pack's name and icon. */
export function PackViewer(props: { instanceId: number; resourceId: number; titlebar: (title: () => PackTitle) => JSX.Element }) {
  const opened = useLoaded(() => `${props.instanceId}:${props.resourceId}`, async () => packSession(await openPack(props.instanceId, props.resourceId)), 'pack-viewer:open');
  onCleanup(() => { stopSound(); opened.value()?.close(); });
  const icon = useLoaded(() => (opened.value()?.pack.hasIcon ? String(opened.value()!.pack.session) : undefined), () => opened.value()!.url('pack.png'), 'pack-viewer:icon');
  onCleanup(() => { const url = icon.value(); if (url) URL.revokeObjectURL(url); });
  const title = createMemo(() => ({ name: opened.value()?.pack.name ?? 'Resource pack', icon: icon.value() }));
  return (
    <>
      {props.titlebar(title)}
      <main class="pv-board">
        <Show when={opened.value()} fallback={
          <div class="pv-opening">
            <Show when={opened.error()} fallback={<><span class="pv-slot pv-opening-slot" /><p class="pv-muted">Opening pack</p></>}>
              <Notice tone="danger" details={opened.error()}>This pack could not be opened.</Notice>
            </Show>
          </div>
        }>
          {(session) => <PackBody session={session()} icon={icon.value()} />}
        </Show>
      </main>
    </>
  );
}

type VanillaFilter = 'all' | VanillaState;

function PackBody(props: { session: PackSession; icon?: string }) {
  const pack = () => props.session.pack;
  const verdict = createMemo(() => packVerdict(pack()));
  const [section, setSection] = createSignal<SectionId>('overview', { name: 'pack-viewer:section' });
  const [selected, setSelected] = createSignal<string>();
  const byPath = createMemo(() => new Map(pack().entries.map((e) => [e.path, e])));
  const bySection = createMemo(() => {
    const out = new Map<SectionId, PackEntry[]>();
    for (const s of sections) {
      out.set(s.id, s.match ? pack().entries.filter(s.match) : s.categories ? pack().entries.filter((e) => s.categories!.includes(e.category)) : s.kind === 'tree' ? pack().entries : []);
    }
    return out;
  });
  const visible = () => sections.filter((s) => s.kind === 'page' || s.kind === 'tree' || bySection().get(s.id)!.length);
  // Built sections, at most KEPT_SECTIONS: the current one and the most recently used others.
  // `mounted` keeps build order (moving a section's DOM would reset its scroll); `recent` is the
  // use order that picks which one to drop. `seen` are the ones shown at least once.
  const [mounted, setMounted] = createSignal<SectionId[]>(['overview'], { name: 'pack-viewer:mounted' });
  const [seen, setSeen] = createSignal<ReadonlySet<SectionId>>(new Set(['overview']), { name: 'pack-viewer:seen' });
  let recent: SectionId[] = ['overview'];
  const mount = (id: SectionId) => {
    recent = [id, ...recent.filter((r) => r !== id)];
    const dropped = recent.slice(KEPT_SECTIONS);
    recent = recent.slice(0, KEPT_SECTIONS);
    const current = untrack(mounted);
    if (current.includes(id) && !dropped.some((d) => current.includes(d))) return;
    setMounted([...current.filter((m) => !dropped.includes(m)), ...(current.includes(id) ? [] : [id])]);
    if (dropped.length) setSeen((s) => new Set([...s].filter((v) => !dropped.includes(v))));
  };
  const show = (next: SectionId) => {
    mount(next);
    if (!untrack(seen).has(next)) setSeen((s) => new Set([...s, next]));
    setSection(next);
  };
  /** Active; parked (seen, now skipped by layout and paint); or warming (built ahead, laid out but invisible). */
  const deckState = (id: SectionId) => (section() === id ? 'active' : seen().has(id) ? 'parked' : 'warming');
  const go = (next: SectionId) => { show(next); setSelected(undefined); };
  /** Opens a file from anywhere (overview links, stack rows): its section, then the file. */
  const openFile = (path: string) => {
    const entry = byPath().get(path);
    if (!entry) return;
    show(sectionForEntry(entry));
    setSelected(path);
  };
  // Textures is the usual first stop: build it while the overview is idle, so the first switch is
  // instant. It goes behind the current section in the use order, so it is the first to go.
  onSettled(() => {
    const warm = () => {
      if (!untrack(bySection).get('textures')?.length || untrack(mounted).includes('textures')) return;
      const now = untrack(section);
      mount('textures');
      recent = [now, ...recent.filter((r) => r !== now)];
    };
    const handle = requestIdleCallback(warm, { timeout: 1500 });
    return () => cancelIdleCallback(handle);
  });
  const totalBytes = createMemo(() => pack().entries.reduce((sum, e) => sum + e.size, 0));
  const range = () => declaredRange(pack().format);
  return (
    <div class="pv-page" data-section={section()}>
      <PackBanner session={props.session} icon={props.icon} verdict={verdict()} compact={section() !== 'overview'} onVerdict={() => go('overview')} />
      <div class="pv-layout">
        <nav class="pv-nav" aria-label="Pack sections">
          <Tabs size="sm" orientation="vertical" value={section()} onChange={(v) => go(v as SectionId)} class="pv-nav-tabs">
            <TabList aria-label="Pack sections">
              <For each={visible()}>
                {(s) => (
                  <>
                    <Show when={s.id === 'textures' || (s.id === 'models' && !visible().some((v) => v.id === 'textures'))}><span class="pv-nav-label" role="presentation">Contents</span></Show>
                    <Show when={s.id === 'all'}><span class="pv-nav-rule" role="presentation" /></Show>
                    <Tab value={s.id} icon={s.icon}
                      badge={s.kind === 'page' ? undefined : <span class="pv-count">{(s.kind === 'tree' ? pack().entries.length : bySection().get(s.id)!.length).toLocaleString()}</span>}>
                      {s.label}
                    </Tab>
                  </>
                )}
              </For>
            </TabList>
          </Tabs>
          <dl class="pv-nav-facts">
            <div><dt>Format</dt><dd>{range() ? (range()!.min === range()!.max ? range()!.min : `${range()!.min}–${range()!.max}`) : 'none'}</dd></div>
            <div><dt>Kind</dt><dd>{pack().source === 'zip' ? 'Zip' : 'Folder'}</dd></div>
            <div><dt>Size</dt><dd>{formatSize(totalBytes())}</dd></div>
            <div><dt>Opened in</dt><dd>{pack().openMillis} ms{pack().cached ? ', cached' : ''}</dd></div>
          </dl>
        </nav>
        <section class="pv-pane">
          {/* A section stays mounted once built, so coming back keeps its folder, filter, zoom and
              scroll and costs nothing to rebuild. */}
          <For each={mounted()}>
            {(id) => (
              <div class="pv-deck" data-state={deckState(id)}>
                <Show when={id === 'overview'}>
                  <PackOverview session={props.session} verdict={verdict()} onOpen={openFile} onSection={go} sectionCounts={bySection()} />
                </Show>
                <Show when={id === 'stack'}>
                  <StackView session={props.session} onOpen={openFile} />
                </Show>
                <Show when={sectionOf(id).kind !== 'page'}>
                  <Browser session={props.session} section={sectionOf(id)} entries={bySection().get(id)!}
                    selected={section() === id ? selected() : undefined} onSelect={setSelected} byPath={byPath()} />
                </Show>
              </div>
            )}
          </For>
        </section>
      </div>
    </div>
  );
}

const colors: Record<string, string> = {
  0: '#000000', 1: '#0000AA', 2: '#00AA00', 3: '#00AAAA', 4: '#AA0000', 5: '#AA00AA', 6: '#FFAA00', 7: '#AAAAAA',
  8: '#555555', 9: '#5555FF', a: '#55FF55', b: '#55FFFF', c: '#FF5555', d: '#FF55FF', e: '#FFFF55', f: '#FFFFFF',
};
/** `§` formatting codes to styled spans (the game's own colours; bold, italic, underline, strike; `r` resets). */
export function FormattedText(props: { text: string }) {
  const runs = createMemo(() => {
    const out: { text: string; style: Record<string, string> }[] = [];
    let style: Record<string, string> = {};
    for (const [i, part] of props.text.split('§').entries()) {
      if (i === 0) { out.push({ text: part, style }); continue; }
      const code = part[0]?.toLowerCase();
      if (code in colors) style = { color: colors[code] };
      else if (code === 'l') style = { ...style, 'font-weight': '600' };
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
const plain = (text: string) => text.replace(/§./g, '');

const verdictWords: Record<Verdict['level'], (mc: string) => string> = {
  compatible: (mc) => `Works on ${mc}`,
  partial: (mc) => `Partly works on ${mc}`,
  incompatible: () => 'Made for other versions',
  unknown: () => 'Version unknown',
};

/** The instance-page header, with the pack's own textures as its art and the verdict as its status. */
function PackBanner(props: { session: PackSession; icon?: string; verdict: Verdict; compact: boolean; onVerdict: () => void }) {
  const pack = () => props.session.pack;
  const art = useLoaded(() => String(pack().session), () => packBanner(props.session), 'pack-viewer:banner');
  onCleanup(() => { const url = art.value(); if (url) URL.revokeObjectURL(url); });
  const description = () => pack().description ?? (pack().legacyTexturePack ? 'Texture pack from before 1.6' : '');
  return (
    <header data-vesta="instance-header" class="pv-banner" data-compact={props.compact ? '' : undefined}
      style={{ '--header-image': art.value() ? `url("${art.value()}")` : (props.icon ? `url("${props.icon}")` : 'none') } as never}
      data-art={art.value() ? 'weave' : props.icon ? 'icon' : 'none'}>
      <div data-vesta="instance-header-art" aria-hidden="true" />
      <div data-vesta="instance-header-main">
        <span class="pv-slot pv-banner-icon">
          <Show when={props.icon} fallback={<Icon name="icons/content/resource-pack" size={24} />}>{(src) => <img src={src()} alt="" />}</Show>
        </span>
        <div data-vesta="instance-header-copy">
          <h1 data-vesta="instance-header-title" title={pack().name}>{pack().name.replace(/\.zip$/i, '')}</h1>
          <Show when={description()}>
            <p data-vesta="instance-header-meta" class="pv-motd" title={plain(description())}><span><FormattedText text={description()} /></span></p>
          </Show>
        </div>
        <div data-vesta="instance-header-actions">
          <button type="button" data-vesta="instance-header-status" class="pv-verdict-pill" data-level={props.verdict.level} onClick={() => props.onVerdict()}
            title={props.verdict.reasons.join('\n')}>
            <span data-vesta="instance-header-dot" />
            <span>{verdictWords[props.verdict.level](pack().minecraftVersion ?? 'this version')}</span>
          </button>
        </div>
      </div>
      <Show when={pack().mcmetaError}>
        <div data-vesta="instance-notice" data-tone="danger"><Icon name="icons/status/error" /><p>pack.mcmeta is broken, so Minecraft will refuse this pack. <span>Files are still shown.</span></p></div>
      </Show>
      <Show when={!pack().vanillaVersion && !props.compact}>
        <div data-vesta="instance-notice" data-tone="neutral"><Icon name="icons/status/info" /><p>No {pack().minecraftVersion ?? ''} game files installed yet, so nothing is compared with vanilla. <span>Launch the instance once to get them.</span></p></div>
      </Show>
    </header>
  );
}

const vanillaWords: Record<VanillaState, string> = { changed: 'Replaces vanilla', new: 'Not in vanilla', same: 'Same as vanilla' };

/** Gallery, list, tree or a section page, with the inspector beside it when a file is open. */
function Browser(props: { session: PackSession; section: Section; entries: PackEntry[]; selected?: string; onSelect: (path?: string) => void; byPath: Map<string, PackEntry> }) {
  const kind = () => props.section.kind;
  const filterable = () => ['gallery', 'list', 'tree'].includes(kind());
  const [folder, setFolder] = createSignal('', { name: 'pack-browse:folder' });
  const [vanilla, setVanilla] = createSignal<VanillaFilter>('all', { name: 'pack-browse:vanilla' });
  const search = createSearchQuery('pack-browse:query');
  const [box, setBox] = createSignal(64, { name: 'pack-browse:box' });
  const counts = createMemo(() => {
    const c = { changed: 0, same: 0, new: 0 };
    for (const e of props.entries) if (e.vanilla) c[e.vanilla]++;
    return c;
  });
  const shown = createMemo(() => {
    if (!filterable()) return props.entries;
    const f = folder(), v = vanilla(), q = search.applied().toLowerCase();
    if (!f && v === 'all' && !q) return props.entries;
    return props.entries.filter((e) => (!f || e.path.startsWith(`${f}/`)) && (v === 'all' || e.vanilla === v) && (!q || e.path.toLowerCase().includes(q)));
  });
  // Languages and fonts show one file at a time, picked above the view.
  const pickable = createMemo(() => {
    if (kind() === 'lang') return props.entries.filter((e) => /\.(json|lang)$/i.test(e.path));
    if (kind() === 'fonts') return props.entries.filter((e) => e.path.endsWith('.json'));
    return [];
  });
  const [picked, setPicked] = createSignal<string>();
  const current = () => picked() ?? (kind() === 'lang'
    ? (pickable().find((e) => /\/en_us\.(json|lang)$/i.test(e.path)) ?? pickable()[0])?.path
    : (pickable().find((e) => e.path.endsWith('/font/default.json')) ?? pickable()[0])?.path);
  const entry = () => (props.selected ? props.byPath.get(props.selected) : undefined);
  onSettled(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && props.selected) props.onSelect(undefined); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  // The filter select and zoom slider are the costliest parts of a section to build, and nobody
  // uses them in the first frame: their space is held, and they mount once the content has painted.
  const controls = useAfterPaint('pack-browse:controls');
  return (
    <div class="pv-browse" data-kind={kind()} data-open={entry() ? '' : undefined}>
      <div class="pv-browse-main">
        <div class="pv-bar">
          <Show when={kind() === 'gallery' || kind() === 'list'}>
            <PathBar label={props.section.label} entries={props.entries} folder={folder()} onFolder={(f) => { setFolder(f); }} />
          </Show>
          <Show when={pickable().length}>
            <Select size="sm" class="pv-file-pick" aria-label={kind() === 'lang' ? 'Language file' : 'Font'} value={current()} onChange={(v) => setPicked(v)}
              options={pickable().map((e) => ({ value: e.path, label: pickLabel(e, pickable()) }))} />
          </Show>
          <Show when={kind() === 'sounds' || kind() === 'optifine' || kind() === 'tree'}>
            <span class="pv-bar-title">{props.section.label}</span>
          </Show>
          <span class="pv-bar-gap" />
          <Show when={filterable()}>
            <TextField size="sm" class="pv-bar-search" placeholder="Search" value={search.text()} onChange={search.set} icon={<Icon name="icons/content/search" />} aria-label={`Search ${props.section.label.toLowerCase()}`} />
            <Show when={props.session.pack.vanillaVersion}>
              <Show when={controls()} fallback={<span class="pv-bar-filter pv-bar-later" aria-hidden="true" />}>
              <Select size="sm" class="pv-bar-filter" aria-label="Compare with vanilla" value={vanilla()} onChange={(v) => setVanilla(v as VanillaFilter)}
                options={[
                  { value: 'all', label: 'Everything' },
                  { value: 'changed', label: `${vanillaWords.changed} · ${counts().changed}` },
                  { value: 'new', label: `${vanillaWords.new} · ${counts().new}` },
                  { value: 'same', label: `${vanillaWords.same} · ${counts().same}` },
                ]} />
              </Show>
            </Show>
          </Show>
          <Show when={kind() === 'gallery'}>
            <Show when={controls()} fallback={<span class="pv-bar-zoom pv-bar-later" aria-hidden="true" />}>
            <Slider class="pv-bar-zoom" aria-label="Tile size" showValue={false} value={[box()]} min={32} max={192} step={16} onChange={([v]) => setBox(v)} size="sm" />
            </Show>
          </Show>
          <Show when={filterable()}><span class="pv-count">{shown().length.toLocaleString()}</span></Show>
        </div>
        <div class="pv-browse-body">
          <Show when={filterable() && !shown().length}>
            <p class="pv-empty">Nothing here matches.</p>
          </Show>
          <Show when={kind() === 'gallery' && shown().length}>
            <TextureGrid session={props.session} entries={shown()} box={box()} selected={props.selected} onOpen={props.onSelect} />
          </Show>
          <Show when={kind() === 'list' && shown().length}>
            <FileList entries={shown()} folder={folder()} selected={props.selected} onOpen={props.onSelect} />
          </Show>
          <Show when={kind() === 'tree' && shown().length}>
            <FileTree entries={shown()} searching={!!search.applied()} selected={props.selected} onFile={props.onSelect} />
          </Show>
          <Show when={kind() === 'lang' && current()}>{(path) => <LangTable session={props.session} path={path()} />}</Show>
          <Show when={kind() === 'fonts' && current()}>{(path) => <FontView session={props.session} path={path()} />}</Show>
          <Show when={kind() === 'sounds'}><SoundsView session={props.session} entries={props.entries} /></Show>
          <Show when={kind() === 'optifine'}><OptifineOverview session={props.session} entries={props.entries} onOpen={props.onSelect} /></Show>
        </div>
      </div>
      <Show when={entry()}>
        {(e) => <Inspector session={props.session} entry={e()} onClose={() => props.onSelect(undefined)} />}
      </Show>
    </div>
  );
}

/** `en_us` alone, or `demo · en_us` when more than one namespace has languages. */
function pickLabel(entry: PackEntry, all: PackEntry[]) {
  const name = entry.path.split('/').at(-1)!.replace(/\.(json|lang)$/i, '');
  const namespaces = new Set(all.map((e) => e.namespace));
  const where = [entry.overlay, namespaces.size > 1 ? entry.namespace : undefined].filter(Boolean).join(' · ');
  return where ? `${name} · ${where}` : name;
}

/** The folder everything in a section shares, e.g. `assets` (shown as the root crumb). */
function sharedFolder(entries: PackEntry[]) {
  if (!entries.length) return '';
  let parts = entries[0].path.split('/').slice(0, -1);
  for (const e of entries) {
    const other = e.path.split('/');
    let i = 0;
    while (i < parts.length && i < other.length - 1 && parts[i] === other[i]) i++;
    parts = parts.slice(0, i);
    if (!parts.length) break;
  }
  return parts.join('/');
}

/** Subfolders one level below `folder`, with how many files each holds. */
function subfolders(entries: PackEntry[], folder: string) {
  const prefix = folder ? `${folder}/` : '';
  const out = new Map<string, number>();
  for (const e of entries) {
    if (!e.path.startsWith(prefix)) continue;
    const rest = e.path.slice(prefix.length).split('/');
    if (rest.length > 1) out.set(rest[0], (out.get(rest[0]) ?? 0) + 1);
  }
  return [...out].sort((a, b) => a[0].localeCompare(b[0]));
}

/**
 * Where you are inside a section, like a file manager's address bar: each crumb jumps back up,
 * and the chevron after it lists the folders below, with counts.
 */
function PathBar(props: { label: string; entries: PackEntry[]; folder: string; onFolder: (folder: string) => void }) {
  const root = createMemo(() => sharedFolder(props.entries));
  const crumbs = createMemo(() => {
    const out = [{ name: props.label, path: root() }];
    if (!props.folder || props.folder === root()) return out;
    const rest = props.folder.slice(root() ? root().length + 1 : 0).split('/');
    let at = root();
    for (const part of rest) { at = at ? `${at}/${part}` : part; out.push({ name: part, path: at }); }
    return out;
  });
  return (
    <div class="pv-path" role="navigation" aria-label="Folder">
      <For each={crumbs()}>
        {(crumb, index) => {
          const below = createMemo(() => subfolders(props.entries, crumb.path));
          return (
            <>
              <button type="button" class="pv-path-crumb" data-current={index() === crumbs().length - 1 ? '' : undefined}
                onClick={() => props.onFolder(crumb.path === root() ? '' : crumb.path)}>{crumb.name}</button>
              <Show when={below().length}>
                <Menu placement="bottom-start" trigger={(menuProps) => (
                  <IconButton {...menuProps} size="sm" variant="ghost" class="pv-path-more" label={`Folders in ${crumb.name}`} tooltip={false} icon={<Icon name="icons/controls/chevron-right" size={14} />} />
                )}>
                  <For each={below()}>
                    {([name, count]) => (
                      <MenuItem icon={<Icon name="icons/content/folder" />} shortcut={count.toLocaleString()} onSelect={() => props.onFolder(crumb.path ? `${crumb.path}/${name}` : name)}>{name}</MenuItem>
                    )}
                  </For>
                </Menu>
              </Show>
            </>
          );
        }}
      </For>
    </div>
  );
}

/** Flat file list for models, shaders and other files: name first, where it lives second. */
function FileList(props: { entries: PackEntry[]; folder: string; selected?: string; onOpen: (path: string) => void }) {
  const [scroller, setScroller] = createSignal<HTMLDivElement>();
  return (
    <div class="pv-scroll" ref={setScroller}>
      <VirtualList items={props.entries} key={(e) => e.path} rowHeight={36} scrollElement={scroller()}>
        {(e) => (
          <button type="button" class="pv-file-row" title={e().path} data-selected={e().path === props.selected ? '' : undefined} onClick={() => props.onOpen(e().path)}>
            <span class="pv-vdot" data-state={e().vanilla ?? undefined} />
            <span class="pv-file-name">{e().path.split('/').at(-1)}<span class="pv-file-kind">{e().path.split('/').at(-2)}</span></span>
            <span class="pv-file-where">{e().path.split('/').slice(0, -1).join('/').slice(props.folder ? props.folder.length + 1 : 0)}</span>
            <span class="pv-file-size">{formatSize(e().size)}</span>
          </button>
        )}
      </VirtualList>
    </div>
  );
}

/** One open file: its name and where it sits, what the game does with it, then the preview. */
function Inspector(props: { session: PackSession; entry: PackEntry; onClose: () => void }) {
  const name = () => props.entry.path.split('/').at(-1)!;
  const where = () => props.entry.path.split('/').slice(0, -1).join('/');
  return (
    <aside class="pv-inspector" aria-label={name()}>
      <header class="pv-inspector-head">
        <div class="pv-inspector-title">
          <h2>{name()}</h2>
          <span class="pv-path-text" title={props.entry.path}>{where()}</span>
        </div>
        <IconButton size="sm" variant="ghost" label="Close" icon={<Icon name="icons/actions/close" />} onClick={() => props.onClose()} />
      </header>
      <div class="pv-inspector-facts">
        <Show when={props.entry.vanilla}>{(state) => <span><span class="pv-vdot" data-state={state()} />{vanillaWords[state()]}</span>}</Show>
        <Show when={props.entry.overlay}><span>Overlay {props.entry.overlay}</span></Show>
        <span>{formatSize(props.entry.size)}</span>
        <StackLine session={props.session} entry={props.entry} />
      </div>
      <div class="pv-inspector-body">
        <Show when={props.entry.path} keyed>{(_path) => <FileDetail session={props.session} entry={props.entry} />}</Show>
      </div>
    </aside>
  );
}

const noEntries: PackEntry[] = [];
type BuiltTree = { nodes: TreeNode[]; leaves: Map<string, number>; states: Map<string, VanillaState | null | undefined> };
/** Trees are cached per entry list, so returning to All files reuses one. */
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

function FileTree(props: { entries: PackEntry[]; searching: boolean; selected?: string; onFile: (path: string) => void }) {
  const [scroller, setScroller] = createSignal<HTMLDivElement>();
  const [toggled, setToggled] = createSignal<ReadonlySet<string>>(new Set(), { name: 'pack-viewer:toggled' });
  // A new entry list reaches the tree one frame later, so the pane paints first.
  const [entries, setEntries] = createSignal<PackEntry[]>(untrack(() => props.entries) ?? noEntries, { name: 'pack-viewer:tree-entries' });
  createEffect(() => props.entries, (next) => {
    const raf = requestAnimationFrame(() => setEntries(() => next));
    return () => cancelAnimationFrame(raf);
  });
  const tree = createMemo(() => cachedTree(entries()));
  const rows = createMemo(() => {
    const { nodes, leaves, states } = tree();
    const out: Row[] = [];
    const walk = (list: TreeNode[], depth: number) => {
      for (const node of list) {
        // Single-child folder chains open by default, as do the first three levels.
        const open = props.searching || ((depth < 3 || list.length === 1) !== toggled().has(node.path));
        out.push({ path: node.path, name: node.name, depth, directory: node.directory, open, count: node.directory ? leaves.get(node.path) ?? 0 : 0, vanilla: states.get(node.path) });
        if (node.directory && open) walk(node.children, depth + 1);
      }
    };
    walk(nodes, 0);
    return out;
  });
  const toggle = (path: string) => setToggled((prev) => { const next = new Set(prev); if (next.has(path)) next.delete(path); else next.add(path); return next; });
  return (
    <div class="pv-scroll" ref={setScroller}>
      <VirtualList items={rows()} key={(row) => row.path} rowHeight={32} scrollElement={scroller()}>
        {(row) => (
          <button type="button" class="pv-tree-row" style={{ 'padding-inline-start': `${row().depth * 16 + 8}px` }}
            data-selected={row().path === props.selected ? '' : undefined} title={row().path}
            onClick={() => { if (row().directory) toggle(row().path); else props.onFile(row().path); }}>
            <span class="pv-tree-caret">{row().directory ? <Icon name={row().open ? 'icons/controls/chevron-down' : 'icons/controls/chevron-right'} size={14} /> : <span class="pv-vdot" data-state={row().vanilla ?? undefined} />}</span>
            <span class="pv-tree-name">{row().name}</span>
            <span class="pv-count">{row().directory ? row().count.toLocaleString() : ''}</span>
          </button>
        )}
      </VirtualList>
    </div>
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
      <Show when={view() === 'sound'}><div class="pv-sound-hero"><span class="pv-slot pv-sound-slot"><PlayButton session={props.session} path={path()} /></span><span>{innerPath(props.entry).split('/sounds/').at(-1)}</span></div></Show>
      <Show when={view() === 'model'}><ModelView session={props.session} path={path()} /></Show>
      <Show when={view() === 'font'}><FontView session={props.session} path={path()} /></Show>
      <Show when={view() === 'optifine'}><OptifineDetail session={props.session} entry={props.entry} /></Show>
      <Show when={view() === 'text'}><TextView session={props.session} path={path()} size={props.entry.size} /></Show>
    </>
  );
}
