// DEMO (VES-242): every metadata file in the jar as a card, then its nested (jar-in-jar) mods as
// a list; picking one (or "View file") opens the raw file in the detail panel.
import { For, Show, createMemo, createSignal } from 'solid-js';
import { CodeBlock } from '../pack-viewer-demo/code-view';
import { useLoaded } from '../pack-viewer-demo/use-loaded';
import { DetailPanel } from '../pack-viewer-demo/viewer';
import type { Dependency, JarReport, ModMeta, ModSession } from './api';
import { fileSize } from './parts';
import { activeMetas, flatten } from './viewer';

interface Raw { chain: string[]; path: string }

export function MetadataView(props: { session: ModSession }) {
  const report = () => props.session.report;
  const loader = () => props.session.instance.loader;
  const [raw, setRaw] = createSignal<Raw | undefined>(undefined, { name: 'mod-metadata:raw' });
  const [nested, setNested] = createSignal<string | undefined>(undefined, { name: 'mod-metadata:nested' });
  const jars = createMemo(() => flatten(report()).slice(1));
  const picked = () => jars().find((j) => j.chain.join('!') === nested());
  return (
    <div class="pv-browse" data-kind="list" data-open={raw() || picked() ? '' : undefined}>
      <div class="pv-browse-main">
        <div class="pv-overview">
          <For each={report().metas} fallback={<section class="pv-card"><p class="pv-muted">No fabric.mod.json, quilt.mod.json, mods.toml, neoforge.mods.toml or mcmod.info in this jar.</p></section>}>
            {(meta) => <MetaCard meta={meta} active={activeMetas(report().metas, loader()).includes(meta)} onRaw={() => { setNested(undefined); setRaw({ chain: [], path: meta.source }); }} />}
          </For>
          <section class="pv-card">
            <h2 class="pv-card-title">Nested jars<span class="pv-count">{jars().length}</span></h2>
            <Show when={jars().length} fallback={<p class="pv-muted">This jar carries no other jars.</p>}>
              <div class="pv-ranked">
                <For each={jars()}>
                  {(j) => {
                    const meta = () => activeMetas(j.report.metas, loader())[0] ?? j.report.metas[0];
                    return (
                      <button type="button" class="pv-file-line" title={j.chain.join(' › ')} data-selected={nested() === j.chain.join('!') ? '' : undefined}
                        style={{ 'padding-inline-start': `${(j.chain.length - 1) * 16 + 8}px` }}
                        onClick={() => { setRaw(undefined); setNested(j.chain.join('!')); }}>
                        <span class="pv-file-name">{meta()?.id ?? j.report.file.split('/').at(-1)}</span>
                        <span class="pv-file-where">{meta()?.version ?? ''} {j.report.file.split('/').at(-1)}</span>
                        <span class="pv-file-size">{fileSize(j.report.size)}</span>
                      </button>
                    );
                  }}
                </For>
              </div>
            </Show>
          </section>
        </div>
      </div>
      <Show when={raw()} keyed>
        {(r) => (
          <DetailPanel title={r.path} subtitle={r.chain.length ? r.chain.join(' › ') : report().file} onClose={() => setRaw(undefined)}>
            <RawFile session={props.session} chain={r.chain} path={r.path} />
          </DetailPanel>
        )}
      </Show>
      <Show when={!raw() && picked()}>
        {(j) => <NestedDetail session={props.session} report={j().report} chain={j().chain} onRaw={setRaw} onClose={() => setNested(undefined)} />}
      </Show>
    </div>
  );
}

function NestedDetail(props: { session: ModSession; report: JarReport; chain: string[]; onRaw: (r: Raw) => void; onClose: () => void }) {
  const counts = () => props.report.content.counts;
  const keys = ['items', 'blocks', 'recipes', 'tags', 'textures', 'lang entries'];
  return (
    <DetailPanel title={props.report.file.split('/').at(-1)!} subtitle={props.chain.slice(0, -1).join(' › ') || props.session.report.file} onClose={props.onClose}
      facts={<><span>{fileSize(props.report.size)}</span><Show when={props.report.nested.length}><span>{props.report.nested.length} nested</span></Show></>}>
      <Show when={props.report.error}><p class="pv-error">{props.report.error}</p></Show>
      <Show when={keys.some((k) => counts()[k])}>
        <dl class="pv-facts md-first"><For each={keys.filter((k) => counts()[k])}>{(k) => <div><dt>{k[0].toUpperCase() + k.slice(1)}</dt><dd>{counts()[k].toLocaleString()}</dd></div>}</For></dl>
      </Show>
      <For each={props.report.metas} fallback={<p class="pv-muted">No mod metadata (a plain library).</p>}>
        {(m) => <MetaCard meta={m} active={activeMetas(props.report.metas, props.session.instance.loader).includes(m)} onRaw={() => props.onRaw({ chain: props.chain, path: m.source })} />}
      </For>
    </DetailPanel>
  );
}

