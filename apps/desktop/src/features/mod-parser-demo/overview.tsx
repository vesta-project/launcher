// DEMO (VES-242): per-mod overview: what it adds, and what looks broken. Missing textures and
// models, broken recipe references and unmet dependencies are checked against this jar, the
// client jar and, once the "Whole instance" tab has indexed it, every other mod.
import { For, Show, createMemo, createSignal } from 'solid-js';
import { Badge, Button } from '@vesta/ui';
import { Notice } from '../../components/notice';
import { useLoaded } from '../pack-viewer-demo/use-loaded';
import { warningLabels, type ModSession, type Warning } from './api';
import { CountBadges, ItemIcon, fileSize, severityTone } from './parts';
import { activeMetas, flatten } from './viewer';

const order = ['wrong-loader', 'version-mismatch', 'unmet-dependency', 'incompatible', 'broken-recipe', 'missing-model', 'missing-texture', 'no-model', 'invalid-file'];

export function OverviewView(props: { session: ModSession; onTab: (tab: string) => void; onItem: (id: string) => void }) {
  const report = () => props.session.report;
  // Re-run each time the tab mounts: the instance index may have been built in between.
  const [run, setRun] = createSignal(0);
  const warnings = useLoaded(() => String(run()), () => props.session.warnings(), 'mod-overview:warnings');
  const groups = createMemo(() => {
    const w = warnings.value();
    if (!w) return [];
    return order.filter((k) => w.counts[k]).map((k) => ({ kind: k, count: w.counts[k], items: w.list.filter((x) => x.kind === k) }));
  });
  const meta = () => activeMetas(report().metas, props.session.instance.loader)[0] ?? report().metas[0];
  const jars = () => flatten(report());
  const adds = ['items', 'blocks', 'recipes', 'tags', 'loot tables', 'advancements', 'worldgen', 'textures', 'models', 'sound events', 'lang entries'];
  return (
    <div class="md-scroll">
      <div class="pv-overview">
        <section class="pv-ov-section">
          <h3 class="pv-heading">What it adds</h3>
          <Show when={Object.values(report().content.counts).some(Boolean)} fallback={<p class="pv-muted">No assets or data: code only (a library, a performance mod, or content registered without data files).</p>}>
            <CountBadges counts={report().content.counts} keys={adds} />
          </Show>
          <dl class="pv-ov-list md-section">
            <dt>Namespaces</dt><dd class="pv-ov-inline"><For each={report().content.namespaces}>{(n) => <code>{n.name}</code>}</For></dd>
            <dt>Jar</dt><dd>{fileSize(report().size)} · parsed in {report().millis} ms</dd>
            <Show when={jars().length > 1}><dt>Nested jars</dt><dd>{jars().length - 1} <button type="button" class="md-link md-inline-link" onClick={() => props.onTab('metadata')}>Show</button></dd></Show>
            <dt>Requires</dt>
            <dd class="pv-ov-inline">
              <For each={meta()?.dependencies.filter((d) => d.kind === 'required') ?? []} fallback={<span class="pv-muted">Nothing</span>}>{(d) => <Badge size="sm">{d.id}{d.range && d.range !== '*' ? ` ${d.range}` : ''}</Badge>}</For>
            </dd>
          </dl>
          <Show when={report().content.things.length}>
            <h3 class="pv-heading md-section">A few of its items</h3>
            <div class="pv-ov-inline">
              <For each={report().content.things.filter((t) => t.item).slice(0, 18)}>
                {(t) => <button type="button" class="md-slot" title={t.name ?? t.id} onClick={() => props.onItem(t.id)}><ItemIcon session={props.session} id={t.id} /></button>}
              </For>
            </div>
          </Show>
        </section>

        <section class="pv-ov-section">
          <h3 class="pv-heading">Problems</h3>
          <Show when={warnings.value()} fallback={<p class="pv-muted">{warnings.error() ? `Check failed: ${warnings.error()}` : 'Checking references…'}</p>}>
            {(w) => (
              <div class="pv-ov-stack">
                <p class="pv-muted">
                  Checked in {w().millis} ms against this jar{w().vanillaChecked ? ', the client jar' : ''}{w().instanceChecked ? ' and every mod in the instance' : ''}.
                  <Show when={w().unverified}> {w().unverified} references point at other mods and were not checked.</Show>
                </p>
                <Show when={!w().instanceChecked}>
                  <Notice tone="neutral" variant="inline">
                    Dependencies and references to other mods need the whole instance.{' '}
                    <Button size="sm" variant="ghost" onClick={() => props.onTab('instance')}>Scan the instance</Button>
                  </Notice>
                </Show>
                <Show when={!groups().length}><Notice tone="neutral" variant="inline">Nothing looks broken.</Notice></Show>
                <For each={groups()}>{(g) => <WarningGroup label={warningLabels[g.kind] ?? g.kind} count={g.count} items={g.items} onItem={props.onItem} />}</For>
                <Button size="sm" variant="ghost" onClick={() => setRun(run() + 1)}>Check again</Button>
              </div>
            )}
          </Show>
        </section>
      </div>
    </div>
  );
}

function WarningGroup(props: { label: string; count: number; items: Warning[]; onItem: (id: string) => void }) {
  const [open, setOpen] = createSignal<boolean>();
  const isOpen = () => open() ?? props.count <= 12;
  const worst = () => (props.items.some((i) => i.severity === 'error') ? 'error' : props.items.some((i) => i.severity === 'warning') ? 'warning' : 'info');
  return (
    <details class="pv-ov-refs" open={isOpen()} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary><Badge size="sm" tone={severityTone(worst())}>{props.count}</Badge> {props.label}{props.count > props.items.length ? ` (first ${props.items.length} listed)` : ''}</summary>
      <Show when={isOpen()}>
        <For each={props.items}>
          {(item) => (
            <div class="md-warn-item">
              <span>{item.message}</span>
              <Show when={item.file}><code class="pv-muted">{item.file}</code></Show>
              <Show when={item.reference && item.kind === 'no-model'}><button type="button" class="md-link md-inline-link" onClick={() => props.onItem(item.reference!)}>Open item</button></Show>
            </div>
          )}
        </For>
      </Show>
    </details>
  );
}
