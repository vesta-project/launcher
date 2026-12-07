// DEMO (VES-241): OptiFine-format tab and file views. Lists CTM and CIT .properties files with
// what they match, and previews CTM tile sets as a grid in the method's usual layout. Also the
// Entity Texture Features side: random / conditional entity textures with their rules, emissive
// textures with an overlay toggle, and Entity Model Features (.jem/.jpm) models in 3D.
import { For, Show, createEffect, createMemo, createSignal, onSettled } from 'solid-js';
import { Badge, Switch } from '@vesta/ui';
import { buildJem, jpmRefs, partRows, type Jem, type JemPart } from './model-preview/jem';
import { createModelPreview } from './model-preview/renderer';
import { innerPath, type PackEntry, type PackSession } from './api';
import { TextView } from './code-view';
import { Texture } from './textures';
import { useLoaded } from './use-loaded';
import {
  describeCit, describeCtm, emissivePairs, emissiveSuffix, fileLabel, optifineKind, parseProperties, pickPath, randomEntities, randomRules, texturePathsFor,
  type CitInfo, type CtmInfo, type OptifineKind, type RandomEntity, type TileRef,
} from './optifine';

/** Listed per section; the counts stay exact. */
const LIST_CAP = 400;

const loadProps = async (session: PackSession, path: string) => parseProperties(await session.text(path));

function useParsed<T>(session: () => PackSession, entries: () => PackEntry[], kind: OptifineKind, describe: (path: string, props: Map<string, string>) => T, name: string) {
  const files = createMemo(() => entries().filter((e) => e.path.endsWith('.properties') && optifineKind(innerPath(e)) === kind));
  const parsed = useLoaded(
    () => files().slice(0, LIST_CAP).map((e) => e.path).join('|') || undefined,
    () => Promise.all(files().slice(0, LIST_CAP).map(async (e) => {
      try { return { entry: e, info: describe(innerPath(e), await loadProps(session(), e.path)) }; } catch (error) { return { entry: e, error: String(error) }; }
    })),
    name,
  );
  return { files, parsed };
}

export function OptifineOverview(props: { session: PackSession; entries: PackEntry[]; onOpen: (path: string) => void }) {
  const ctm = useParsed(() => props.session, () => props.entries, 'ctm', describeCtm, 'pack-optifine:ctm');
  const cit = useParsed(() => props.session, () => props.entries, 'cit', describeCit, 'pack-optifine:cit');
  return (
    <div class="pv-scroll-y pv-pad pv-of">
      <section class="pv-ov-section">
        <h3 class="pv-heading">Connected textures (CTM) <span class="pv-muted">{ctm.files().length}</span></h3>
        <p class="pv-muted">optifine/ctm, read by OptiFine and Continuity. Connections aren't drawn in 3D here; open a file to see its tiles.</p>
        <Show when={ctm.files().length} fallback={<p class="pv-muted">None in this pack.</p>}>
          <div class="pv-of-rows">
            <For each={ctm.parsed.value() ?? []}>
              {(row) => (
                <button type="button" class="pv-of-row" onClick={() => props.onOpen(row.entry.path)} title={row.entry.path}>
                  <code>{fileLabel(innerPath(row.entry))}</code>
                  <Show when={row.info} fallback={<span class="pv-error">{row.error}</span>}>
                    {(info) => <>
                      <span><Badge size="sm">{info().method}</Badge> {info().matches.join('; ')}</span>
                      <span class="pv-muted">{info().tiles.length} tile{info().tiles.length === 1 ? '' : 's'}</span>
                      <ProblemBadge problems={withMissing(info().problems, info().tiles, props.session.has)} />
                    </>}
                  </Show>
                </button>
              )}
            </For>
          </div>
          <Show when={ctm.files().length > LIST_CAP}><p class="pv-muted">First {LIST_CAP} listed.</p></Show>
        </Show>
      </section>
      <section class="pv-ov-section">
        <h3 class="pv-heading">Custom item textures (CIT) <span class="pv-muted">{cit.files().length}</span></h3>
        <p class="pv-muted">optifine/cit (OptiFine and CIT Resewn) and citresewn/cit (CIT Resewn only).</p>
        <Show when={cit.files().length} fallback={<p class="pv-muted">None in this pack.</p>}>
          <div class="pv-of-rows">
            <For each={cit.parsed.value() ?? []}>
              {(row) => (
                <button type="button" class="pv-of-row" onClick={() => props.onOpen(row.entry.path)} title={row.entry.path}>
                  <code>{fileLabel(innerPath(row.entry))}</code>
                  <Show when={row.info} fallback={<span class="pv-error">{row.error}</span>}>
                    {(info) => <>
                      <span><Badge size="sm">{info().type}</Badge> {info().items.join(', ') || 'any item'}</span>
                      <span class="pv-muted">{citSummary(info())}</span>
                      <ProblemBadge problems={withMissing(info().problems, citTiles(info()), props.session.has)} />
                    </>}
                  </Show>
                </button>
              )}
            </For>
          </div>
          <Show when={cit.files().length > LIST_CAP}><p class="pv-muted">First {LIST_CAP} listed.</p></Show>
        </Show>
      </section>
      <EtfSections session={props.session} entries={props.entries} onOpen={props.onOpen} />
    </div>
  );
}

