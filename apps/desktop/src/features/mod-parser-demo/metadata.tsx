// DEMO (VES-242): every metadata file in the jar, and its nested (jar-in-jar) mods.
import { For, Show, createSignal } from 'solid-js';
import { Badge } from '@vesta/ui';
import { CodeBlock } from '../pack-viewer-demo/code-view';
import { useLoaded } from '../pack-viewer-demo/use-loaded';
import type { Dependency, JarReport, ModMeta, ModSession } from './api';
import { CountBadges, fileSize } from './parts';
import { activeMetas } from './viewer';

const depTone = (kind: Dependency['kind']) => (kind === 'required' ? 'accent' : kind === 'incompatible' ? 'danger' : kind === 'discouraged' ? 'warning' : 'neutral');

export function MetadataView(props: { session: ModSession }) {
  const report = () => props.session.report;
  const active = () => activeMetas(report().metas, props.session.instance.loader);
  const [raw, setRaw] = createSignal<{ chain: string[]; path: string }>();
  return (
    <div class="md-scroll">
      <div class="pv-overview">
        <For each={report().metas} fallback={<p class="pv-muted">No fabric.mod.json, quilt.mod.json, mods.toml, neoforge.mods.toml or mcmod.info in this jar.</p>}>
          {(meta) => <MetaCard meta={meta} active={active().includes(meta)} onRaw={() => setRaw({ chain: [], path: meta.source })} />}
        </For>
      </div>
      <Show when={raw()} keyed>{(r) => <RawFile session={props.session} chain={r.chain} path={r.path} onClose={() => setRaw(undefined)} />}</Show>
      <section class="pv-ov-section md-section">
        <h3 class="pv-heading">Nested jars (jar-in-jar)</h3>
        <Show when={report().nested.length} fallback={<p class="pv-muted">This jar carries no other jars.</p>}>
          <div class="md-nested">
            <For each={report().nested}>{(n) => <NestedJar session={props.session} report={n} chain={[n.file]} depth={0} onRaw={setRaw} />}</For>
          </div>
        </Show>
      </section>
    </div>
  );
}

function MetaCard(props: { meta: ModMeta; active: boolean; onRaw?: () => void }) {
  const m = () => props.meta;
  const deps = (kinds: Dependency['kind'][]) => m().dependencies.filter((d) => kinds.includes(d.kind));
  return (
    <section class="pv-ov-section md-card">
      <h3 class="pv-heading md-card-title">
        <span>{m().source}</span>
        <Badge size="sm" tone={props.active ? 'accent' : 'neutral'}>{props.active ? 'Read by this instance' : `${m().loader} only`}</Badge>
        <Show when={props.onRaw}><button type="button" class="md-link" onClick={() => props.onRaw?.()}>View file</button></Show>
      </h3>
      <For each={m().warnings}>{(w) => <p class="pv-error">{w}</p>}</For>
      <dl class="pv-ov-list">
        <dt>Id</dt><dd><code>{m().id || '—'}</code></dd>
        <dt>Name</dt><dd>{m().name ?? '—'}</dd>
        <dt>Version</dt><dd>{m().version ?? '—'}</dd>
        <Show when={m().authors.length}><dt>Authors</dt><dd>{m().authors.join(', ')}</dd></Show>
        <Show when={m().license}><dt>License</dt><dd>{m().license}</dd></Show>
        <Show when={m().environment}><dt>Side</dt><dd>{m().environment === '*' ? 'Client and server' : m().environment}</dd></Show>
        <dt>Minecraft</dt><dd><code>{m().minecraft ?? 'any'}</code></dd>
        <dt>Loader</dt><dd>{m().loader} <code>{m().loaderVersion ?? 'any version'}</code></dd>
        <Show when={m().homepage}><dt>Homepage</dt><dd class="md-wrap">{m().homepage}</dd></Show>
        <Show when={m().provides.length}><dt>Provides</dt><dd class="pv-ov-inline"><For each={m().provides}>{(p) => <code>{p}</code>}</For></dd></Show>
        <dt>Requires</dt><dd><DepList deps={deps(['required'])} /></dd>
        <Show when={deps(['optional', 'recommends', 'suggests']).length}><dt>Optional</dt><dd><DepList deps={deps(['optional', 'recommends', 'suggests'])} /></dd></Show>
        <Show when={deps(['incompatible', 'discouraged']).length}><dt>Incompatible</dt><dd><DepList deps={deps(['incompatible', 'discouraged'])} /></dd></Show>
        <dt>Entrypoints</dt>
        <dd>
          <Show when={m().entrypoints.length} fallback={<span class="pv-muted">{m().loader.includes('forge') ? '@Mod classes (found by scanning, not declared)' : 'None'}</span>}>
            <div class="pv-ov-stack">
              <For each={m().entrypoints}>{([key, classes]) => <span><Badge size="sm">{key}</Badge> <For each={classes}>{(c) => <code class="md-class">{c}</code>}</For></span>}</For>
            </div>
          </Show>
        </dd>
        <dt>Mixins</dt>
        <dd><Show when={m().mixins.length} fallback={<span class="pv-muted">None</span>}><div class="pv-ov-stack"><For each={m().mixins}>{(x) => <code>{x}</code>}</For></div></Show></dd>
        <Show when={m().accessWidener}><dt>Access widener</dt><dd><code>{m().accessWidener}</code></dd></Show>
      </dl>
    </section>
  );
}

