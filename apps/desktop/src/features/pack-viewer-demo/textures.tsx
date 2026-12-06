// DEMO (VES-241): texture grid and single-texture view. Pixel-perfect scaling,
// transparency checkerboard, and `.png.mcmeta` animation playback (frametime,
// frames with per-frame time, interpolate, width/height).
import { For, Show, createEffect, createSignal, onCleanup, onSettled } from 'solid-js';
import { Slider } from '@vesta/ui';
import type { PackEntry, PackSession } from './api';
import { useLoaded } from './use-loaded';

export interface Animation {
  frametime: number;
  interpolate: boolean;
  width?: number;
  height?: number;
  frames?: (number | { index: number; time?: number })[];
}

/** Reads a texture's animation block, if its .mcmeta has one. */
export async function readAnimation(session: PackSession, path: string): Promise<Animation | undefined> {
  if (!session.has(`${path}.mcmeta`)) return undefined;
  try {
    const meta = await session.json<{ animation?: Partial<Animation> }>(`${path}.mcmeta`);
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

/** Draws one texture into a canvas at an integer scale; animates if it has .mcmeta animation. */
export function Texture(props: { session: PackSession; path: string; scale: number; maxBox?: number; onInfo?: (info: string) => void }) {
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
      const [image, animation] = await Promise.all([props.session.url(path).then(loadImage), readAnimation(props.session, path)]);
      return { image, animation };
    },
    'pack-texture:image',
  );
  createEffect(
    () => ({ data: loaded.value(), scale: props.scale, box: props.maxBox }),
    ({ data, scale, box }) => {
      if (!data) return;
      try { return paint(data, scale, box); } catch (error) { canvas.parentElement?.setAttribute('title', String(error)); }
    },
  );
  function paint({ image, animation }: { image: HTMLImageElement; animation?: Animation }, scale: number, box?: number) {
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
      const fit = box ? Math.max(1, Math.floor(box / Math.max(fw, fh))) : scale;
      canvas.width = fw * fit; canvas.height = fh * fit;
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

export function TextureGrid(props: { session: PackSession; entries: PackEntry[]; onOpen: (path: string) => void }) {
  const [box, setBox] = createSignal(64, { name: 'pack-grid:box' });
  const limit = 1500;
  return (
    <div class="pv-grid-wrap">
      <div class="pv-toolbar">
        <span class="pv-muted">{props.entries.length} textures{props.entries.length > limit ? ` (first ${limit} shown, narrow with search)` : ''}</span>
        <Slider class="pv-zoom" label="Tile size" value={[box()]} min={32} max={256} step={16} onChange={([v]) => setBox(v)} getValueLabel={([v]) => `${v}px`} size="sm" />
      </div>
      <div class="pv-grid" style={{ '--pv-box': `${box()}px` }}>
        <For each={props.entries.slice(0, limit)} keyed={false}>
          {(entry) => (
            <button type="button" class="pv-tile" title={entry().path} onClick={() => props.onOpen(entry().path)}>
              <Texture session={props.session} path={entry().path} scale={1} maxBox={box()} />
              <span class="pv-tile-name">{entry().path.split('/').at(-1)}</span>
            </button>
          )}
        </For>
      </div>
    </div>
  );
}

export function TextureDetail(props: { session: PackSession; path: string }) {
  const [scale, setScale] = createSignal(8, { name: 'pack-texture:scale' });
  const [info, setInfo] = createSignal('', { name: 'pack-texture:info' });
  const meta = useLoaded(() => (props.session.has(`${props.path}.mcmeta`) ? `${props.path}.mcmeta` : undefined), (p) => props.session.text(p), 'pack-texture:mcmeta');
  onCleanup(() => setInfo(''));
  return (
    <div class="pv-detail">
      <div class="pv-toolbar">
        <span class="pv-muted">{info()}</span>
        <Slider class="pv-zoom" label="Zoom" value={[scale()]} min={1} max={32} step={1} onChange={([v]) => setScale(v)} getValueLabel={([v]) => `${v}×`} size="sm" />
      </div>
      <div class="pv-stage">
        <Texture session={props.session} path={props.path} scale={scale()} onInfo={setInfo} />
      </div>
      <Show when={meta.value()}>
        <pre class="pv-code">{meta.value()}</pre>
      </Show>
    </div>
  );
}
