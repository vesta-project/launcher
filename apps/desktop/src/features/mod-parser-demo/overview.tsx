// DEMO (VES-242): the mod's overview, in the pack viewer's card layout: what it adds, its
// problems, what it needs, and a peek at its items. Problems are checked against this jar and
// the client jar; references into other mods are counted, not checked.
import { For, Show, createMemo, createSignal } from 'solid-js';
import { Icon } from '../../components/icon';
import { warningLabels, type Dependency, type ModSession, type Warning, type Warnings } from './api';
import { ItemIcon, severityLevel } from './parts';
import { activeMetas, flatten, primaryMeta } from './viewer';

const order = ['wrong-loader', 'duplicate-mod', 'version-mismatch', 'unmet-dependency', 'incompatible', 'broken-recipe', 'missing-model', 'missing-texture', 'no-model', 'invalid-file'];

export function OverviewView(props: {
  session: ModSession; warnings?: Warnings; error?: string; onRecheck: () => void;
  onSection: (id: string) => void; onItem: (id: string) => void; onOpen: (path: string) => void;
}) {
  const report = () => props.session.report;
  const counts = () => report().content.counts;
  const meta = () => primaryMeta(props.session);
  const rows = createMemo(() => {
    const all: { id: string; label: string; count: number }[] = [
      { id: 'textures', label: 'Textures', count: counts().textures ?? 0 },
      { id: 'models', label: 'Models and blockstates', count: (counts().models ?? 0) + (counts().blockstates ?? 0) },
      { id: 'tags', label: 'Tags', count: counts().tags ?? 0 },
      { id: 'loot', label: 'Loot tables', count: counts()['loot tables'] ?? 0 },
      { id: 'advancements', label: 'Advancements', count: counts().advancements ?? 0 },
      { id: 'worldgen', label: 'Worldgen', count: counts().worldgen ?? 0 },
      { id: 'lang', label: 'Lang entries', count: counts()['lang entries'] ?? 0 },
      { id: 'sounds', label: 'Sound events', count: counts()['sound events'] ?? 0 },
    ];
    return all.filter((r) => r.count).sort((a, b) => b.count - a.count);
  });
  const most = () => Math.max(1, ...rows().map((r) => r.count));
  const items = () => report().content.things.filter((t) => t.item);
  const groups = createMemo(() => {
    const w = props.warnings;
    if (!w) return [];
    return order.filter((k) => w.counts[k]).map((k) => ({ kind: k, count: w.counts[k], items: w.list.filter((x) => x.kind === k) }));
  });
  const deps = (kinds: Dependency['kind'][]) => meta()?.dependencies.filter((d) => kinds.includes(d.kind)) ?? [];
  return (
    <div class="pv-overview">
      <div class="pv-ov-grid">
        <section class="pv-card">
          <h2 class="pv-card-title">What it adds</h2>
          <Show when={Object.values(counts()).some(Boolean)} fallback={<p class="pv-muted">No assets or data files: code only (a library, a performance mod, or content registered without data files).</p>}>
            <div class="pv-figures">
              <button type="button" class="pv-figure" onClick={() => props.onSection('items')}><span class="pv-figure-value" data-tone="accent">{(counts().items ?? 0).toLocaleString()}</span><span>Items</span></button>
              <button type="button" class="pv-figure" onClick={() => props.onSection('items')}><span class="pv-figure-value">{(counts().blocks ?? 0).toLocaleString()}</span><span>Blocks</span></button>
              <button type="button" class="pv-figure" onClick={() => props.onSection('recipes')}><span class="pv-figure-value">{(counts().recipes ?? 0).toLocaleString()}</span><span>Recipes</span></button>
            </div>
            <div class="pv-ranked">
              <For each={rows()}>
                {(row) => (
                  <button type="button" class="pv-ranked-row" onClick={() => props.onSection(row.id)}>
                    <span class="pv-ranked-label">{row.label}</span>
                    <span class="pv-ranked-count">{row.count.toLocaleString()}</span>
                    <span class="pv-ranked-bar"><span style={{ width: `${(row.count / most()) * 100}%` }} /></span>
                  </button>
                )}
              </For>
            </div>
          </Show>
        </section>

        <section class="pv-card">
          <h2 class="pv-card-title">Problems<Show when={props.warnings}><button type="button" class="pv-link" onClick={() => props.onRecheck()}>Check again</button></Show></h2>
          <div class="pv-health">
            <Show when={props.warnings} fallback={<p class="pv-muted">{props.error ? `Check failed: ${props.error}` : 'Checking references'}</p>}>
              {(w) => (
                <>
                  <Show when={!groups().length}><p class="pv-health-ok"><Icon name="icons/controls/check" />Every reference this jar can check resolves</p></Show>
                  <For each={groups()}>{(g) => <WarningGroup label={warningLabels[g.kind] ?? g.kind} count={g.count} items={g.items} onItem={props.onItem} onOpen={props.onOpen} />}</For>
                  <p class="pv-muted">
                    Checked in {w().millis} ms against this jar{w().vanillaChecked ? ' and the game files' : ', without game files'}.
                    <Show when={w().unverified}> {w().unverified.toLocaleString()} {w().unverified === 1 ? 'reference points' : 'references point'} at other mods and {w().unverified === 1 ? "wasn't" : "weren't"} checked.</Show>
                    <Show when={w().unused}> {w().unused.toLocaleString()} {w().unused === 1 ? 'reference sits' : 'references sit'} in leftover files the game never loads, so {w().unused === 1 ? "it isn't" : "they aren't"} listed.</Show>
                  </p>
                </>
              )}
            </Show>
          </div>
        </section>
      </div>

      <Show when={items().length}>
        <section class="pv-card">
          <h2 class="pv-card-title">Its items<span class="pv-count">{items().length.toLocaleString()}</span><button type="button" class="pv-link" onClick={() => props.onSection('items')}>See all</button></h2>
          <div class="pv-peek">
            <For each={items().slice(0, 32)}>
              {(t) => <button type="button" class="pv-slot pv-peek-slot md-peek-slot" title={t.name ?? t.id} onClick={() => props.onItem(t.id)}><ItemIcon session={props.session} id={t.id} /></button>}
            </For>
          </div>
        </section>
      </Show>

      <div class="pv-ov-grid">
        <section class="pv-card">
          <h2 class="pv-card-title">What it needs<button type="button" class="pv-link" onClick={() => props.onSection('metadata')}>Metadata</button></h2>
          <dl class="pv-facts">
            <div><dt>Minecraft</dt><dd><code>{meta()?.minecraft ?? 'any'}</code> <span class="pv-muted">instance is {props.session.instance.minecraftVersion}</span></dd></div>
            <div><dt>Loader</dt><dd>{meta()?.loader ?? 'none'} <code>{meta()?.loaderVersion ?? ''}</code></dd></div>
            <div><dt>Requires</dt><dd><DepList deps={deps(['required'])} /></dd></div>
            <Show when={deps(['optional', 'recommends', 'suggests']).length}><div><dt>Works with</dt><dd><DepList deps={deps(['optional', 'recommends', 'suggests'])} /></dd></div></Show>
            <Show when={deps(['incompatible', 'discouraged']).length}><div data-tone="danger"><dt>Breaks with</dt><dd><DepList deps={deps(['incompatible', 'discouraged'])} /></dd></div></Show>
          </dl>
        </section>
        <section class="pv-card">
          <h2 class="pv-card-title">The jar</h2>
          <dl class="pv-facts">
            <div><dt>File</dt><dd>{report().file}</dd></div>
            <div><dt>Metadata</dt><dd>{report().metas.map((m) => m.source).join(', ') || 'none'}{report().metas.length && !activeMetas(report().metas, props.session.instance.loader).length ? ' (none for this loader)' : ''}</dd></div>
            <div><dt>Namespaces</dt><dd>{report().content.namespaces.map((n) => n.name).join(', ') || 'none'}</dd></div>
            <div><dt>Nested jars</dt><dd>{flatten(report()).length - 1}</dd></div>
            <div><dt>Parsed in</dt><dd>{report().millis} ms</dd></div>
          </dl>
        </section>
      </div>
    </div>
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

/** Collapsed past 12 items; rows are only built while the group is open. */
function WarningGroup(props: { label: string; count: number; items: Warning[]; onItem: (id: string) => void; onOpen: (path: string) => void }) {
  const [open, setOpen] = createSignal<boolean | undefined>(undefined, { name: 'mod-overview:group-open' });
  const isOpen = () => open() ?? props.count <= 12;
  const worst = () => (props.items.some((i) => i.severity === 'error') ? 'error' : props.items.some((i) => i.severity === 'warning') ? 'warning' : 'info');
  return (
    <details class="pv-refs" open={isOpen()} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary><span class="pv-level-dot" data-level={severityLevel(worst())} />{props.label}<span class="pv-count">{props.count.toLocaleString()}{props.count > props.items.length ? `, first ${props.items.length} listed` : ''}</span></summary>
      <Show when={isOpen()}>
        <For each={props.items}>
          {(item) => {
            const itemId = item.kind === 'no-model' ? item.reference ?? undefined : undefined;
            const file = item.file?.includes('/') ? item.file : undefined;
            return (
              <button type="button" class="md-warn" title={item.file ?? item.message} disabled={!itemId && !file}
                onClick={() => { if (itemId) props.onItem(itemId); else if (file) props.onOpen(file); }}>
                <span>{item.message}</span>
                <Show when={item.file}><code>{item.file}</code></Show>
              </button>
            );
          }}
        </For>
      </Show>
    </details>
  );
}
