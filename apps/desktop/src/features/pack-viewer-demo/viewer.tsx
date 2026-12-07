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
import { useLoaded } from './use-loaded';
import '../../components/page-header.css';
import './viewer.css';

export type SectionId = 'overview' | 'stack' | 'textures' | 'models' | 'fonts' | 'lang' | 'sounds' | 'shaders' | 'optifine' | 'other' | 'all';
/** How a section shows its files. */
type Kind = 'page' | 'gallery' | 'list' | 'tree' | 'lang' | 'fonts' | 'sounds' | 'optifine';
export interface Section { id: SectionId; label: string; icon: JSX.Element; kind: Kind; categories?: PackCategory[]; match?: (entry: PackEntry) => boolean }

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
/** A section's definition (label, icon, how it shows files); also used by the mod inspector (VES-242). */
export const sectionOf = (id: SectionId) => sections.find((s) => s.id === id)!;
export const sectionForCategory = (category: PackCategory): SectionId => sections.find((s) => s.categories?.includes(category))?.id ?? 'all';
const sectionForEntry = (entry: PackEntry): SectionId => (isOptifineEntry(entry) && optifineDetailKind(entry) ? 'optifine' : sectionForCategory(entry.category));

export const formatSize = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`);

export interface PackTitle { name: string; icon?: string }

/** The viewer and its window chrome: `titlebar` draws the window's titlebar from the pack's name and icon. */
export function PackViewer(props: { instanceId: number; resourceId: number; titlebar: (title: () => PackTitle) => JSX.Element }) {
  const opened = useLoaded(() => `${props.instanceId}:${props.resourceId}`, async () => packSession(await openPack(props.instanceId, props.resourceId)), 'pack-viewer:open');
  onCleanup(() => { stopSound(); opened.value()?.close(); });
  const icon = useLoaded(() => (opened.value()?.pack.hasIcon ? String(opened.value()!.pack.session) : undefined), () => opened.value()!.url('pack.png'), 'pack-viewer:icon');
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
  const { mounted, mount, show: showDeck, state: deckState } = createDeck<SectionId>(section, 'overview', 'pack-viewer');
  const show = (next: SectionId) => { showDeck(next); setSection(next); };
  const go = (next: SectionId) => { show(next); setSelected(undefined); };
  /** Opens a file from anywhere (overview links, stack rows): its section, then the file. */
  const openFile = (path: string) => {
    const entry = byPath().get(path);
    if (!entry) return;
    show(sectionForEntry(entry));
    setSelected(path);
  };
  // Textures is the usual first stop: build it while the overview is idle, so the first switch is instant.
  onSettled(() => {
    const warm = () => { if (untrack(bySection).get('textures')?.length) mount('textures'); };
    const handle = requestIdleCallback(warm, { timeout: 1500 });
    return () => cancelIdleCallback(handle);
  });
  const totalBytes = createMemo(() => pack().entries.reduce((sum, e) => sum + e.size, 0));
  const range = () => declaredRange(pack().format);
  return (
    <div class="pv-page" data-section={section()}>
      <PackBanner session={props.session} icon={props.icon} verdict={verdict()} compact={section() !== 'overview'} onVerdict={() => go('overview')} />
      <div class="pv-layout">
        <SectionNav label="Pack sections" value={section()} onChange={(v) => go(v as SectionId)}
          items={visible().map((s) => ({
            id: s.id, label: s.label, icon: s.icon,
            count: s.kind === 'page' ? undefined : s.kind === 'tree' ? pack().entries.length : bySection().get(s.id)!.length,
            group: s.id === 'textures' || (s.id === 'models' && !visible().some((v) => v.id === 'textures')) ? 'Contents' : undefined,
            rule: s.id === 'all',
          }))}
          facts={[
            ['Format', range() ? (range()!.min === range()!.max ? range()!.min : `${range()!.min}–${range()!.max}`) : 'none'],
            ['Kind', pack().source === 'zip' ? 'Zip' : 'Folder'],
            ['Size', formatSize(totalBytes())],
            ['Opened in', `${pack().openMillis} ms${pack().cached ? ', cached' : ''}`],
          ]} />
        <section class="pv-pane">
          {/* A section stays mounted once built, so coming back keeps its folder, filter, zoom and
              scroll and costs nothing to rebuild. */}
          <For each={mounted()}>
            {(id) => (
              <div class="pv-deck" data-state={deckState(id)} inert={section() !== id}>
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

/**
 * Sections that stay mounted once built, so coming back keeps their scroll and state. `mounted`
 * lists them in build order; `state` is active, parked (seen, skipped by layout and paint) or
 * warming (built ahead, laid out but invisible). Shared with the mod inspector (VES-242).
 */
export function createDeck<T extends string>(current: () => T, first: T, name: string) {
  const [mounted, setMounted] = createSignal<T[]>([first], { name: `${name}:mounted` });
  const [seen, setSeen] = createSignal<ReadonlySet<T>>(new Set([first]), { name: `${name}:seen` });
  const mount = (id: T) => { if (!untrack(mounted).includes(id)) setMounted((m) => [...m, id]); };
  const show = (id: T) => { mount(id); if (!untrack(seen).has(id)) setSeen((s) => new Set([...s, id])); };
  const state = (id: T) => (current() === id ? 'active' : seen().has(id) ? 'parked' : 'warming');
  return { mounted, mount, show, state };
}

export interface NavItem { id: string; label: string; icon: JSX.Element; count?: number; group?: string; rule?: boolean }

/** The section sidebar: vertical tabs with counts, optional group labels and a facts list below. */
export function SectionNav(props: { label: string; items: NavItem[]; value: string; onChange: (id: string) => void; facts: [string, string][] }) {
  return (
    <nav class="pv-nav" aria-label={props.label}>
      <Tabs size="sm" orientation="vertical" value={props.value} onChange={(v) => props.onChange(v)} class="pv-nav-tabs">
        <TabList aria-label={props.label}>
          <For each={props.items}>
            {(s) => (
              <>
                <Show when={s.group}><span class="pv-nav-label" role="presentation">{s.group}</span></Show>
                <Show when={s.rule}><span class="pv-nav-rule" role="presentation" /></Show>
                <Tab value={s.id} icon={s.icon} badge={s.count === undefined ? undefined : <span class="pv-count">{s.count.toLocaleString()}</span>}>
                  {s.label}
                </Tab>
              </>
            )}
          </For>
        </TabList>
      </Tabs>
      <dl class="pv-nav-facts">
        <For each={props.facts}>{([term, value]) => <div><dt>{term}</dt><dd>{value}</dd></div>}</For>
      </dl>
    </nav>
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
    <ViewerBanner art={art.value()} icon={props.icon} fallbackIcon="icons/content/resource-pack" compact={props.compact}
      title={pack().name.replace(/\.zip$/i, '')} titleTip={pack().name}
      description={description() ? <FormattedText text={description()} /> : undefined} descriptionTip={plain(description())}
      status={{ level: props.verdict.level, text: verdictWords[props.verdict.level](pack().minecraftVersion ?? 'this version'), tip: props.verdict.reasons.join('\n'), onClick: props.onVerdict }}>
      <Show when={pack().mcmetaError}>
        <div data-vesta="instance-notice" data-tone="danger"><Icon name="icons/status/error" /><p>pack.mcmeta is broken, so Minecraft will refuse this pack. <span>Files are still shown.</span></p></div>
      </Show>
      <Show when={!pack().vanillaVersion && !props.compact}>
        <div data-vesta="instance-notice" data-tone="neutral"><Icon name="icons/status/info" /><p>No {pack().minecraftVersion ?? ''} game files installed yet, so nothing is compared with vanilla. <span>Launch the instance once to get them.</span></p></div>
      </Show>
    </ViewerBanner>
  );
}

/**
 * The instance-page header: art behind, the slot icon, title and one line of description, a
 * status pill on the right and notices below. Shared with the mod inspector (VES-242).
 * `status.level` is compatible, partial, incompatible or unknown (the pill's colour).
 */
export function ViewerBanner(props: {
  art?: string; icon?: string; fallbackIcon: string; compact: boolean;
  title: string; titleTip?: string; description?: JSX.Element; descriptionTip?: string;
  status?: { level: string; text: string; tip?: string; onClick?: () => void };
  children?: JSX.Element;
}) {
  return (
    <header data-vesta="instance-header" class="pv-banner" data-compact={props.compact ? '' : undefined}
      style={{ '--header-image': props.art ? `url("${props.art}")` : (props.icon ? `url("${props.icon}")` : 'none') } as never}
      data-art={props.art ? 'weave' : props.icon ? 'icon' : 'none'}>
      <div data-vesta="instance-header-art" aria-hidden="true" />
      <div data-vesta="instance-header-main">
        <span class="pv-slot pv-banner-icon">
          <Show when={props.icon} fallback={<Icon name={props.fallbackIcon} size={24} />}>{(src) => <img src={src()} alt="" />}</Show>
        </span>
        <div data-vesta="instance-header-copy">
          <h1 data-vesta="instance-header-title" title={props.titleTip ?? props.title}>{props.title}</h1>
          <Show when={props.description}>
            <p data-vesta="instance-header-meta" class="pv-motd" title={props.descriptionTip}><span>{props.description}</span></p>
          </Show>
        </div>
        <Show when={props.status}>
          {(status) => (
            <div data-vesta="instance-header-actions">
              <button type="button" data-vesta="instance-header-status" class="pv-verdict-pill" data-level={status().level} onClick={() => status().onClick?.()} title={status().tip}>
                <span data-vesta="instance-header-dot" />
                <span>{status().text}</span>
              </button>
            </div>
          )}
        </Show>
      </div>
      {props.children}
    </header>
  );
}

const vanillaWords: Record<VanillaState, string> = { changed: 'Replaces vanilla', new: 'Not in vanilla', same: 'Same as vanilla' };

/**
 * Gallery, list, tree or a section page, with the inspector beside it when a file is open.
 * Shared with the mod inspector (VES-242), which passes `stack={false}` (a mod jar is not in the
 * resource pack stack).
 */
export function Browser(props: { session: PackSession; section: Section; entries: PackEntry[]; selected?: string; onSelect: (path?: string) => void; byPath: Map<string, PackEntry>; stack?: boolean }) {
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
              <Select size="sm" class="pv-bar-filter" aria-label="Compare with vanilla" value={vanilla()} onChange={(v) => setVanilla(v as VanillaFilter)}
                options={[
                  { value: 'all', label: 'Everything' },
                  { value: 'changed', label: `${vanillaWords.changed} · ${counts().changed}` },
                  { value: 'new', label: `${vanillaWords.new} · ${counts().new}` },
                  { value: 'same', label: `${vanillaWords.same} · ${counts().same}` },
                ]} />
            </Show>
          </Show>
          <Show when={kind() === 'gallery'}>
            <Slider class="pv-bar-zoom" aria-label="Tile size" showValue={false} value={[box()]} min={32} max={192} step={16} onChange={([v]) => setBox(v)} size="sm" />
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
        {(e) => <Inspector session={props.session} entry={e()} stack={props.stack ?? true} onClose={() => props.onSelect(undefined)} />}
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
function Inspector(props: { session: PackSession; entry: PackEntry; stack: boolean; onClose: () => void }) {
  return (
    <DetailPanel title={props.entry.path.split('/').at(-1)!} subtitle={props.entry.path.split('/').slice(0, -1).join('/')} subtitleTip={props.entry.path} onClose={props.onClose}
      facts={<>
        <Show when={props.entry.vanilla}>{(state) => <span><span class="pv-vdot" data-state={state()} />{vanillaWords[state()]}</span>}</Show>
        <Show when={props.entry.overlay}><span>Overlay {props.entry.overlay}</span></Show>
        <span>{formatSize(props.entry.size)}</span>
        <Show when={props.stack}><StackLine session={props.session} entry={props.entry} /></Show>
      </>}>
      <Show when={props.entry.path} keyed>{(_path) => <FileDetail session={props.session} entry={props.entry} />}</Show>
    </DetailPanel>
  );
}

/** The panel beside a list: title, where it lives, a facts line, then the body. Shared with the mod inspector (VES-242). */
export function DetailPanel(props: { title: JSX.Element; subtitle?: JSX.Element; subtitleTip?: string; facts?: JSX.Element; onClose: () => void; children: JSX.Element }) {
  return (
    <aside class="pv-inspector" aria-label={typeof props.title === 'string' ? props.title : undefined}>
      <header class="pv-inspector-head">
        <div class="pv-inspector-title">
          <h2>{props.title}</h2>
          <Show when={props.subtitle}><span class="pv-path-text" title={props.subtitleTip}>{props.subtitle}</span></Show>
        </div>
        <IconButton size="sm" variant="ghost" label="Close" icon={<Icon name="icons/actions/close" />} onClick={() => props.onClose()} />
      </header>
      <Show when={props.facts}><div class="pv-inspector-facts">{props.facts}</div></Show>
      <div class="pv-inspector-body">{props.children}</div>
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
