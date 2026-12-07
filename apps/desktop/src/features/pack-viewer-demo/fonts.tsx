// DEMO (VES-241): font definitions (`assets/<ns>/font/*.json`). Lists providers, draws bitmap
// glyph sheets with their character mapping, and renders sample text in the pack's font
// (bitmap, space, legacy_unicode and unihex providers; ttf through the browser's FontFace).
import { For, Show, createEffect, createMemo, createSignal, untrack } from 'solid-js';
import { Badge, Select, Slider, Switch, TextField } from '@vesta/ui';
import type { PackSession } from './api';
import { legacyUnicode, unihex, type GlyphSource } from './glyph-sources';
import { useLoaded } from './use-loaded';

interface Provider {
  type: string;
  file?: string;
  height?: number;
  ascent?: number;
  chars?: string[];
  advances?: Record<string, number>;
  size?: number;
  shift?: [number, number];
  id?: string;
  sizes?: string;
  template?: string;
  hex_file?: string;
  size_overrides?: { from: string; to: string; left: number; right: number }[];
  /** Font this provider came from (reference chains). */
  from: string;
}

interface PagedSource { provider: Provider; source?: GlyphSource; error?: string }

async function loadPaged(session: PackSession, provider: Provider): Promise<PagedSource> {
  try {
    return { provider, source: provider.type === 'unihex' ? await unihex(session, provider) : await legacyUnicode(session, provider) };
  } catch (error) {
    return { provider, error: String(error) };
  }
}

interface BitmapSheet { provider: Provider; image?: HTMLImageElement; rows: string[][]; cellW: number; cellH: number; error?: string }

const splitId = (id: string): [string, string] => { const at = id.indexOf(':'); return at < 0 ? ['minecraft', id] : [id.slice(0, at), id.slice(at + 1)]; };
const fontJsonPath = (id: string) => { const [ns, p] = splitId(id); return `assets/${ns}/font/${p}.json`; };
const bitmapPath = (file: string) => { const [ns, p] = splitId(file); return `assets/${ns}/textures/${p}`; };
const ttfPath = (file: string) => { const [ns, p] = splitId(file); return `assets/${ns}/font/${p}`; };
const fontIdFromPath = (path: string) => { const m = /assets\/([^/]+)\/font\/(.+)\.json$/.exec(path); return m ? `${m[1]}:${m[2]}` : path; };

/** Flattens `reference` providers (up to 8 deep) into one ordered provider list. */
async function loadProviders(session: PackSession, path: string, seen = new Set<string>()): Promise<{ providers: Provider[]; problems: string[] }> {
  const problems: string[] = [];
  const providers: Provider[] = [];
  if (seen.has(path) || seen.size > 8) return { providers, problems: [`Reference loop at ${path}`] };
  seen.add(path);
  const json = (await session.assetJson(path).catch((e: unknown) => { problems.push(`${path}: ${String(e)}`); return undefined; })) as { providers?: Omit<Provider, 'from'>[] } | undefined;
  if (!json) { problems.push(`${path} is missing (not in the pack or the client jar)`); return { providers, problems }; }
  for (const raw of json.providers ?? []) {
    const p: Provider = { ...raw, type: String(raw.type ?? '').replace(/^minecraft:/, ''), from: fontIdFromPath(path) };
    if (p.type === 'reference' && p.id) {
      providers.push(p);
      const inner = await loadProviders(session, fontJsonPath(p.id), seen);
      providers.push(...inner.providers);
      problems.push(...inner.problems);
    } else providers.push(p);
  }
  return { providers, problems };
}

async function loadSheet(session: PackSession, provider: Provider): Promise<BitmapSheet> {
  const rows = (provider.chars ?? []).map((row) => Array.from(row));
  const image = provider.file ? await session.assetImage(bitmapPath(provider.file)).catch(() => undefined) : undefined;
  const columns = Math.max(1, ...rows.map((r) => r.length));
  if (!image) return { provider, rows, cellW: 8, cellH: 8, error: `${provider.file ?? '(no file)'} not found` };
  return { provider, image, rows, cellW: image.width / columns, cellH: image.height / Math.max(1, rows.length) };
}

