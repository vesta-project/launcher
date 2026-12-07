// DEMO (VES-241): texture grid and single-texture view. Pixel-perfect scaling,
// transparency checkerboard, `.png.mcmeta` animation playback (frametime,
// frames with per-frame time, interpolate, width/height), and a vanilla comparison (side by
// side or slider) against the instance's client jar. The grid is virtualised by rows; static
// textures use batched backend thumbnails, animated ones load in full so they can play.
import { For, Show, createEffect, createMemo, createSignal, onCleanup, onSettled, untrack } from 'solid-js';
import { SegmentedControl, Slider } from '@vesta/ui';
import { VirtualList } from '../../components/virtual-list';
import { innerPath, type PackEntry, type PackSession, type Thumb } from './api';
import { useLoaded } from './use-loaded';

export interface Animation {
  frametime: number;
  interpolate: boolean;
  width?: number;
  height?: number;
  frames?: (number | { index: number; time?: number })[];
}

type Source = 'pack' | 'vanilla';

/** Reads a texture's animation block, if its .mcmeta has one. */
export async function readAnimation(session: PackSession, path: string, source: Source = 'pack'): Promise<Animation | undefined> {
  if (source === 'pack' && !session.has(`${path}.mcmeta`)) return undefined;
  try {
    const text = source === 'pack' ? await session.text(`${path}.mcmeta`) : await session.vanillaText(`${path}.mcmeta`);
    if (!text) return undefined;
    const meta = JSON.parse(text) as { animation?: Partial<Animation> };
    if (!meta?.animation) return undefined;
    return { frametime: Math.max(1, Number(meta.animation.frametime) || 1), interpolate: !!meta.animation.interpolate, ...meta.animation } as Animation;
  } catch { return undefined; }
}

/**
 * Draws one texture into a canvas at an integer scale; animates if it has .mcmeta animation.
 * `cssBox` instead sizes the frame to a fixed CSS box (for comparing different resolutions).
 */
export function Texture(props: { session: PackSession; path: string; scale: number; maxBox?: number; cssBox?: number; source?: Source; onInfo?: (info: string) => void }) {
  let canvas!: HTMLCanvasElement;
  const [visible, setVisible] = createSignal(false, { name: 'pack-texture:visible' });
  onSettled(() => {
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) setVisible(true); }, { rootMargin: '300px' });
    observer.observe(canvas);
    return () => observer.disconnect();
  });
  const loaded = useLoaded(
    () => (visible() ? props.path : undefined),
    async (path) => {
      if (props.source === 'vanilla') {
        const [image, animation] = await Promise.all([props.session.vanillaImage(path), readAnimation(props.session, path, 'vanilla')]);
        if (!image) throw new Error(`${path} is not in the client jar`);
        return { image, animation };
      }
      const [image, animation] = await Promise.all([props.session.assetImage(path), readAnimation(props.session, path)]);
      if (!image) throw new Error(`${path} could not be read`);
      return { image, animation };
    },
    'pack-texture:image',
  );
  createEffect(
    () => ({ data: loaded.value(), scale: props.scale, box: props.maxBox, css: props.cssBox }),
    ({ data, scale, box, css }) => {
      if (!data) return;
      try { return paint(data, scale, box, css); } catch (error) { canvas.parentElement?.setAttribute('title', String(error)); }
    },
  );
  function paint({ image, animation }: { image: HTMLImageElement; animation?: Animation }, scale: number, box?: number, css?: number) {
      // Frames are square by default (smaller side); explicit width/height override.
      const side = Math.min(image.width, image.height);
      const fw = animation ? (animation.width ?? side) : image.width;
      const fh = animation ? (animation.height ?? side) : image.height;
      const columns = Math.max(1, Math.floor(image.width / fw));
      const count = animation ? columns * Math.max(1, Math.floor(image.height / fh)) : 1;
      const defaultTicks = animation?.frametime ?? 1;
      const frames = (animation?.frames?.length ? animation.frames : [...Array(count).keys()]).map((frame) =>
        typeof frame === 'number' ? { index: frame, time: defaultTicks } : { index: frame.index, time: Math.max(1, frame.time ?? defaultTicks) });
      // Integer scale only, so every texel stays a crisp square; fit into maxBox for grid tiles.
      const fit = css ? 1 : box ? Math.max(1, Math.floor(box / Math.max(fw, fh))) : scale;
      canvas.width = fw * fit; canvas.height = fh * fit;
      // Fixed CSS box: the browser scales the canvas (pixelated), so two resolutions line up.
      canvas.style.width = css ? `${(css * fw) / Math.max(fw, fh)}px` : '';
      canvas.style.height = css ? `${(css * fh) / Math.max(fw, fh)}px` : '';
      const ctx = canvas.getContext('2d')!;
      ctx.imageSmoothingEnabled = false;
      const draw = (index: number, alpha = 1) => {
        const sx = (index % columns) * fw, sy = Math.floor(index / columns) * fh;
        ctx.globalAlpha = alpha;
        ctx.drawImage(image, sx, sy, fw, fh, 0, 0, fw * fit, fh * fit);
        ctx.globalAlpha = 1;
      };
      props.onInfo?.(`${image.width}×${image.height}${animation ? ` · ${frames.length} frames, ${animation.frametime} tick${animation.frametime === 1 ? '' : 's'}${animation.interpolate ? ', interpolated' : ''}` : ''}`);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      draw(frames[0]?.index ?? 0);
      if (!animation || frames.length < 2) return;
      // Game ticks are 50 ms. Interpolation blends toward the next frame across the current one.
      const start = performance.now();
      const total = frames.reduce((sum, f) => sum + f.time, 0);
      let raf = 0;
      const tick = (now: number) => {
        let t = ((now - start) / 50) % total;
        let i = 0;
        while (t >= frames[i].time) { t -= frames[i].time; i++; }
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        draw(frames[i].index);
        if (animation.interpolate) draw(frames[(i + 1) % frames.length].index, t / frames[i].time);
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(raf);
  }
  return (
    <span class="pv-texture" data-error={loaded.error() ? '' : undefined} title={loaded.error()}>
      <canvas ref={canvas} width={1} height={1} />
    </span>
  );
}