function MetaCard(props: { meta: ModMeta; active: boolean; onRaw: () => void }) {
  const m = () => props.meta;
  const deps = (kinds: Dependency['kind'][]) => m().dependencies.filter((d) => kinds.includes(d.kind));
  return (
    <section class="pv-card">
      <h2 class="pv-card-title">
        <span class="pv-level-dot" data-level={props.active ? 'compatible' : 'unknown'} />
        {m().source}
        <span class="pv-count">{props.active ? 'read by this instance' : `${m().loader} only`}</span>
        <button type="button" class="pv-link" onClick={() => props.onRaw()}>View file</button>
      </h2>
      <For each={m().warnings}>{(w) => <p class="pv-error">{w}</p>}</For>
      <dl class="pv-facts">
        <div><dt>Id</dt><dd><code>{m().id || 'none'}</code></dd></div>
        <div><dt>Name</dt><dd>{m().name ?? 'none'}</dd></div>
        <div><dt>Version</dt><dd>{m().version ?? 'none'}</dd></div>
        <Show when={m().authors.length}><div><dt>Authors</dt><dd>{m().authors.join(', ')}</dd></div></Show>
        <Show when={m().license}><div><dt>License</dt><dd>{m().license}</dd></div></Show>
        <Show when={m().environment}><div><dt>Side</dt><dd>{m().environment === '*' ? 'Client and server' : m().environment}</dd></div></Show>
        <div><dt>Minecraft</dt><dd><code>{m().minecraft ?? 'any'}</code></dd></div>
        <div><dt>Loader</dt><dd>{m().loader} <code>{m().loaderVersion ?? 'any version'}</code></dd></div>
        <Show when={m().homepage}><div><dt>Homepage</dt><dd>{m().homepage}</dd></div></Show>
        <Show when={m().provides.length}><div><dt>Provides</dt><dd class="md-deps"><For each={m().provides}>{(p) => <code>{p}</code>}</For></dd></div></Show>
        <div><dt>Requires</dt><dd><DepList deps={deps(['required'])} /></dd></div>
        <Show when={deps(['optional', 'recommends', 'suggests']).length}><div><dt>Works with</dt><dd><DepList deps={deps(['optional', 'recommends', 'suggests'])} /></dd></div></Show>
        <Show when={deps(['incompatible', 'discouraged']).length}><div data-tone="danger"><dt>Breaks with</dt><dd><DepList deps={deps(['incompatible', 'discouraged'])} /></dd></div></Show>
        <div>
          <dt>Entrypoints</dt>
          <dd>
            <Show when={m().entrypoints.length} fallback={<span class="pv-muted">{m().loader.includes('forge') ? '@Mod classes (found by scanning, not declared)' : 'None'}</span>}>
              <For each={m().entrypoints}>{([key, classes]) => <div class="md-entry"><span class="pv-muted">{key}</span><For each={classes}>{(c) => <code>{c}</code>}</For></div>}</For>
            </Show>
          </dd>
        </div>
        <div><dt>Mixins</dt><dd><Show when={m().mixins.length} fallback={<span class="pv-muted">None</span>}><span class="md-deps"><For each={m().mixins}>{(x) => <code>{x}</code>}</For></span></Show></dd></div>
        <Show when={m().accessWidener}><div><dt>Access widener</dt><dd><code>{m().accessWidener}</code></dd></div></Show>
      </dl>
    </section>
  );
}

function DepList(props: { deps: Dependency[] }) {
  return (
    <Show when={props.deps.length} fallback={<span class="pv-muted">Nothing</span>}>
      <span class="md-deps">
        <For each={props.deps}>{(d) => <code title={`${d.kind}${d.side ? `, ${d.side}` : ''}`}>{d.id}{d.range && d.range !== '*' ? ` ${d.range}` : ''}</code>}</For>
      </span>
    </Show>
  );
}

/** A metadata file as written, from the jar or from a nested jar. */
function RawFile(props: { session: ModSession; chain: string[]; path: string }) {
  const text = useLoaded(() => `${props.chain.join('!')}!${props.path}`, async () => {
    if (!props.chain.length) return props.session.pack.text(props.path);
    return new TextDecoder().decode(await props.session.readNested(props.chain, props.path));
  }, 'mod-metadata:raw-text');
  return (
    <Show when={text.value() !== undefined} fallback={<p class="pv-muted">{text.error() ?? 'Loading'}</p>}>
      <CodeBlock text={text.value()!} language={props.path.endsWith('.toml') ? 'properties' : 'json'} />
    </Show>
  );
}