/** Rightmost non-transparent column + 1, as the game measures bitmap glyph widths. */
function glyphWidths(sheet: BitmapSheet) {
  const widths = new Map<string, { x: number; y: number; width: number }>();
  if (!sheet.image) return widths;
  const canvas = document.createElement('canvas');
  canvas.width = sheet.image.width; canvas.height = sheet.image.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(sheet.image, 0, 0);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  sheet.rows.forEach((row, r) => row.forEach((char, c) => {
    if (char === '\u0000' || widths.has(char)) return;
    const x0 = Math.round(c * sheet.cellW), y0 = Math.round(r * sheet.cellH);
    let width = 0;
    for (let x = Math.round(sheet.cellW) - 1; x >= 0 && !width; x--) {
      for (let y = 0; y < sheet.cellH; y++) if (data[((y0 + y) * canvas.width + x0 + x) * 4 + 3] > 0) { width = x + 1; break; }
    }
    widths.set(char, { x: x0, y: y0, width });
  }));
  return widths;
}

export function FontView(props: { session: PackSession; path: string }) {
  const font = useLoaded(() => props.path, (p) => loadProviders(props.session, p), 'pack-font:providers');
  const sheets = useLoaded(
    () => (font.value() ? props.path : undefined),
    () => Promise.all(untrack(() => font.value()?.providers ?? []).filter((p) => p.type === 'bitmap').map((p) => loadSheet(props.session, p))),
    'pack-font:sheets',
  );
  const paged = useLoaded(
    () => (font.value() ? props.path : undefined),
    () => Promise.all(untrack(() => font.value()?.providers ?? []).filter((p) => p.type === 'legacy_unicode' || p.type === 'unihex').map((p) => loadPaged(props.session, p))),
    'pack-font:paged',
  );
  const [sample, setSample] = createSignal('The quick brown fox jumps over the lazy dog. 0123456789 ÀÉÎÕÜ', { name: 'pack-font:sample' });
  return (
    <div class="pv-detail pv-scroll-y">
      <Show when={font.error()}><p class="pv-error">{font.error()}</p></Show>
      <h3 class="pv-heading">Providers ({font.value()?.providers.length ?? '…'})</h3>
      <div class="pv-font-providers">
        <For each={font.value()?.providers ?? []}>
          {(p) => (
            <div class="pv-font-provider">
              <Badge size="sm" tone={['bitmap', 'space', 'ttf', 'reference', 'legacy_unicode', 'unihex'].includes(p.type) ? 'accent' : 'neutral'}>{p.type}</Badge>
              <code>{p.file ?? p.id ?? p.hex_file ?? p.template ?? (p.advances ? `${Object.keys(p.advances).length} advances` : '')}</code>
              <span class="pv-muted">
                {p.type === 'bitmap' ? `height ${p.height ?? 8}, ascent ${p.ascent ?? '?'}, ${p.chars?.length ?? 0} rows` : ''}
                {p.type === 'ttf' ? `size ${p.size ?? 11}${p.shift ? `, shift ${p.shift.join(',')}` : ''}` : ''}
                {p.type === 'unihex' && p.size_overrides?.length ? `${p.size_overrides.length} size overrides` : ''}
                {p.type === 'legacy_unicode' ? `sizes ${p.sizes ?? '?'}` : ''}
                {p.from !== fontIdFromPath(props.path) ? ` · from ${p.from}` : ''}
              </span>
            </div>
          )}
        </For>
        <For each={font.value()?.problems ?? []}>{(problem) => <p class="pv-error">{problem}</p>}</For>
      </div>
      <h3 class="pv-heading">Sample text</h3>
      <TextField size="sm" value={sample()} onChange={setSample} aria-label="Sample text" />
      <Show when={sheets.value() && paged.value()}>
        <SampleText session={props.session} providers={font.value()?.providers ?? []} sheets={sheets.value()!} paged={paged.value()!} text={sample()} />
      </Show>
      <For each={sheets.value() ?? []}>{(sheet) => <GlyphSheet sheet={sheet} />}</For>
      <For each={paged.value() ?? []}>{(item) => <GlyphPages item={item} />}</For>
    </div>
  );
}

