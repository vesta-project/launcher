// DEMO (VES-241): pack overview. File counts by type, the vanilla comparison totals,
// namespaces, declared versions against the instance, and problems: pack.mcmeta issues,
// invalid JSON, and model references (parents, textures, blockstate and item models) that
// resolve neither in the pack nor in the client jar.
import { For, Show, createMemo, createSignal } from 'solid-js';
import { Badge } from '@vesta/ui';
import { Notice } from '../../components/notice';
import { innerPath, type BrokenRef, type PackCategory, type PackSession } from './api';
import { declaredRange, formatForVersion, versionsFor } from './format-versions';
import { packVerdict } from './compatibility';
import { useLoaded } from './use-loaded';

const categoryLabels: Record<PackCategory, string> = {
  textures: 'Textures', 'texture-meta': 'Texture metadata', models: 'Models, blockstates, items', lang: 'Languages', sounds: 'Sounds',
  fonts: 'Fonts', shaders: 'Shaders', meta: 'Pack metadata', other: 'Other',
};

const verdictTone = { compatible: 'neutral', partial: 'warning', incompatible: 'danger', unknown: 'neutral' } as const;
const verdictBadge = { compatible: 'success', partial: 'warning', incompatible: 'danger', unknown: 'neutral' } as const;
const verdictShort = { compatible: 'Compatible', partial: 'Partly compatible', incompatible: 'Not made for this version', unknown: '' } as const;