/** Tiles that point into the pack's own OptiFine folders but aren't in the pack. */
const missingTiles = (tiles: TileRef[], has: (path: string) => boolean) =>
  tiles.filter((t) => !t.special && !t.candidates.some(has) && /\/(optifine|mcpatcher|citresewn)\//.test(t.candidates[0] ?? '')).length;
const withMissing = (problems: string[], tiles: TileRef[], has: (path: string) => boolean) => {
  const missing = missingTiles(tiles, has);
  return missing ? [...problems, `${missing} of ${tiles.length} texture${tiles.length === 1 ? '' : 's'} not in the pack.`] : problems;
};
const citTiles = (info: CitInfo): TileRef[] => info.textures.map((t) => ({ label: t.key, candidates: t.candidates }));

const citSummary = (info: CitInfo) => [
  info.conditions.length ? `when ${info.conditions.map((c) => c.key).join(', ')}` : 'always',
  info.path.includes('/citresewn/') ? 'CIT Resewn only' : '',
].filter(Boolean).join(' · ');

/** Detail view for an OptiFine .properties file this demo understands; undefined otherwise. */
export const optifineDetailKind = (entry: PackEntry) => {
  const kind = optifineKind(innerPath(entry));
  if (kind === 'cem') return kind;
  return entry.path.endsWith('.properties') && (kind === 'ctm' || kind === 'cit' || kind === 'random') ? kind : undefined;
};

export function OptifineDetail(props: { session: PackSession; entry: PackEntry }) {
  return (
    <Show when={optifineDetailKind(props.entry) === 'cem'} fallback={<PropertiesDetail session={props.session} entry={props.entry} />}>
      <EmfView session={props.session} entry={props.entry} />
    </Show>
  );
}

function PropertiesDetail(props: { session: PackSession; entry: PackEntry }) {
  const kind = () => optifineDetailKind(props.entry);
  const props$ = useLoaded(() => props.entry.path, (p) => loadProps(props.session, p), 'pack-optifine:props');
  const ctm = () => { const p = props$.value(); return p && kind() === 'ctm' ? describeCtm(innerPath(props.entry), p) : undefined; };
  const cit = () => { const p = props$.value(); return p && kind() === 'cit' ? describeCit(innerPath(props.entry), p) : undefined; };
  return (
    <div class="pv-detail">
      <div class="pv-scroll-y pv-pad pv-of pv-of-detail">
        <Show when={props$.error()}><p class="pv-error">{props$.error()}</p></Show>
        <Show when={ctm()}>{(info) => <CtmBody session={props.session} info={info()} />}</Show>
        <Show when={cit()}>{(info) => <CitBody session={props.session} info={info()} />}</Show>
        <Show when={kind() === 'random'}><RandomForFile session={props.session} entry={props.entry} /></Show>
      </div>
      <TextView session={props.session} path={props.entry.path} size={props.entry.size} class="pv-of-source" />
    </div>
  );
}

function ProblemBadge(props: { problems: string[] }) {
  return <Show when={props.problems.length}><Badge size="sm" tone="warning" title={props.problems.join(' ')}>{props.problems.length} problem{props.problems.length === 1 ? '' : 's'}</Badge></Show>;
}

function Problems(props: { problems: string[] }) {
  return <Show when={props.problems.length}><ul class="pv-ov-reasons">{<For each={props.problems}>{(p) => <li><Badge size="sm" tone="warning">problem</Badge> {p}</li>}</For>}</ul></Show>;
}

function Rules(props: { rules: { key: string; value: string }[]; empty: string }) {
  return (
    <Show when={props.rules.length} fallback={<dd class="pv-muted">{props.empty}</dd>}>
      <dd><ul class="pv-of-rules"><For each={props.rules}>{(r) => <li><code>{r.key}</code> = {r.value}</li>}</For></ul></dd>
    </Show>
  );
}

function CtmBody(props: { session: PackSession; info: CtmInfo }) {
  return (
    <>
      <dl class="pv-ov-list">
        <dt>Method</dt><dd><Badge size="sm">{props.info.method}</Badge> {props.info.about}</dd>
        <dt>Matches</dt><dd>{props.info.matches.join('; ')}</dd>
        <dt>Tiles</dt><dd>{props.info.tiles.length}{props.info.expected !== undefined ? ` of ${props.info.expected} expected` : ''}</dd>
        <dt>Other keys</dt><Rules rules={props.info.conditions} empty="none (all faces, everywhere)" />
      </dl>
      <Problems problems={withMissing(props.info.problems, props.info.tiles, props.session.has)} />
      <h3 class="pv-heading">Tile set</h3>
      <TileGrid session={props.session} tiles={props.info.tiles} columns={props.info.columns} />
    </>
  );
}

/** CTM tiles in index order, laid out like the method's usual template (12 wide for ctm). */
export function TileGrid(props: { session: PackSession; tiles: TileRef[]; columns: number; box?: number }) {
  return (
    <div class="pv-of-tiles" style={{ 'grid-template-columns': `repeat(${Math.max(1, Math.min(props.columns, 12))}, max-content)` }}>
      <For each={props.tiles}>
        {(tile) => {
          const path = () => pickPath(tile.candidates, props.session.has);
          return (
            <figure class="pv-of-tile" title={tile.special ?? path()}>
              <Show when={!tile.special} fallback={<span class="pv-of-special">{tile.special === '<skip>' ? 'skip' : 'default'}</span>}>
                <Show when={props.session.has(path()) || props.session.pack.vanillaVersion} fallback={<span class="pv-of-special" data-missing="">missing</span>}>
                  <Texture session={props.session} path={path()} scale={1} maxBox={props.box ?? 48} source={props.session.has(path()) ? 'pack' : 'vanilla'} />
                </Show>
              </Show>
              <figcaption>{tile.label}</figcaption>
            </figure>
          );
        }}
      </For>
    </div>
  );
}

function CitBody(props: { session: PackSession; info: CitInfo }) {
  return (
    <>
      <dl class="pv-ov-list">
        <dt>Type</dt><dd><Badge size="sm">{props.info.type}</Badge> read by {props.info.reader}</dd>
        <dt>Items</dt><dd>{props.info.items.join(', ') || (props.info.type === 'enchantment' ? 'any enchanted item' : 'none')}</dd>
        <dt>Applies when</dt><Rules rules={props.info.conditions} empty="always (no conditions)" />
        <Show when={props.info.models.length}><dt>Models</dt><Rules rules={props.info.models} empty="" /></Show>
      </dl>
      <Problems problems={withMissing(props.info.problems, citTiles(props.info), props.session.has)} />
      <h3 class="pv-heading">Textures</h3>
      <TileGrid session={props.session} columns={4} box={96} tiles={citTiles(props.info)} />
    </>
  );
}

// --- Entity Texture Features: random / conditional textures and emissive overlays

/** Where a pack path really lives: the overlay copy when the entry came from one. */
const inOverlay = (session: PackSession, entry: PackEntry, inner: string) =>
  entry.overlay && session.has(`${entry.overlay}/${inner}`) ? `${entry.overlay}/${inner}` : inner;

function useEmissiveSuffix(session: () => PackSession) {
  const file = () => session().pack.entries.find((e) => optifineKind(innerPath(e)) === 'emissive');
  const props$ = useLoaded(() => file()?.path ?? '-', (p) => (p === '-' ? Promise.resolve(undefined) : loadProps(session(), p)), 'pack-optifine:emissive');
  return { file, suffix: () => emissiveSuffix(props$.value()) };
}

async function summarizeJem(session: PackSession, entry: PackEntry) {
  try {
    const jem = await session.json<Jem>(entry.path);
    const rows = partRows(jem, new Map());
    return { entry, parts: rows.filter((r) => r.depth === 0).length, boxes: rows.reduce((n, r) => n + r.boxes, 0), animated: rows.filter((r) => r.animations).length, jpms: jpmRefs(jem).length };
  } catch (error) { return { entry, error: String(error) }; }
}

/** The .jpm files a model references, relative to its folder (OptiFine paths when qualified). */
async function loadJpms(session: PackSession, entry: PackEntry, jem: Jem) {
  const inner = innerPath(entry);
  const dir = inner.slice(0, inner.lastIndexOf('/'));
  const jpms = new Map<string, JemPart>();
  for (const ref of jpmRefs(jem)) {
    const candidates = ref.includes(':') || ref.includes('/') ? texturePathsFor(ref.replace(/.jpm$/, ''), inner).map((p) => p.replace(/.png$/, '.jpm')) : [`${dir}/${ref}`];
    const real = candidates.map((c) => inOverlay(session, entry, c)).find((c) => session.has(c));
    if (real) jpms.set(ref, await session.json<JemPart>(real));
  }
  return jpms;
}

function EtfSections(props: { session: PackSession; entries: PackEntry[]; onOpen: (path: string) => void }) {
  const emissive = useEmissiveSuffix(() => props.session);
  const allPaths = createMemo(() => props.session.pack.entries.map(innerPath));
  const entities = createMemo(() => randomEntities(props.entries.map(innerPath), props.session.has, emissive.suffix()));
  const pairs = createMemo(() => emissivePairs(allPaths(), emissive.suffix()));
  const [glow, setGlow] = createSignal(true, { name: 'pack-optifine:glow' });
  const models = createMemo(() => props.entries.filter((e) => optifineKind(innerPath(e)) === 'cem'));
  const jems = useLoaded(
    () => models().filter((e) => e.path.endsWith('.jem')).slice(0, LIST_CAP).map((e) => e.path).join('|') || undefined,
    () => Promise.all(models().filter((e) => e.path.endsWith('.jem')).slice(0, LIST_CAP).map((e) => summarizeJem(props.session, e))),
    'pack-optifine:jems',
  );
  return (
    <>
      <section class="pv-ov-section">
        <h3 class="pv-heading">Random and conditional entity textures <span class="pv-muted">{entities().length}</span></h3>
        <p class="pv-muted">optifine/random (and the older optifine/mob), read by OptiFine and Entity Texture Features. Rules are checked in order and the first match picks the texture; with no rules, every variant is equally likely.</p>
        <Show when={entities().length} fallback={<p class="pv-muted">None in this pack.</p>}>
          <For each={entities().slice(0, 60)} keyed={(e) => `${e.namespace}:${e.key}`}>{(e) => <RandomEntityCard session={props.session} entity={e()} glow={glow()} onOpen={props.onOpen} />}</For>
          <Show when={entities().length > 60}><p class="pv-muted">First 60 listed.</p></Show>
        </Show>
      </section>
      <section class="pv-ov-section">
        <h3 class="pv-heading">Emissive textures <span class="pv-muted">{pairs().length}</span></h3>
        <p class="pv-muted">
          Parts drawn at full brightness, from textures ending in <code>{emissive.suffix()}</code>
          {emissive.file() ? ` (set in ${fileLabel(innerPath(emissive.file()!))})` : '. No optifine/emissive.properties: OptiFine shows none of these, Entity Texture Features uses _e by default'}.
        </p>
        <Show when={pairs().length} fallback={<p class="pv-muted">None in this pack.</p>}>
          <Switch size="sm" checked={glow()} onChange={setGlow} label="Emissive overlay, base darkened as at night" />
          <div class="pv-of-tiles" style={{ 'grid-template-columns': 'repeat(auto-fill, minmax(96px, max-content))' }}>
            <For each={pairs().slice(0, 120)} keyed={(p) => p.emissive}>
              {(pair) => (
                <figure class="pv-of-tile" title={`${pair().base} + ${pair().emissive}`}>
                  <EmissiveTile session={props.session} base={pair().base} emissive={pair().emissive} glow={glow()} box={80} />
                  <figcaption>{pair().base.split('/').at(-1)}</figcaption>
                </figure>
              )}
            </For>
          </div>
        </Show>
      </section>
      <section class="pv-ov-section">
        <h3 class="pv-heading">Entity models (.jem / .jpm) <span class="pv-muted">{models().length}</span></h3>
        <p class="pv-muted">optifine/cem, read by OptiFine and Entity Model Features. Open one to see its parts and a 3D rest pose.</p>
        <Show when={models().length} fallback={<p class="pv-muted">None in this pack.</p>}>
          <div class="pv-of-rows">
            <For each={jems.value() ?? []}>
              {(row) => (
                <button type="button" class="pv-of-row" onClick={() => props.onOpen(row.entry.path)} title={row.entry.path}>
                  <code>{row.entry.overlay ? `${row.entry.overlay}/` : ''}{fileLabel(innerPath(row.entry))}</code>
                  <Show when={!('error' in row)} fallback={<span class="pv-error">{'error' in row ? row.error : ''}</span>}>
                    <span>{'parts' in row ? `${row.parts} parts, ${row.boxes} boxes${row.jpms ? `, ${row.jpms} .jpm` : ''}` : ''}</span>
                    <span class="pv-muted">{'animated' in row && row.animated ? `${row.animated} animated` : 'static'}</span>
                  </Show>
                </button>
              )}
            </For>
          </div>
          <p class="pv-muted">{models().filter((e) => e.path.endsWith('.jpm')).length} .jpm part files are opened through the models that use them.</p>
        </Show>
      </section>
    </>
  );
}

/** Base texture, darkened, with the emissive layer on top at full brightness (or the base alone). */
function EmissiveTile(props: { session: PackSession; base: string; emissive: string; glow: boolean; box: number }) {
  let canvas!: HTMLCanvasElement;
  const images = useLoaded(() => `${props.base}|${props.emissive}`, () => Promise.all([props.session.assetImage(props.base), props.session.assetImage(props.emissive)]), 'pack-optifine:emissive-images');
  createEffect(
    () => ({ pair: images.value(), glow: props.glow, box: props.box }),
    ({ pair, glow, box }) => {
      if (!pair) return;
      const [base, glowImage] = pair;
      const ref = base ?? glowImage;
      if (!ref) return;
      const scale = Math.max(1, Math.floor(box / Math.max(ref.width, ref.height)));
      canvas.width = ref.width * scale; canvas.height = ref.height * scale;
      const ctx = canvas.getContext('2d')!;
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (base) ctx.drawImage(base, 0, 0, canvas.width, canvas.height);
      if (!glow || !glowImage) return;
      ctx.globalCompositeOperation = 'source-atop';
      ctx.fillStyle = 'rgba(0, 0, 10, 0.72)';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(glowImage, 0, 0, glowImage.width, glowImage.height, 0, 0, canvas.width, canvas.height);
    },
  );
  return (
    <span class="pv-checker pv-texture" title={images.value()?.[0] ? undefined : 'Base texture not found'}>
      <canvas ref={canvas} width={1} height={1} />
    </span>
  );
}

function RandomEntityCard(props: { session: PackSession; entity: RandomEntity; glow: boolean; onOpen?: (path: string) => void }) {
  const rules = useLoaded(() => props.entity.properties ?? '-', (p) => (p === '-' ? Promise.resolve([]) : loadProps(props.session, p).then(randomRules)), 'pack-optifine:random-rules');
  // Plain numbers, so the list keeps its rows when the entity object is rebuilt.
  const variants = () => [...props.entity.variants.keys()].sort((a, b) => a - b);
  return (
    <div class="pv-of-entity">
      <div class="pv-of-entity-head">
        <strong>{props.entity.key.replace(/^entity\//, '')}</strong>
        <span class="pv-muted">{props.entity.namespace === 'minecraft' ? '' : `${props.entity.namespace} · `}{variants().length} texture{variants().length === 1 ? '' : 's'}{props.entity.legacyFolder ? ' · optifine/mob (old folder)' : ''}</span>
        <Show when={props.entity.properties && props.onOpen}>
          <button type="button" class="pv-link" onClick={() => props.onOpen!(props.entity.properties!)}>{props.entity.properties!.split('/').at(-1)}</button>
        </Show>
      </div>
      <div class="pv-of-tiles" style={{ 'grid-template-columns': 'repeat(auto-fill, minmax(72px, max-content))' }}>
        <For each={variants()}>
          {(index) => {
            const path = () => props.entity.variants.get(index)!;
            return (
            <figure class="pv-of-tile" title={path()}>
              <Show when={props.entity.emissive.get(index)} fallback={
                <Show when={props.session.has(path()) || props.session.pack.vanillaVersion} fallback={<span class="pv-of-special" data-missing="">missing</span>}>
                  <Texture session={props.session} path={path()} scale={1} maxBox={64} source={props.session.has(path()) ? 'pack' : 'vanilla'} />
                </Show>
              }>
                {(glowPath) => <EmissiveTile session={props.session} base={path()} emissive={glowPath()} glow={props.glow} box={64} />}
              </Show>
              <figcaption>#{index}{index === 1 && path() === props.entity.base ? ' original' : ''}{props.entity.emissive.has(index) ? ' · glows' : ''}</figcaption>
            </figure>
            );
          }}
        </For>
      </div>
      <Show when={!props.entity.properties}><p class="pv-muted">No .properties: picked at random, evenly.</p></Show>
      <Show when={(rules.value() ?? []).length}>
        <ol class="pv-of-rules pv-of-random-rules">
          <For each={rules.value()}>
            {(rule) => (
              <li>
                <span>Rule {rule.index}: texture{rule.textures.length === 1 ? '' : 's'} {rule.textures.map((t) => `#${t}`).join(', ') || '(none listed)'}{rule.weights.length ? ` weighted ${rule.weights.join(':')}` : ''}</span>
                <span class="pv-muted"> when </span>
                <Show when={rule.conditions.length} fallback={<span class="pv-muted">always</span>}>
                  <For each={rule.conditions}>{(c, i) => <>{i() ? <span class="pv-muted"> and </span> : null}<code>{c.key}</code> = {c.value}{c.etf ? <Badge size="sm">ETF</Badge> : null}</>}</For>
                </Show>
              </li>
            )}
          </For>
        </ol>
      </Show>
    </div>
  );
}

/** A random-entity .properties file opened on its own: the card for its entity. */
function RandomForFile(props: { session: PackSession; entry: PackEntry }) {
  const emissive = useEmissiveSuffix(() => props.session);
  const [glow, setGlow] = createSignal(true, { name: 'pack-optifine:file-glow' });
  const entity = createMemo(() => randomEntities(props.session.pack.entries.map(innerPath).filter((p) => optifineKind(p) === 'random'), props.session.has, emissive.suffix())
    .find((e) => e.properties === innerPath(props.entry)));
  return (
    <Show when={entity()} fallback={<p class="pv-muted">No textures found for this file.</p>}>
      {(e) => <>
        <Show when={e().emissive.size}><Switch size="sm" checked={glow()} onChange={setGlow} label="Emissive overlay" /></Show>
        <RandomEntityCard session={props.session} entity={e()} glow={glow()} />
      </>}
    </Show>
  );
}

// --- Entity Model Features: .jem / .jpm

function EmfView(props: { session: PackSession; entry: PackEntry }) {
  const inner = () => innerPath(props.entry);
  const name = () => inner().split('/').at(-1)!.replace(/\.(jem|jpm)$/, '');
  const loaded = useLoaded(() => props.entry.path, async (path) => {
    const raw = await props.session.json<Jem & JemPart>(path);
    // A .jpm on its own is one part: draw it as a top-level part.
    const jem: Jem = path.endsWith('.jpm') ? { textureSize: raw.textureSize, texture: raw.texture, models: [{ ...raw, part: name() }] } : raw;
    const jpms = await loadJpms(props.session, props.entry, jem);
    return { jem, jpms };
  }, 'pack-optifine:jem');
  const rows = createMemo(() => { const v = loaded.value(); return v ? partRows(v.jem, v.jpms) : []; });
  const [notes, setNotes] = createSignal<string[]>([], { name: 'pack-optifine:jem-notes' });
  const loadImage = async (reference: string | undefined) => {
    const candidates = reference
      ? texturePathsFor(reference, inner())
      : [`assets/minecraft/textures/entity/${name()}/${name()}.png`, `assets/minecraft/textures/entity/${name()}.png`];
    for (const c of candidates) {
      const image = await props.session.assetImage(inOverlay(props.session, props.entry, c)).catch(() => undefined);
      if (image) return image;
    }
    return undefined;
  };
  const animated = () => rows().reduce((n, r) => n + r.animations, 0);
  return (
    <div class="pv-detail">
      <div class="pv-model">
        <div class="pv-model-top">
          <Show when={loaded.value()}>{(v) => <EmfStage jem={v().jem} jpms={v().jpms} loadImage={loadImage} onNotes={setNotes} />}</Show>
          <aside class="pv-model-picker pv-of-parts">
            <h3 class="pv-heading">Parts</h3>
            <For each={rows()}>
              {(row) => (
                <div class="pv-of-part" style={{ 'padding-inline-start': `${row.depth * 12}px` }}>
                  <span>{row.name}</span>
                  <span class="pv-muted">{row.boxes ? `${row.boxes} box${row.boxes === 1 ? '' : 'es'}` : ''}{row.animations ? ` · ${row.animations} anim` : ''}{row.jpm ? ` · ${row.jpm}` : ''}</span>
                  <Show when={row.depth === 0 && row.attach}><Badge size="sm">attach</Badge></Show>
                </div>
              )}
            </For>
          </aside>
        </div>
        <pre class="pv-model-notes">{[
          loaded.error() ? `Could not read this model: ${loaded.error()}` : '',
          'Rest pose, approximate: animations are not run' + (animated() ? ` (${animated()} animation expressions here; rigs like Fresh Animations pose parts through them, so the rest pose can look folded or offset).` : '.'),
          rows().some((r) => r.attach) ? 'attach parts add to the vanilla part, which is not drawn here.' : '',
          ...notes(),
        ].filter(Boolean).join('\n')}</pre>
      </div>
      <TextView session={props.session} path={props.entry.path} size={props.entry.size} class="pv-model-source" />
    </div>
  );
}

function EmfStage(props: { jem: Jem; jpms: Map<string, JemPart>; loadImage: (reference: string | undefined) => Promise<HTMLImageElement | undefined>; onNotes: (notes: string[]) => void }) {
  let canvas!: HTMLCanvasElement;
  let stage!: HTMLDivElement;
  const [preview, setPreview] = createSignal<ReturnType<typeof createModelPreview>>();
  onSettled(() => {
    const view = createModelPreview(canvas);
    const resize = () => { const r = stage.getBoundingClientRect(); view.resize(r.width, r.height); };
    const observer = new ResizeObserver(resize);
    observer.observe(stage);
    resize();
    setPreview(view);
    return () => { observer.disconnect(); view.dispose(); };
  });
  createEffect(
    () => ({ view: preview(), jem: props.jem, jpms: props.jpms }),
    ({ view, jem, jpms }) => {
      if (!view) return;
      let alive = true;
      void buildJem(jem, jpms, props.loadImage).then((built) => {
        if (!alive) return;
        props.onNotes([`${built.boxes} boxes drawn.`, ...built.notes]);
        view.showObject(built.object, built.bounds);
      });
      return () => { alive = false; };
    },
  );
  return (
    <div class="pv-model-stage pv-checker" ref={stage}>
      <canvas ref={canvas} />
    </div>
  );
}
