// DEMO (VES-241): OptiFine-format tab and file views. Lists CTM and CIT .properties files with
// what they match, and previews CTM tile sets as a grid in the method's usual layout.
import { For, Show, createMemo } from 'solid-js';
import { Badge } from '@vesta/ui';
import { innerPath, type PackEntry, type PackSession } from './api';
import { TextView } from './code-view';
import { Texture } from './textures';
import { useLoaded } from './use-loaded';
import {
  describeCit, describeCtm, fileLabel, optifineKind, parseProperties, pickPath,
  type CitInfo, type CtmInfo, type OptifineKind, type TileRef,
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
  return entry.path.endsWith('.properties') && (kind === 'ctm' || kind === 'cit') ? kind : undefined;
};

export function OptifineDetail(props: { session: PackSession; entry: PackEntry }) {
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
