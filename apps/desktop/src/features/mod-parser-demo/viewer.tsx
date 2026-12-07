// DEMO (VES-242): dev-only mod content parser. Opened from a mod's row menu in an instance
// (see entry.tsx). Read-only; delete this folder to remove it. Textures, models and the 3D
// preview come from the resource pack viewer demo (features/pack-viewer-demo).
import { For, Show, createMemo, createSignal, onCleanup } from 'solid-js';
import { Badge, Dialog, Tab, TabList, Tabs } from '@vesta/ui';
import { Notice } from '../../components/notice';
import { useLoaded } from '../pack-viewer-demo/use-loaded';
import { stopSound } from '../pack-viewer-demo/lang-sounds';
import { openMod, type JarReport, type ModMeta, type ModSession } from './api';
import { MetadataView } from './metadata';
import { ContentView } from './content';
import { RecipesView } from './recipes';
import { ItemsView } from './items';
import { InstanceView } from './instance-view';
import { OverviewView } from './overview';
import '../pack-viewer-demo/viewer.css';
import './mod-viewer.css';

type TabId = 'overview' | 'metadata' | 'content' | 'recipes' | 'items' | 'instance';

export function ModParserDemo(props: { instanceId: number; resourceId: number; onClose: () => void }) {
  const opened = useLoaded(() => `${props.instanceId}:${props.resourceId}`, () => openMod(props.instanceId, props.resourceId), 'mod-parser:open');
  onCleanup(() => { stopSound(); opened.value()?.close(); });
  return (
    <Dialog open onOpenChange={(open) => { if (!open) props.onClose(); }} size="lg" class="pv-dialog md-dialog" localOverlays
      title={<span class="pv-title">{opened.value() ? primaryName(opened.value()!) : 'Mod'} <Badge size="sm" tone="warning">Demo</Badge></span>}>
      <Show when={opened.value()} fallback={
        <Show when={opened.error()} fallback={<p class="pv-muted pv-pad">Reading the jar…</p>}>
          <Notice tone="danger" details={opened.error()}>This mod could not be read.</Notice>
        </Show>
      }>
        {(session) => <ModBody session={session()} />}
      </Show>
    </Dialog>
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

const primaryName = (s: ModSession) => {
  const meta = activeMetas(s.report.metas, s.instance.loader)[0] ?? s.report.metas[0];
  return meta?.name ?? meta?.id ?? s.pack.pack.name;
};

function ModBody(props: { session: ModSession }) {
  const [tab, setTab] = createSignal<TabId>('overview', { name: 'mod-parser:tab' });
  /** Item to show when jumping to the Items tab from elsewhere. */
  const [item, setItem] = createSignal<string>();
  const report = () => props.session.report;
  const counts = () => report().content.counts;
  const openItem = (id: string) => { setItem(id); setTab('items'); };
  const tabs = createMemo(() => [
    { id: 'overview' as const, label: 'Overview' },
    { id: 'metadata' as const, label: 'Metadata', badge: report().nested.length ? `${report().nested.length} nested` : undefined },
    { id: 'content' as const, label: 'Content' },
    { id: 'recipes' as const, label: 'Recipes', badge: String(counts().recipes ?? 0) },
    { id: 'items' as const, label: 'Items & blocks', badge: String(report().content.things.length) },
    { id: 'instance' as const, label: 'Whole instance' },
  ]);
  return (
    <div class="pv-body">
      <ModHeader session={props.session} />
      <Tabs value={tab()} onChange={(v) => setTab(v as TabId)} size="sm">
        <TabList>
          <For each={tabs()}>{(t) => <Tab value={t.id} badge={t.badge ? <Badge size="sm">{t.badge}</Badge> : undefined}>{t.label}</Tab>}</For>
        </TabList>
      </Tabs>
      <div class="md-panel">
        <Show when={tab() === 'overview'}><OverviewView session={props.session} onTab={(t) => setTab(t as TabId)} onItem={openItem} /></Show>
        <Show when={tab() === 'metadata'}><MetadataView session={props.session} /></Show>
        <Show when={tab() === 'content'}><ContentView session={props.session} onItem={openItem} /></Show>
        <Show when={tab() === 'recipes'}><RecipesView session={props.session} onItem={openItem} /></Show>
        <Show when={tab() === 'items'}><ItemsView session={props.session} selected={item()} onSelect={setItem} /></Show>
        <Show when={tab() === 'instance'}><InstanceView instanceId={props.session.instance.id} loader={props.session.instance.loader} onIndexed={props.session.resetIcons} /></Show>
      </div>
    </div>
  );
}

function ModHeader(props: { session: ModSession }) {
  const report = () => props.session.report;
  const active = () => activeMetas(report().metas, props.session.instance.loader);
  const meta = () => active()[0] ?? report().metas[0];
  const icon = useLoaded(() => report().metas.find((m) => m.icon)?.icon ?? undefined, (p) => props.session.pack.url(p), 'mod-parser:icon');
  const formats = () => [...new Set(report().metas.map((m) => m.loader))];
  return (
    <header class="pv-header">
      <span class="pv-icon md-mod-icon">
        <Show when={icon.value()} fallback={<span class="md-icon-text">{(meta()?.name ?? report().file).slice(0, 2)}</span>}>{(src) => <img src={src()} alt="" />}</Show>
      </span>
      <div class="pv-header-text">
        <p class="md-header-line">
          <strong>{meta()?.name ?? meta()?.id ?? report().file}</strong>
          <Show when={meta()?.version}> <span class="pv-muted">{meta()!.version}</span></Show>
          <Show when={meta()?.id}> <code class="pv-muted">{meta()!.id}</code></Show>
        </p>
        <Show when={meta()?.description}><p class="md-description">{meta()!.description}</p></Show>
        <div class="pv-badges">
          <For each={formats()}>{(f) => <Badge size="sm" tone={active().some((m) => m.loader === f) ? 'accent' : 'neutral'}>{f}</Badge>}</For>
          <Badge size="sm">{report().file}</Badge>
          <Show when={props.session.disabled}><Badge size="sm" tone="warning">Disabled</Badge></Show>
          <Badge size="sm" title={`Parsed in ${report().millis} ms; opened in ${props.session.openMillis} ms`}>{props.session.instance.name} · {props.session.instance.loader ?? 'vanilla'} {props.session.instance.minecraftVersion}</Badge>
        </div>
      </div>
      <div class="pv-header-notes">
        <Show when={report().error}><Notice tone="warning" variant="inline">{report().error}</Notice></Show>
        <Show when={report().metas.length && !active().length}>
          <Notice tone="danger" variant="inline">This jar has no metadata for {props.session.instance.loader ?? 'this instance'}'s loader, so it won't load here.</Notice>
        </Show>
      </div>
    </header>
  );
}

/** Depth-first list of a jar and its nested jars, with the chain of paths to reach each. */
export function flatten(report: JarReport, chain: string[] = []): { report: JarReport; chain: string[] }[] {
  return [{ report, chain }, ...report.nested.flatMap((n) => flatten(n, [...chain, n.file]))];
}