/** Draws text with bitmap glyphs (and space advances) in provider order; ttf falls back to FontFace. */
function SampleText(props: { session: PackSession; providers: Provider[]; sheets: BitmapSheet[]; paged: PagedSource[]; text: string }) {
  let canvas: HTMLCanvasElement | undefined;
  const [scale, setScale] = createSignal(3, { name: 'pack-font:scale' });
  const glyphs = createMemo(() => props.sheets.map((sheet) => ({ sheet, widths: glyphWidths(sheet) })));
  const ttfProvider = createMemo(() => props.providers.find((p) => p.type === 'ttf' && p.file));
  const [ttfFamily, setTtfFamily] = createSignal<string>();
  // The first ttf provider is loaded into the page as a FontFace and removed again on close.
  createEffect(
    () => ({ file: ttfProvider()?.file, session: props.session }),
    ({ file, session }) => {
      if (!file) return;
      let face: FontFace | undefined;
      const family = `pv-font-${Math.random().toString(36).slice(2)}`;
      void session.asset(ttfPath(file)).then(async (bytes) => {
        if (!bytes) return;
        face = new FontFace(family, bytes);
        await face.load();
        document.fonts.add(face);
        setTtfFamily(family);
      }).catch(() => undefined);
      return () => { if (face) document.fonts.delete(face); };
    },
  );
  createEffect(
    () => ({ text: props.text, s: scale(), glyphs: glyphs(), providers: props.providers, paged: props.paged }),
    ({ text, s, glyphs: sets, providers, paged }) => {
      if (!canvas) return;
      const ctx = canvas.getContext('2d')!;
      const line = 12;
      const chars = Array.from(text);
      // First pass measures, second draws (units are game pixels; 8 = default line height).
      const layout: { x: number; draw?: () => void }[] = [];
      let x = 1;
      for (const char of chars) {
        const cp = char.codePointAt(0)!;
        // The first provider (in order) that has the character draws it, as in the game.
        let hit: (typeof sets)[number] | undefined;
        let space: Provider | undefined;
        let pagedGlyph: ReturnType<GlyphSource['glyph']>;
        for (const p of providers) {
          if (p.type === 'space' && p.advances && char in p.advances) { space = p; break; }
          if (p.type === 'bitmap') { const set = sets.find((g) => g.sheet.provider === p && g.widths.has(char)); if (set) { hit = set; break; } }
          if (p.type === 'legacy_unicode' || p.type === 'unihex') { const g = paged.find((item) => item.provider === p)?.source?.glyph(cp); if (g) { pagedGlyph = g; break; } }
        }
        if (pagedGlyph) {
          const g = pagedGlyph;
          const at = x;
          if (g.sw > 0) layout.push({ x: at, draw: () => ctx.drawImage(g.image, g.sx, g.sy, g.sw, g.sh, at * s, 1 * s, g.width * s, 8 * s) });
          x += g.advance;
        } else if (hit) {
          const { sheet } = hit;
          const glyph = hit.widths.get(char)!;
          const height = sheet.provider.height ?? 8;
          const unit = height / sheet.cellH;
          const ascent = sheet.provider.ascent ?? 7;
          const at = x;
          layout.push({ x: at, draw: () => ctx.drawImage(sheet.image!, glyph.x, glyph.y, sheet.cellW, sheet.cellH, at * s, (8 - ascent + 1) * s, sheet.cellW * unit * s, height * s) });
          x += Math.round(glyph.width * unit) + 1;
        } else if (space) {
          x += space.advances![char];
        } else if (char === ' ') {
          x += 4;
        } else {
          // Not in any drawable provider: the game falls back further; draw a box.
          const at = x;
          layout.push({ x: at, draw: () => { ctx.strokeStyle = '#f0f'; ctx.strokeRect(at * s + 0.5, 1 * s + 0.5, 5 * s - 1, 7 * s - 1); } });
          x += 6;
        }
      }
      canvas!.width = Math.max(1, Math.ceil((x + 1) * s));
      canvas!.height = line * s;
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, canvas!.width, canvas!.height);
      for (const item of layout) item.draw?.();
    },
  );
  return (
    <div class="pv-font-sample">
      <div class="pv-toolbar">
        <span class="pv-muted">{props.sheets.length || props.paged.length ? 'Glyphs from the first provider that has them, widths measured like the game. Magenta boxes: characters no drawable provider covers.' : 'No bitmap or unicode providers in this font.'}</span>
        <Slider class="pv-zoom" label="Scale" value={[scale()]} min={1} max={8} step={1} onChange={([v]) => setScale(v)} getValueLabel={([v]) => `${v}×`} size="sm" />
      </div>
      <Show when={props.sheets.length || props.paged.some((p) => p.source?.pages.size)}><div class="pv-font-canvas"><canvas ref={canvas} /></div></Show>
      <Show when={ttfProvider()}>
        <p class="pv-muted">TrueType ({ttfProvider()!.file}) through the browser, size and shift approximate:</p>
        <p class="pv-font-ttf" style={{ 'font-family': ttfFamily() ? `"${ttfFamily()}"` : undefined, 'font-size': `${(ttfProvider()!.size ?? 11) * scale() / 1.5}px` }}>
          {ttfFamily() ? props.text : 'Loading font…'}
        </p>
      </Show>
    </div>
  );
}

