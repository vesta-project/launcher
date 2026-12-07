// DEMO (VES-241): pack overview. Leads with the verdict drawn as a version ruler, then what the
// pack changes against vanilla, what it contains, a look at the textures it replaces, its health
// (pack.mcmeta issues, invalid JSON, and model references that resolve neither in the pack nor
// in the game files), and its largest files.
import { For, Show, createMemo, createSignal } from 'solid-js';
import { Notice } from '../../components/notice';
import { Icon } from '../../components/icon';
import { innerPath, type BrokenRef, type PackEntry, type PackSession } from './api';
import { formatForVersion } from './format-versions';
import type { Verdict } from './compatibility';
import { VersionRuler } from './ruler';
import { ThumbTile } from './textures';
import { useLoaded } from './use-loaded';
import type { SectionId } from './viewer';

const size = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`);

const headline: Record<Verdict['level'], (mc: string) => string> = {
  compatible: (mc) => `Works on ${mc}`,
  partial: (mc) => `Partly works on ${mc}`,
  incompatible: (mc) => `Not made for ${mc}`,
  unknown: () => "Can't tell which versions this is for",
};

const contents: { id: SectionId; label: string }[] = [
  { id: 'textures', label: 'Textures' }, { id: 'models', label: 'Models, blockstates and items' }, { id: 'fonts', label: 'Fonts' },
  { id: 'lang', label: 'Languages' }, { id: 'sounds', label: 'Sounds' }, { id: 'shaders', label: 'Shaders' },
  { id: 'optifine', label: 'OptiFine features' }, { id: 'other', label: 'Other files' },
];

export function PackOverview(props: { session: PackSession; verdict: Verdict; sectionCounts: Map<SectionId, PackEntry[]>; onOpen: (path: string) => void; onSection: (id: SectionId) => void }) {
  const pack = () => props.session.pack;
  const report = useLoaded(() => String(pack().session), () => props.session.check(), 'pack-overview:check');
  const stats = createMemo(() => {
    const namespaces = new Map<string, number>();
    const vanilla = { changed: 0, same: 0, new: 0 };
    let legacyFolders = 0;
    for (const e of pack().entries) {
      if (e.namespace) namespaces.set(e.namespace, (namespaces.get(e.namespace) ?? 0) + 1);
      if (e.vanilla) vanilla[e.vanilla]++;
      if (/^assets\/minecraft\/textures\/(blocks|items)\//.test(innerPath(e))) legacyFolders++;
    }
    const largest = [...pack().entries].sort((a, b) => b.size - a.size).slice(0, 6);
    return { namespaces: [...namespaces].sort((a, b) => b[1] - a[1]), vanilla, largest, legacyFolders };
  });
  const compared = () => stats().vanilla.changed + stats().vanilla.new + stats().vanilla.same;
  const share = (n: number) => `${compared() ? (n / compared()) * 100 : 0}%`;
  const rows = createMemo(() => contents.map((c) => ({ ...c, count: props.sectionCounts.get(c.id)?.length ?? 0 })).filter((c) => c.count).sort((a, b) => b.count - a.count));
  const most = () => Math.max(1, ...rows().map((r) => r.count));
  // Textures the pack replaces, best first; a pack with no vanilla to compare shows its own.
  const peek = createMemo(() => {
    const textures = (props.sectionCounts.get('textures') ?? []).filter((e) => e.path.endsWith('.png'));
    const replaced = textures.filter((e) => e.vanilla === 'changed');
    return { replaced: replaced.length > 0, total: replaced.length || textures.length, items: (replaced.length ? replaced : textures).slice(0, 40) };
  });
  const legacyWarning = () => stats().legacyFolders && pack().minecraftVersion && (formatForVersion(pack().minecraftVersion!) ?? 0) >= 4;
  return (
    <div class="pv-overview">
      <section class="pv-card pv-ov-verdict" data-level={props.verdict.level}>
        <h2 class="pv-card-title"><span class="pv-level-dot" data-level={props.verdict.level} />{headline[props.verdict.level](pack().minecraftVersion ?? 'this version')}</h2>
        <VersionRuler pack={pack()} verdict={props.verdict} />
        <ul class="pv-reasons"><For each={props.verdict.reasons}>{(reason) => <li>{reason}</li>}</For></ul>
      </section>

      <div class="pv-ov-grid">
        <section class="pv-card">
          <h2 class="pv-card-title">What it changes</h2>
          <Show when={pack().vanillaVersion} fallback={<p class="pv-muted">Nothing to compare with: the {pack().minecraftVersion ?? ''} game files aren't installed. Launch the instance once to get them.</p>}>
            <div class="pv-figures">
              <button type="button" class="pv-figure" onClick={() => props.onSection('textures')}><span class="pv-figure-value" data-tone="accent">{stats().vanilla.changed.toLocaleString()}</span><span>Replace vanilla</span></button>
              <div class="pv-figure"><span class="pv-figure-value">{stats().vanilla.new.toLocaleString()}</span><span>New files</span></div>
              <div class="pv-figure"><span class="pv-figure-value" data-tone="subtle">{stats().vanilla.same.toLocaleString()}</span><span>Same as vanilla</span></div>
            </div>
            <div class="pv-share" role="img" aria-label={`${stats().vanilla.changed} replace vanilla, ${stats().vanilla.new} new, ${stats().vanilla.same} same as vanilla`}>
              <span data-part="changed" style={{ width: share(stats().vanilla.changed) }} />
              <span data-part="new" style={{ width: share(stats().vanilla.new) }} />
              <span data-part="same" style={{ width: share(stats().vanilla.same) }} />
            </div>
            <p class="pv-muted">Compared with the {pack().vanillaVersion} game files</p>
          </Show>
          <Show when={stats().namespaces.length}>
            <dl class="pv-facts pv-ov-namespaces">
              <div><dt>Namespaces</dt><dd>{stats().namespaces.map(([ns, n]) => `${ns} ${n.toLocaleString()}`).join(' · ')}</dd></div>
            </dl>
          </Show>
        </section>

        <section class="pv-card">
          <h2 class="pv-card-title">Contents</h2>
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
            <Show when={!rows().length}><p class="pv-muted">Only pack metadata, no assets.</p></Show>
          </div>
        </section>
      </div>

      <Show when={peek().items.length}>
        <section class="pv-card pv-ov-peek">
          <h2 class="pv-card-title">{peek().replaced ? 'Textures it replaces' : 'Its textures'}<span class="pv-count">{peek().total.toLocaleString()}</span>
            <button type="button" class="pv-link" onClick={() => props.onSection('textures')}>See all</button>
          </h2>
          <div class="pv-peek">
            <For each={peek().items}>
              {(e) => (
                <button type="button" class="pv-slot pv-peek-slot" title={innerPath(e)} onClick={() => props.onOpen(e.path)}>
                  <ThumbTile session={props.session} path={e.path} box={40} delay={0} />
                </button>
              )}
            </For>
          </div>
        </section>
      </Show>

      <div class="pv-ov-grid">
        <section class="pv-card">
          <h2 class="pv-card-title">Health</h2>
          <div class="pv-health">
            <Show when={pack().mcmetaError}><Notice tone="danger" variant="inline" details={pack().mcmetaError}>pack.mcmeta is broken, so Minecraft will refuse this pack.</Notice></Show>
            <For each={pack().warnings}>{(w) => <Notice tone="warning" variant="inline">{w}</Notice>}</For>
            <Show when={legacyWarning()}>
              <Notice tone="warning" variant="inline">{stats().legacyFolders} textures sit in textures/blocks or textures/items. {pack().minecraftVersion} only looks in textures/block and textures/item, so it ignores them.</Notice>
            </Show>
            <Show when={report.value()} fallback={<p class="pv-muted">{report.error() ? `Reference check failed: ${report.error()}` : 'Checking references'}</p>}>
              {(r) => (
                <>
                  <Show when={!r().missingTextureCount && !r().brokenModelCount && !r().invalidJson.length}>
                    <p class="pv-health-ok"><Icon name="icons/controls/check" />Every model, texture and blockstate reference resolves</p>
                  </Show>
                  <RefList title="Invalid JSON" items={r().invalidJson} total={r().invalidJson.length} onOpen={props.onOpen} />
                  <RefList title="Missing textures" items={r().missingTextures} total={r().missingTextureCount} onOpen={props.onOpen} />
                  <RefList title="Broken model references" items={r().brokenModels} total={r().brokenModelCount} onOpen={props.onOpen} />
                  <p class="pv-muted">
                    Checked {r().checkedFiles.toLocaleString()} files in {r().millis} ms{r().vanillaChecked ? `, against the pack and the ${pack().vanillaVersion} game files` : ', without game files, so minecraft references were skipped'}.
                    <Show when={r().unverified}> {r().unverified} references couldn't be checked.</Show>
                  </p>
                </>
              )}
            </Show>
          </div>
        </section>

        <section class="pv-card">
          <h2 class="pv-card-title">Largest files</h2>
          <div class="pv-ranked">
            <For each={stats().largest}>
              {(e) => (
                <button type="button" class="pv-file-line" title={e.path} onClick={() => props.onOpen(e.path)}>
                  <span class="pv-file-name">{e.path.split('/').at(-1)}</span>
                  <span class="pv-file-where">{e.path.split('/').slice(0, -1).join('/')}</span>
                  <span class="pv-file-size">{size(e.size)}</span>
                </button>
              )}
            </For>
          </div>
        </section>
      </div>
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
      <details class="pv-refs" open={isOpen()} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary><span class="pv-level-dot" data-level="partial" />{props.title}<span class="pv-count">{props.total.toLocaleString()}{props.total > props.items.length ? `, first ${props.items.length} listed` : ''}</span></summary>
        <Show when={isOpen()}>
          <For each={props.items}>
            {(item) => (
              <button type="button" class="pv-ref" title={item.file} onClick={() => props.onOpen(item.file)}>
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