/**
 * Static grid tile: a backend thumbnail, batched with its neighbours, scaled by an integer when
 * it fits. One signal and one effect per tile, and the request waits until the tile has stayed
 * mounted for a moment, so a fast scroll neither floods the IPC nor builds state for rows that
 * are gone a frame later.
 */
export function ThumbTile(props: { session: PackSession; path: string; box: number; delay: number }) {
  let canvas!: HTMLCanvasElement;
  const [thumb, setThumb] = createSignal<Thumb>();
  onSettled(() => {
    let alive = true;
    const timer = setTimeout(() => { void props.session.thumb(props.path).then((t) => { if (alive) setThumb(t); }); }, props.delay);
    return () => { alive = false; clearTimeout(timer); };
  });
  createEffect(
    () => ({ t: thumb(), box: props.box }),
    ({ t, box }) => {
      if (!t?.data) return;
      if (canvas.width !== t.width || canvas.height !== t.height) paintThumb(canvas, t);
      fitThumb(canvas, box);
    },
  );
  return (
    <span class="pv-texture" data-error={thumb() && !thumb()!.data ? '' : undefined}>
      <canvas ref={canvas} width={1} height={1} />
    </span>
  );
}

/** Puts a thumbnail's pixels into its canvas (canvas size = thumbnail size). */
function paintThumb(canvas: HTMLCanvasElement, t: Thumb) {
  canvas.width = t.width; canvas.height = t.height;
  canvas.getContext('2d')!.putImageData(t.data!, 0, 0);
}
/** Sizes a painted thumbnail canvas to the tile box: integer upscale when it fits, else scale down. */
function fitThumb(canvas: HTMLCanvasElement, box: number) {
  const { width, height } = canvas;
  if (width <= 1 && height <= 1) return;
  const largest = Math.max(width, height);
  const fit = largest <= box ? Math.floor(box / largest) : box / largest;
  canvas.style.width = `${width * fit}px`; canvas.style.height = `${height * fit}px`;
}

const vanillaLabels = { changed: 'Overrides vanilla', same: 'Identical to vanilla', new: 'Not in vanilla' } as const;

/** Animated tiles show the backend thumbnail (first frame) and play while hovered. */
function AnimatedTile(props: { session: PackSession; path: string; box: number; delay: number }) {
  const [hovered, setHovered] = createSignal(false);
  return (
    <span class="pv-tile-anim" onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}>
      <Show when={hovered()} fallback={<ThumbTile session={props.session} path={props.path} box={props.box} delay={props.delay} />}>
        <Texture session={props.session} path={props.path} scale={1} maxBox={props.box} />
      </Show>
      <span class="pv-anim-mark" aria-label="Animated">▶</span>
    </span>
  );
}