/** The sheet at an integer scale with a cell grid; hover shows the mapped character. */
function GlyphSheet(props: { sheet: BitmapSheet }) {
  let canvas!: HTMLCanvasElement;
  const [labels, setLabels] = createSignal(false, { name: 'pack-font:labels' });
  const [hover, setHover] = createSignal<string>();
  const scale = () => Math.max(1, Math.floor(28 / Math.max(props.sheet.cellW, props.sheet.cellH)));
  createEffect(
    () => ({ sheet: props.sheet, s: scale(), labels: labels() }),
    ({ sheet, s, labels: showLabels }) => {
      if (!sheet.image) return;
      canvas.width = sheet.image.width * s; canvas.height = sheet.image.height * s;
      const ctx = canvas.getContext('2d')!;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(sheet.image, 0, 0, canvas.width, canvas.height);
      ctx.strokeStyle = 'rgba(127,127,127,0.35)';
      ctx.lineWidth = 1;
      for (let r = 0; r <= sheet.rows.length; r++) { ctx.beginPath(); ctx.moveTo(0, r * sheet.cellH * s + 0.5); ctx.lineTo(canvas.width, r * sheet.cellH * s + 0.5); ctx.stroke(); }
      const cols = Math.max(1, ...sheet.rows.map((row) => row.length));
      for (let c = 0; c <= cols; c++) { ctx.beginPath(); ctx.moveTo(c * sheet.cellW * s + 0.5, 0); ctx.lineTo(c * sheet.cellW * s + 0.5, canvas.height); ctx.stroke(); }
      if (showLabels) {
        ctx.font = '9px monospace';
        ctx.fillStyle = '#1e90ff';
        sheet.rows.forEach((row, r) => row.forEach((char, c) => { if (char !== '\u0000') ctx.fillText(char, c * sheet.cellW * s + 2, (r + 1) * sheet.cellH * s - 2); }));
      }
    },
  );
  const onMove = (event: MouseEvent) => {
    const r = canvas.getBoundingClientRect();
    const s = scale() * (r.width / canvas.width);
    const col = Math.floor((event.clientX - r.left) / (props.sheet.cellW * s)), row = Math.floor((event.clientY - r.top) / (props.sheet.cellH * s));
    const char = props.sheet.rows[row]?.[col];
    setHover(char === undefined ? undefined : char === '\u0000' ? `row ${row + 1}, column ${col + 1}: unmapped` : `row ${row + 1}, column ${col + 1}: “${char}” U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`);
  };
  return (
    <section class="pv-font-sheet">
      <div class="pv-toolbar">
        <span><code>{props.sheet.provider.file}</code> <span class="pv-muted">{props.sheet.rows.length} × {Math.max(0, ...props.sheet.rows.map((r) => r.length))} cells of {props.sheet.cellW}×{props.sheet.cellH}px</span></span>
        <Switch size="sm" checked={labels()} onChange={setLabels} label="Show mapped characters" />
      </div>
      <Show when={!props.sheet.error} fallback={<p class="pv-error">{props.sheet.error}</p>}>
        <div class="pv-checker pv-font-canvas" onMouseMove={onMove} onMouseLeave={() => setHover(undefined)}>
          <canvas ref={canvas} />
        </div>
        <p class="pv-muted pv-font-hover">{hover() ?? 'Hover a cell to see its character.'}</p>
      </Show>
    </section>
  );
}

