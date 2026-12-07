// DEMO (VES-242): small shared pieces: item icons and recipe slots. Both sit in the pack
// viewer's inventory slot (.pv-slot), the one signature both viewers share.
import { Show, createEffect, createMemo, createSignal, onSettled, untrack } from 'solid-js';
import type { Thumb } from '../pack-viewer-demo/api';
import { shortId, type Ingredient, type ModSession, type Tag } from './api';

/** An item icon (nearest-neighbour), or the first letters of the id when none resolves. */
export function ItemIcon(props: { session: ModSession; id: string; size?: number }) {
  let canvas!: HTMLCanvasElement;
  // Starts from an icon that already arrived, and keeps showing the last one while the next
  // loads, so a slot cycling through alternatives doesn't blink empty every second.
  const [thumb, setThumb] = createSignal<Thumb | undefined>(untrack(() => props.session.iconNow(props.id)), { name: 'mod-icon:thumb' });
  createEffect(() => props.id, (id) => {
    const hit = props.session.iconNow(id);
    if (hit) { setThumb(hit); return; }
    let alive = true;
    // Short delay so fast scrolling doesn't queue icons for rows that are gone a frame later.
    const timer = setTimeout(() => { void props.session.icon(id).then((t) => { if (alive) setThumb(t); }); }, 60);
    return () => { alive = false; clearTimeout(timer); };
  });
  createEffect(thumb, (t) => {
    if (!t?.data) return;
    canvas.width = t.width; canvas.height = t.height;
    canvas.getContext('2d')!.putImageData(t.data, 0, 0);
  });
  const size = () => props.size ?? 32;
  return (
    <span class="md-icon" style={{ 'inline-size': `${size()}px`, 'block-size': `${size()}px` }}>
      <Show when={thumb()?.data} fallback={<span class="md-icon-text">{shortId(props.id).split(':').at(-1)!.slice(0, 2)}</span>}>
        <canvas ref={canvas} />
      </Show>
    </span>
  );
}

/**
 * One ingredient slot. Alternatives (several items, or a tag's members when this mod defines
 * the tag) cycle once a second like the game's recipe book.
 */
export function Slot(props: { session: ModSession; ingredient: Ingredient | null; tags: Map<string, Tag>; names: Map<string, string>; count?: number; onItem?: (id: string) => void }) {
  const choices = createMemo(() => {
    const out: string[] = [];
    for (const choice of props.ingredient ?? []) {
      if (choice.startsWith('#')) {
        const tag = props.tags.get(choice.slice(1));
        const members = tag?.values.filter((v) => !v.startsWith('#')).map((v) => v.replace(/\?$/, '')) ?? [];
        if (members.length) out.push(...members.slice(0, 8));
      } else out.push(choice);
    }
    return out;
  });
  const [tick, setTick] = createSignal(0, { name: 'mod-slot:tick' });
  onSettled(() => {
    if (choices().length < 2) return;
    // Fetch every alternative up front so each tick draws at once.
    for (const id of choices()) void props.session.icon(id);
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  });
  const current = () => { const c = choices(); return c.length ? c[tick() % c.length] : undefined; };
  const tagLabel = () => props.ingredient?.find((c) => c.startsWith('#'));
  const title = () => {
    const ing = props.ingredient;
    if (!ing) return 'Empty';
    if (!ing.length) return 'Ingredient this demo cannot read';
    return ing.map((c) => `${c}${props.names.get(c) ? ` (${props.names.get(c)})` : ''}`).join('\n');
  };
  return (
    <button type="button" class="pv-slot md-slot" data-empty={!props.ingredient ? '' : undefined} data-unknown={props.ingredient && !props.ingredient.length ? '' : undefined}
      title={title()} disabled={!current()} onClick={() => { const c = current(); if (c) props.onItem?.(c); }}>
      <Show when={current()} fallback={<Show when={tagLabel()}><span class="md-slot-mark">#</span></Show>}>
        {(id) => <ItemIcon session={props.session} id={id()} />}
      </Show>
      <Show when={tagLabel() && current()}><span class="md-slot-tagmark">#</span></Show>
      <Show when={(props.count ?? 1) > 1}><span class="md-slot-count">{props.count}</span></Show>
    </button>
  );
}

export const severityLevel = (s: string) => (s === 'error' ? 'incompatible' : s === 'warning' ? 'partial' : 'unknown');

export const fileSize = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