function DepList(props: { deps: Dependency[] }) {
  return (
    <Show when={props.deps.length} fallback={<span class="pv-muted">Nothing</span>}>
      <div class="pv-ov-inline">
        <For each={props.deps}>
          {(d) => <Badge size="sm" tone={depTone(d.kind)} title={`${d.kind}${d.side ? `, ${d.side}` : ''}`}>{d.id}{d.range && d.range !== '*' ? ` ${d.range}` : ''}</Badge>}
        </For>
      </div>
    </Show>
  );
}

function NestedJar(props: { session: ModSession; report: JarReport; chain: string[]; depth: number; onRaw: (r: { chain: string[]; path: string }) => void }) {
  const [open, setOpen] = createSignal(false);
  const meta = () => activeMetas(props.report.metas, props.session.instance.loader)[0] ?? props.report.metas[0];
  const counts = () => props.report.content.counts;
  return (
    <div class="md-nested-row" style={{ 'margin-inline-start': `${props.depth * 16}px` }}>
      <button type="button" class="pv-ov-row" onClick={() => setOpen(!open())}>
        <span><span class="pv-tree-caret">{open() ? '▾' : '▸'}</span> <code>{meta()?.id ?? props.report.file.split('/').at(-1)}</code> {meta()?.version ?? ''}</span>
        <span class="pv-muted">{props.report.file.split('/').at(-1)} · {fileSize(props.report.size)}{props.report.nested.length ? ` · ${props.report.nested.length} nested` : ''}</span>
      </button>
      <Show when={open()}>
        <div class="md-nested-body">
          <Show when={props.report.error}><p class="pv-error">{props.report.error}</p></Show>
          <CountBadges counts={counts()} keys={['items', 'blocks', 'recipes', 'tags', 'textures', 'lang entries']} />
          <For each={props.report.metas}>{(m) => <MetaCard meta={m} active={activeMetas(props.report.metas, props.session.instance.loader).includes(m)} onRaw={() => props.onRaw({ chain: props.chain, path: m.source })} />}</For>
          <For each={props.report.nested}>{(n) => <NestedJar session={props.session} report={n} chain={[...props.chain, n.file]} depth={props.depth + 1} onRaw={props.onRaw} />}</For>
        </div>
      </Show>
    </div>
  );
}

/** A metadata file as written, from the jar or from a nested jar. */
function RawFile(props: { session: ModSession; chain: string[]; path: string; onClose: () => void }) {
  const text = useLoaded(() => `${props.chain.join('!')}!${props.path}`, async () => {
    if (!props.chain.length) return props.session.pack.text(props.path);
    return new TextDecoder().decode(await props.session.readNested(props.chain, props.path));
  }, 'mod-parser:raw');
  return (
    <section class="pv-ov-section md-section md-raw">
      <h3 class="pv-heading md-card-title"><span>{[...props.chain, props.path].join(' › ')}</span><button type="button" class="md-link" onClick={() => props.onClose()}>Close</button></h3>
      <Show when={text.value() !== undefined} fallback={<p class="pv-muted">{text.error() ?? 'Loading…'}</p>}>
        <CodeBlock text={text.value()!} language={props.path.endsWith('.toml') ? 'properties' : 'json'} />
      </Show>
    </section>
  );
}