/**
 * Virtualised by rows: only the visible rows (plus overscan) exist in the DOM. A tab switch
 * builds just the visible rows of plain tiles; overscan rows and thumbnail requests follow
 * once that first frame has painted.
 */
export function TextureGrid(props: { session: PackSession; entries: PackEntry[]; box: number; selected?: string; onOpen: (path: string) => void }) {
  const [scroller, setScroller] = createSignal<HTMLDivElement>();
  const [width, setWidth] = createSignal<number>(0, { name: 'pack-grid:width' });
  const [painted, setPainted] = createSignal(false, { name: 'pack-grid:painted' });
  // Measured on mount so the first build already has the real column count.
  const attach = (el: HTMLDivElement) => { setWidth(el.clientWidth); setScroller(el); };
  onSettled(() => {
    const el = scroller();
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(el);
    let raf = requestAnimationFrame(() => { raf = requestAnimationFrame(() => setPainted(true)); });
    return () => { observer.disconnect(); cancelAnimationFrame(raf); };
  });
  // First tiles ask right after the first paint; tiles mounted later (scrolling) wait a moment.
  const delay = () => (painted() ? 90 : 0);
  // Tiles are plain DOM: no signal, effect or owner per tile, so building a screenful is cheap.
  // Their thumbnail is painted when it arrives; zoom and selection are applied by one effect each
  // across the tiles that exist, and new tiles read the current values when they are built.
  let grid: HTMLDivElement | undefined;
  // The session never changes for a grid; read once (each untracked props read is a dev diagnostic).
  const session = untrack(() => props.session);
  const staticTile = (canvas: HTMLCanvasElement, path: string) => {
    setTimeout(() => {
      if (!canvas.isConnected) return;
      void session.thumb(path).then((t) => {
        if (!canvas.isConnected) return;
        if (!t.data) { canvas.parentElement?.setAttribute('data-error', ''); return; }
        paintThumb(canvas, t);
        fitThumb(canvas, untrack(() => props.box));
      });
    }, untrack(delay));
  };
  /**
   * One tile. Every attribute is a plain local, so the compiler makes no effect for it (it treats
   * property reads and calls in JSX as reactive); entries never change in place.
   */
  const tile = (entry: PackEntry) => {
    const path = entry.path, vanilla = entry.vanilla ?? undefined;
    const title = vanilla ? `${path}
${vanillaLabels[vanilla]}` : path;
    const selected = untrack(() => props.selected) === path ? '' : undefined;
    const name = path.split('/').at(-1)!.replace(/.png$/, '');
    const open = () => props.onOpen(path);
    const animated = session.has(`${path}.mcmeta`);
    const paint = (c: HTMLCanvasElement) => staticTile(c, path);
    return (
      <button type="button" class="pv-tile" data-path={path} title={title} data-selected={selected} onClick={open}>
        <span class="pv-slot pv-tile-slot">
          {animated
            ? <AnimatedTile session={session} path={path} box={props.box} delay={untrack(delay)} />
            : <span class="pv-texture pv-thumb"><canvas width={1} height={1} ref={paint} /></span>}
          {vanilla ? <span class="pv-vdot pv-tile-dot" data-state={vanilla} /> : null}
        </span>
        <span class="pv-tile-name">{name}</span>
      </button>
    );
  };
  createEffect(() => props.box, (box) => { grid?.querySelectorAll<HTMLCanvasElement>('.pv-thumb canvas').forEach((c) => fitThumb(c, box)); });
  createEffect(() => props.selected, (path) => {
    grid?.querySelectorAll('.pv-tile[data-selected]').forEach((el) => el.removeAttribute('data-selected'));
    if (path) grid?.querySelector(`.pv-tile[data-path="${CSS.escape(path)}"]`)?.setAttribute('data-selected', '');
  });
  // Tile = slot (box + 8 padding) + 8 gap; row = tile + name line. Grid padding is 16 each side.
  const columns = () => Math.max(1, Math.floor(((width() || 800) - 32 + 8) / (props.box + 16)));
  const rows = createMemo(() => {
    const cols = columns();
    const out: PackEntry[][] = [];
    for (let i = 0; i < props.entries.length; i += cols) out.push(props.entries.slice(i, i + cols));
    return out;
  });
  return (
    <div class="pv-grid" ref={(el) => { grid = el; attach(el); }} style={{ '--pv-box': `${props.box}px`, '--pv-cols': columns() }}>
      <VirtualList items={rows()} key={(row) => row[0].path} rowHeight={props.box + 36} scrollElement={scroller()} overscan={painted() ? 2 : 0}>
        {(row) => (
          <div class="pv-grid-row">
            <For each={row()}>{(entry) => tile(entry)}</For>
          </div>
        )}
      </VirtualList>
    </div>
  );
}