const pageLabel = (page: number) => `U+${(page << 8).toString(16).toUpperCase().padStart(4, '0')}–${((page << 8) | 0xff).toString(16).toUpperCase().padStart(4, '0')}`;

/** legacy_unicode / unihex: one 256-codepoint page at a time, as a 16 × 16 grid. */
function GlyphPages(props: { item: PagedSource }) {
  let canvas!: HTMLCanvasElement;
  const pages = () => [...(props.item.source?.pages.keys() ?? [])].sort((a, b) => a - b);
  const [chosen, setChosen] = createSignal<number>();
  const page = () => chosen() ?? pages()[0];
  const [hover, setHover] = createSignal<string>();
  const [cellW, setCellW] = createSignal(16);
  const scale = 2;
  createEffect(
    () => ({ source: props.item.source, page: page() }),
    ({ source, page: p }) => {
      if (!source || p === undefined || !canvas) return;
      const drawn = source.page(p);
      setCellW(drawn.cellW);
      canvas.width = drawn.canvas.width * scale; canvas.height = drawn.canvas.height * scale;
      const ctx = canvas.getContext('2d')!;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(drawn.canvas, 0, 0, canvas.width, canvas.height);
      ctx.strokeStyle = 'rgba(127,127,127,0.35)';
      for (let i = 0; i <= 16; i++) {
        ctx.beginPath(); ctx.moveTo(0, i * 16 * scale + 0.5); ctx.lineTo(canvas.width, i * 16 * scale + 0.5); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(i * drawn.cellW * scale + 0.5, 0); ctx.lineTo(i * drawn.cellW * scale + 0.5, canvas.height); ctx.stroke();
      }
    },
  );
  const onMove = (event: MouseEvent) => {
    const r = canvas.getBoundingClientRect();
    const k = r.width / canvas.width;
    const col = Math.floor((event.clientX - r.left) / (cellW() * scale * k)), row = Math.floor((event.clientY - r.top) / (16 * scale * k));
    if (col < 0 || col > 15 || row < 0 || row > 15) { setHover(undefined); return; }
    const cp = ((page() ?? 0) << 8) | (row << 4) | col;
    const g = props.item.source?.glyph(cp);
    setHover(`U+${cp.toString(16).toUpperCase().padStart(4, '0')} “${String.fromCodePoint(cp)}”: ${g ? `${g.width} px wide, advance ${g.advance}` : 'no glyph'}`);
  };
  return (
    <section class="pv-font-sheet">
      <div class="pv-toolbar">
        <span><Badge size="sm">{props.item.provider.type}</Badge> <code>{props.item.provider.hex_file ?? props.item.provider.template}</code></span>
        <Show when={pages().length > 1}>
          <Select size="sm" aria-label="Unicode page" value={String(page())} onChange={(v) => setChosen(Number(v))}
            options={pages().map((p) => ({ value: String(p), label: `${pageLabel(p)} (${props.item.source!.pages.get(p)} glyphs)` }))} />
        </Show>
      </div>
      <Show when={props.item.error}><p class="pv-error">{props.item.error}</p></Show>
      <For each={props.item.source?.notes ?? []}>{(note) => <p class="pv-muted">{note}</p>}</For>
      <Show when={pages().length}>
        <p class="pv-muted">{pageLabel(page()!)}</p>
        <div class="pv-checker pv-font-canvas" onMouseMove={onMove} onMouseLeave={() => setHover(undefined)}>
          <canvas ref={canvas} />
        </div>
        <p class="pv-muted pv-font-hover">{hover() ?? 'Hover a cell to see its codepoint.'}</p>
      </Show>
    </section>
  );
}