const size = (bytes: number) => (bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${(bytes / 1024).toFixed(1)} KB`);

export function PackOverview(props: { session: PackSession; onOpen: (path: string) => void; onTab: (category: PackCategory) => void }) {
  const pack = () => props.session.pack;
  const report = useLoaded(() => String(pack().session), () => props.session.check(), 'pack-overview:check');
  const stats = createMemo(() => {
    const categories = new Map<PackCategory, number>();
    const namespaces = new Map<string, number>();
    const vanilla = { changed: 0, same: 0, new: 0 };
    let bytes = 0;
    let legacyFolders = 0;
    for (const e of pack().entries) {
      categories.set(e.category, (categories.get(e.category) ?? 0) + 1);
      if (e.namespace) namespaces.set(e.namespace, (namespaces.get(e.namespace) ?? 0) + 1);
      if (e.vanilla) vanilla[e.vanilla]++;
      bytes += e.size;
      if (/^assets\/minecraft\/textures\/(blocks|items)\//.test(innerPath(e))) legacyFolders++;
    }
    const largest = [...pack().entries].sort((a, b) => b.size - a.size).slice(0, 6);
    return { categories: [...categories].sort((a, b) => b[1] - a[1]), namespaces: [...namespaces].sort((a, b) => b[1] - a[1]), vanilla, bytes, largest, legacyFolders };
  });
  const range = () => declaredRange(pack().format);
  const verdict = createMemo(() => packVerdict(pack()));
  const instanceFormat = () => (pack().minecraftVersion ? formatForVersion(pack().minecraftVersion!) : undefined);
  return (
    <div class="pv-overview pv-scroll-y">
      <section class="pv-ov-verdict" data-level={verdict().level}>
        <Notice tone={verdictTone[verdict().level]} variant="inline">
          <strong>{verdict().headline}</strong>
          <ul class="pv-ov-reasons"><For each={verdict().reasons}>{(reason) => <li>{reason}</li>}</For></ul>
        </Notice>
      </section>
      <section class="pv-ov-section">
        <h3 class="pv-heading">Summary</h3>
        <dl class="pv-ov-list">
          <dt>Files</dt><dd>{pack().entries.length.toLocaleString()} · {size(stats().bytes)} uncompressed</dd>
          <dt>Namespaces</dt>
          <dd class="pv-ov-inline"><For each={stats().namespaces}>{([ns, n]) => <Badge size="sm">{ns} {n}</Badge>}</For><Show when={!stats().namespaces.length}><span class="pv-muted">none</span></Show></dd>
          <dt>Compared with vanilla</dt>
          <dd>
            <Show when={pack().vanillaVersion} fallback={<span class="pv-muted">Unavailable: no client jar for {pack().minecraftVersion ?? 'this instance'} is installed. Launch the instance once to get it.</span>}>
              <span class="pv-ov-inline">
                <Badge size="sm" tone="accent">{stats().vanilla.changed} override vanilla</Badge>
                <Badge size="sm">{stats().vanilla.same} identical copies</Badge>
                <Badge size="sm">{stats().vanilla.new} new</Badge>
                <span class="pv-muted">against {pack().vanillaVersion}</span>
              </span>
            </Show>
          </dd>
        </dl>
      </section>

      <section class="pv-ov-section">
        <h3 class="pv-heading">Versions</h3>
        <dl class="pv-ov-list">
          <dt>Declared</dt>
          <dd>
            <Show when={range()} fallback={<span class="pv-muted">{pack().legacyTexturePack ? 'Pre-1.6 texture pack (no pack format)' : 'No format declared'}</span>}>
              {(r) => <>{r().min === r().max ? `Format ${r().min}` : `Formats ${r().min} to ${r().max}`} <span class="pv-muted">({r().label ?? 'unknown versions'})</span></>}
            </Show>
          </dd>
          <dt>This instance</dt>
          <dd>
            {pack().minecraftVersion ?? 'Unknown'}
            <Show when={instanceFormat() !== undefined}> <span class="pv-muted">uses format {instanceFormat()}</span></Show>
            <Show when={verdict().level !== 'unknown'}> <Badge size="sm" tone={verdictBadge[verdict().level]}>{verdictShort[verdict().level]}</Badge></Show>
          </dd>
          <Show when={pack().overlays.length}>
            <dt>Overlays</dt>
            <dd class="pv-ov-stack">
              <For each={pack().overlays}>
                {(o) => <span><code>{o.directory}</code> <span class="pv-muted">{o.formats ? `formats ${o.formats} (${versionsFor(o.formats.split('-')[0]) ?? '?'}${o.formats.includes('-') ? ` to ${versionsFor(o.formats.split('-')[1])?.split('–').at(-1) ?? '?'}` : ''})` : 'no formats'}</span></span>}
              </For>
            </dd>
          </Show>
        </dl>
      </section>

      <section class="pv-ov-section">
        <h3 class="pv-heading">Problems</h3>
        <div class="pv-ov-stack">
          <Show when={pack().mcmetaError}><Notice tone="danger" variant="inline" details={pack().mcmetaError}>pack.mcmeta is broken; Minecraft will refuse this pack.</Notice></Show>
          <For each={pack().warnings}>{(w) => <Notice tone="warning" variant="inline">{w}</Notice>}</For>
          <Show when={stats().legacyFolders && pack().minecraftVersion && (formatForVersion(pack().minecraftVersion!) ?? 0) >= 4}>
            <Notice tone="warning" variant="inline">{stats().legacyFolders} textures use the pre-1.13 folders (textures/blocks, textures/items). {pack().minecraftVersion} looks in textures/block and textures/item, so they are ignored there.</Notice>
          </Show>
          <Show when={report.value()} fallback={<p class="pv-muted">{report.error() ? `Reference check failed: ${report.error()}` : 'Checking model references…'}</p>}>
            {(r) => (
              <>
                <p class="pv-muted">
                  Checked {r().checkedFiles} model, blockstate and item files in {r().millis} ms
                  {r().vanillaChecked ? ` against the pack and the ${pack().vanillaVersion} jar.` : '. No client jar: minecraft references were not checked.'}
                  <Show when={r().unverified}> {r().unverified} references could not be verified.</Show>
                </p>
                <Show when={!r().missingTextureCount && !r().brokenModelCount && !r().invalidJson.length}>
                  <Notice tone="neutral" variant="inline">Every model, texture and blockstate reference resolves.</Notice>
                </Show>
                <RefList title="Invalid JSON" items={r().invalidJson} total={r().invalidJson.length} onOpen={props.onOpen} />
                <RefList title="Missing textures" items={r().missingTextures} total={r().missingTextureCount} onOpen={props.onOpen} />
                <RefList title="Broken model references" items={r().brokenModels} total={r().brokenModelCount} onOpen={props.onOpen} />
              </>
            )}
          </Show>
        </div>
      </section>

      <section class="pv-ov-section">
        <h3 class="pv-heading">Files by type</h3>
        <div class="pv-ov-stack">
          <For each={stats().categories}>
            {([category, n]) => (
              <button type="button" class="pv-ov-row" onClick={() => props.onTab(category)}>
                <span>{categoryLabels[category]}</span><span class="pv-muted">{n.toLocaleString()}</span>
              </button>
            )}
          </For>
        </div>
        <h3 class="pv-heading">Largest files</h3>
        <div class="pv-ov-stack">
          <For each={stats().largest}>
            {(e) => (
              <button type="button" class="pv-ov-row" onClick={() => props.onOpen(e.path)}>
                <code>{e.path}</code><span class="pv-muted">{size(e.size)}</span>
              </button>
            )}
          </For>
        </div>
      </section>
    </div>
  );
}

const kindLabels: Record<BrokenRef['kind'], string> = { parent: 'parent', texture: 'texture', override: 'override', blockstate: 'blockstate model', item: 'item model', json: 'error' };

/** Collapsed past 20 items; rows are only built while the list is open. */
function RefList(props: { title: string; items: BrokenRef[]; total: number; onOpen: (path: string) => void }) {
  const [open, setOpen] = createSignal<boolean>();
  const isOpen = () => open() ?? props.total <= 20;
  return (
    <Show when={props.total}>
      <details class="pv-ov-refs" open={isOpen()} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary><Badge size="sm" tone="warning">{props.total}</Badge> {props.title}{props.total > props.items.length ? ` (first ${props.items.length} listed)` : ''}</summary>
        <Show when={isOpen()}>
          <For each={props.items}>
            {(item) => (
              <button type="button" class="pv-ov-row pv-ov-ref" title={item.file} onClick={() => props.onOpen(item.file)}>
                <span>{item.file.split('/').slice(-2).join('/')}</span>
                <span class="pv-muted">{kindLabels[item.kind]}</span>
                <code title={item.reference}>{item.reference}</code>
              </button>
            )}
          </For>
        </Show>
      </details>
    </Show>
  );
}