type CompareMode = 'pack' | 'side' | 'slider';

export function TextureDetail(props: { session: PackSession; path: string; entry?: PackEntry }) {
  const [scale, setScale] = createSignal(8, { name: 'pack-texture:scale' });
  const [info, setInfo] = createSignal('', { name: 'pack-texture:info' });
  const [mode, setMode] = createSignal<CompareMode>('pack', { name: 'pack-texture:compare' });
  const [split, setSplit] = createSignal(50, { name: 'pack-texture:split' });
  const meta = useLoaded(() => (props.session.has(`${props.path}.mcmeta`) ? `${props.path}.mcmeta` : undefined), (p) => props.session.text(p), 'pack-texture:mcmeta');
  onCleanup(() => setInfo(''));
  const vanilla = () => props.entry?.vanilla;
  const vanillaPath = () => (props.entry ? innerPath(props.entry) : props.path);
  const comparable = () => vanilla() === 'changed' || vanilla() === 'same';
  // Both sides share one CSS box so a 32x pack texture lines up with its 16x vanilla original.
  const cssBox = () => scale() * 16 * 2;
  let stage!: HTMLDivElement;
  const drag = (event: PointerEvent) => {
    if (event.type === 'pointerdown') stage.setPointerCapture(event.pointerId);
    else if (!stage.hasPointerCapture(event.pointerId)) return;
    const r = stage.querySelector('.pv-compare-slider')!.getBoundingClientRect();
    setSplit(Math.min(100, Math.max(0, ((event.clientX - r.left) / r.width) * 100)));
  };
  return (
    <div class="pv-detail pv-texture-detail">
      <div class="pv-stage" ref={stage} onPointerDown={(e) => { if (mode() === 'slider') drag(e); }} onPointerMove={(e) => { if (mode() === 'slider') drag(e); }}>
        <Show when={comparable() && mode() !== 'pack'} fallback={<Texture session={props.session} path={props.path} scale={scale()} onInfo={setInfo} />}>
          <Show when={mode() === 'side'} fallback={
            <div class="pv-compare-slider" style={{ '--pv-split': `${split()}%` }}>
              <Texture session={props.session} path={vanillaPath()} source="vanilla" scale={1} cssBox={cssBox()} />
              <div class="pv-compare-top"><Texture session={props.session} path={props.path} scale={1} cssBox={cssBox()} onInfo={setInfo} /></div>
              <span class="pv-compare-handle" />
              <span class="pv-compare-label" data-side="left">Vanilla {props.session.pack.minecraftVersion}</span>
              <span class="pv-compare-label" data-side="right">Pack</span>
            </div>
          }>
            <div class="pv-compare-side">
              <figure><Texture session={props.session} path={vanillaPath()} source="vanilla" scale={1} cssBox={cssBox()} /><figcaption>Vanilla {props.session.pack.minecraftVersion}</figcaption></figure>
              <figure><Texture session={props.session} path={props.path} scale={1} cssBox={cssBox()} onInfo={setInfo} /><figcaption>Pack</figcaption></figure>
            </div>
          </Show>
        </Show>
      </div>
      <div class="pv-stage-bar">
        <span class="pv-muted">{info()}{info() ? ` · shown at ${scale()}×` : ''}</span>
        <Show when={comparable()}>
          <SegmentedControl size="sm" value={mode()} onChange={(v) => setMode(v as CompareMode)} aria-label="Compare with vanilla"
            options={[{ value: 'pack', label: 'Pack' }, { value: 'side', label: 'Side by side' }, { value: 'slider', label: 'Wipe' }]} />
        </Show>
        <Slider class="pv-zoom" aria-label="Zoom" showValue={false} value={[scale()]} min={1} max={32} step={1} onChange={([v]) => setScale(v)} getValueLabel={([v]) => `${v}×`} size="sm" />
      </div>
      <Show when={meta.value()}>
        <pre class="pv-code">{meta.value()}</pre>
      </Show>
    </div>
  );
}
