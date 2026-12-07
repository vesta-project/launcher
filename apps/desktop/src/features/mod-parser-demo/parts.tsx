// DEMO (VES-242): small shared pieces: item icons, recipe slots, lists of data files.
import { For, Show, createEffect, createMemo, createSignal, onSettled } from 'solid-js';
import { Badge } from '@vesta/ui';
import type { Thumb } from '../pack-viewer-demo/api';
import { shortId, type Ingredient, type ModSession, type Tag } from './api';

/** A 32px item icon (nearest-neighbour), or the first letters of the id when none resolves. */
export function ItemIcon(props: { session: ModSession; id: string; size?: number }) {
  let canvas!: HTMLCanvasElement;
  const [thumb, setThumb] = createSignal<Thumb>();
  onSettled(() => {
    let alive = true;
    // Short delay so fast scrolling doesn't queue icons for rows that are gone a frame later.
    const timer = setTimeout(() => { void props.session.icon(props.id).then((t) => { if (alive) setThumb(t); }); }, 60);
    return () => { alive = false; clearTimeout(timer); };
  });
  createEffect(thumb, (t) => {
    if (!t?.data) return;
    canvas.width = t.width; canvas.height = t.height;
    canvas.getContext('2d')!.putImageData(t.data, 0, 0);
  });
  const size = () => props.size ?? 32;
  return (
    <span class="md-icon" style={{ 'inline-size': `${size()}px`, 'block-size': `${size()}px` }} title={props.id}>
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
  const [tick, setTick] = createSignal(0);
  onSettled(() => { const t = setInterval(() => setTick((n) => n + 1), 1000); return () => clearInterval(t); });
  const current = () => { const c = choices(); return c.length ? c[tick() % c.length] : undefined; };
  const tagLabel = () => props.ingredient?.find((c) => c.startsWith('#'));
  const title = () => {
    const ing = props.ingredient;
    if (!ing) return 'Empty';
    if (!ing.length) return 'Ingredient this demo cannot read';
    return ing.map((c) => `${c}${props.names.get(c) ? ` (${props.names.get(c)})` : ''}`).join('\n');
  };
  return (
    <button type="button" class="md-slot" data-empty={!props.ingredient ? '' : undefined} data-unknown={props.ingredient && !props.ingredient.length ? '' : undefined}
      title={title()} disabled={!current()} onClick={() => { const c = current(); if (c) props.onItem?.(c); }}>
      <Show when={current()} keyed fallback={<Show when={tagLabel()}><span class="md-slot-tag">#</span></Show>}>
        {(id) => <ItemIcon session={props.session} id={id} />}
      </Show>
      <Show when={tagLabel()}><span class="md-slot-tagmark">#</span></Show>
      <Show when={(props.count ?? 1) > 1}><span class="md-slot-count">{props.count}</span></Show>
    </button>
  );
}

/** A plain clickable list of ids with an optional note on the right. */
export function IdList(props: { items: { id: string; note?: string; path?: string }[]; onOpen?: (path: string) => void; empty?: string }) {
  return (
    <Show when={props.items.length} fallback={<p class="pv-muted">{props.empty ?? 'None.'}</p>}>
      <div class="pv-ov-stack">
        <For each={props.items}>
          {(item) => (
            <button type="button" class="pv-ov-row" disabled={!item.path || !props.onOpen} title={item.path} onClick={() => item.path && props.onOpen?.(item.path)}>
              <code>{item.id}</code><Show when={item.note}><span class="pv-muted">{item.note}</span></Show>
            </button>
          )}
        </For>
      </div>
    </Show>
  );
}

export const severityTone = (s: string) => (s === 'error' ? 'danger' : s === 'warning' ? 'warning' : 'neutral') as 'danger' | 'warning' | 'neutral';

export function CountBadges(props: { counts: Record<string, number>; keys?: string[] }) {
  const entries = () => (props.keys ?? Object.keys(props.counts)).map((k) => [k, props.counts[k] ?? 0] as const).filter(([, n]) => n > 0);
  return <span class="pv-ov-inline"><For each={entries()}>{([k, n]) => <Badge size="sm">{n.toLocaleString()} {k}</Badge>}</For></span>;
}

export const fileSize = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
