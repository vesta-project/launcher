// DEMO (VES-241): texture grid and single-texture view. Pixel-perfect scaling,
// transparency checkerboard, `.png.mcmeta` animation playback (frametime,
// frames with per-frame time, interpolate, width/height), and a vanilla comparison (side by
// side or slider) against the instance's client jar. The grid is virtualised by rows; static
// textures use batched backend thumbnails, animated ones load in full so they can play.
import { For, Show, createEffect, createMemo, createSignal, onCleanup, onSettled, untrack } from 'solid-js';
import { Badge, SegmentedControl, Slider } from '@vesta/ui';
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

async function loadImage(url: string) {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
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
      const [image, animation] = await Promise.all([props.session.url(path).then(loadImage), readAnimation(props.session, path)]);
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
    <span class="pv-checker pv-texture" data-error={loaded.error() ? '' : undefined} title={loaded.error()}>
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
function ThumbTile(props: { session: PackSession; path: string; box: number; delay: number }) {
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
      if (canvas.width !== t.width || canvas.height !== t.height) {
        canvas.width = t.width; canvas.height = t.height;
        canvas.getContext('2d')!.putImageData(t.data, 0, 0);
      }
      const largest = Math.max(t.width, t.height);
      const fit = largest <= box ? Math.floor(box / largest) : box / largest;
      canvas.style.width = `${t.width * fit}px`; canvas.style.height = `${t.height * fit}px`;
    },
  );
  return (
    <span class="pv-checker pv-texture" data-error={thumb() && !thumb()!.data ? '' : undefined}>
      <canvas ref={canvas} width={1} height={1} />
    </span>
  );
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
export function TextureGrid(props: { session: PackSession; entries: PackEntry[]; onOpen: (path: string) => void }) {
  const [box, setBox] = createSignal(64, { name: 'pack-grid:box' });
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
  // Tile = box + padding (16) + border (2); gap 8. Row = tile + name line.
  const columns = () => Math.max(1, Math.floor(((width() || 800) + 8) / (box() + 26)));
  const rows = createMemo(() => {
    const cols = columns();
    const out: PackEntry[][] = [];
    for (let i = 0; i < props.entries.length; i += cols) out.push(props.entries.slice(i, i + cols));
    return out;
  });
  return (
    <div class="pv-grid-wrap">
      <div class="pv-toolbar">
        <span class="pv-muted">{props.entries.length} textures</span>
        <Slider class="pv-zoom" label="Tile size" value={[box()]} min={32} max={256} step={16} onChange={([v]) => setBox(v)} getValueLabel={([v]) => `${v}px`} size="sm" />
      </div>
      <div class="pv-grid" ref={attach} style={{ '--pv-box': `${box()}px`, '--pv-cols': columns() }}>
        <VirtualList items={rows()} key={(row) => row[0].path} rowHeight={box() + 48} scrollElement={scroller()} overscan={painted() ? 2 : 0}>
          {(row) => (
            <div class="pv-grid-row">
              <For each={row()}>
                {(entry) => (
                  // Entries never change in place, so the tile body is built once, without reactive wrappers.
                  <button type="button" class="pv-tile" title={entry.vanilla ? `${entry.path}\n${vanillaLabels[entry.vanilla]}` : entry.path} onClick={() => props.onOpen(entry.path)}>
                    {props.session.has(`${entry.path}.mcmeta`)
                      ? <AnimatedTile session={props.session} path={entry.path} box={box()} delay={untrack(delay)} />
                      : <ThumbTile session={props.session} path={entry.path} box={box()} delay={untrack(delay)} />}
                    <span class="pv-tile-name">{entry.vanilla ? <span class="pv-vdot" data-state={entry.vanilla} /> : null}{entry.path.split('/').at(-1)}</span>
                  </button>
                )}
              </For>
            </div>
          )}
        </VirtualList>
      </div>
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
    <div class="pv-detail">
      <div class="pv-toolbar">
        <span class="pv-muted">
          {info()}
          <Show when={vanilla()}>{(state) => <> · <Badge size="sm" tone={state() === 'changed' ? 'accent' : 'neutral'}>{vanillaLabels[state()]}</Badge></>}</Show>
        </span>
        <Show when={comparable()}>
          <SegmentedControl size="sm" value={mode()} onChange={(v) => setMode(v as CompareMode)}
            options={[{ value: 'pack', label: 'Pack' }, { value: 'side', label: 'Side by side' }, { value: 'slider', label: 'Slider' }]} />
        </Show>
        <Slider class="pv-zoom" label="Zoom" value={[scale()]} min={1} max={32} step={1} onChange={([v]) => setScale(v)} getValueLabel={([v]) => `${v}×`} size="sm" />
      </div>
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
      <Show when={meta.value()}>
        <pre class="pv-code">{meta.value()}</pre>
      </Show>
    </div>
  );
}
