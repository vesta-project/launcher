// DEMO (VES-241): the version ruler. Minecraft releases on a line, the range the pack declares
// as a band, each overlay as a thinner band under it, and a pin where this instance sits. The
// verdict becomes a shape: the pin inside the band means the game accepts the pack.
import { For, Show, createMemo } from 'solid-js';
import type { PackOpened } from './api';
import { declaredRange, formatForVersion, releases } from './format-versions';
import type { Verdict } from './compatibility';

const RANGE_AWARE = 18;
const num = (value: string | undefined | null) => (value == null ? undefined : Math.floor(Number.parseFloat(value)));
const first = (label: string) => label.split('–')[0];
const last = (label: string) => label.split('–').at(-1)!;

interface Band { from: number; to: number; label: string; active: boolean }

export function VersionRuler(props: { pack: PackOpened; verdict: Verdict }) {
  const model = createMemo(() => {
    const pack = props.pack;
    const declared = declaredRange(pack.format);
    if (!declared) return undefined;
    const mc = pack.minecraftVersion ?? undefined;
    const here = mc ? formatForVersion(mc) : undefined;
    // Before 1.20.2 the game only reads pack_format, so that is the band it compares against.
    const exact = here !== undefined && here < RANGE_AWARE && pack.format.packFormat;
    const min = exact ? num(pack.format.packFormat)! : num(declared.min)!;
    const max = exact ? min : num(declared.max)!;
    const overlays: Band[] = pack.overlays.flatMap((o) => {
      if (!o.formats) return [];
      const [a, b = a] = o.formats.split('-').map((v) => num(v)!);
      return [{ from: a, to: b, label: o.directory, active: props.verdict.activeOverlays.includes(o.directory) }];
    });
    const formats = [min, max, ...(here !== undefined ? [here] : []), ...overlays.flatMap((o) => [o.from, o.to])];
    const lo = Math.min(...formats), hi = Math.max(...formats);
    // The window: every release from just below the lowest to just above the highest, at least eight.
    let start = Math.max(0, releases.findLastIndex(([f]) => Math.floor(f) <= lo) - 2);
    let end = Math.min(releases.length - 1, Math.max(start, releases.findIndex(([f]) => Math.floor(f) >= hi)) + 2);
    if (end < 0) end = releases.length - 1;
    while (end - start < 7 && (start > 0 || end < releases.length - 1)) { if (start > 0) start--; if (end - start < 7 && end < releases.length - 1) end++; }
    const shown = releases.slice(start, end + 1).map(([f, label]) => ({ format: Math.floor(f), label }));
    const n = shown.length;
    const half = 50 / Math.max(1, n - 1);
    /** Percent along the ruler for a format, between the ticks it falls between. */
    const at = (format: number) => {
      if (format <= shown[0].format) return 0;
      if (format >= shown[n - 1].format) return 100;
      const i = shown.findLastIndex((r) => r.format <= format);
      const a = shown[i], b = shown[i + 1];
      return ((i + (format - a.format) / Math.max(1, b.format - a.format)) / (n - 1)) * 100;
    };
    const span = (from: number, to: number) => {
      const left = Math.max(0, at(from) - half), right = Math.min(100, at(to) + half);
      return { left: `${left}%`, width: `${Math.max(1, right - left)}%` };
    };
    const step = Math.ceil(n / 10);
    return {
      ticks: shown.map((r, i) => ({ x: `${(i / Math.max(1, n - 1)) * 100}%`, label: first(r.label), labelled: i % step === 0 || i === n - 1 })),
      band: span(min, max),
      overlays: overlays.map((o) => ({ ...o, ...span(o.from, o.to) })),
      pin: here !== undefined ? `${at(here)}%` : undefined,
      inside: here !== undefined && min <= here && here <= max,
      declaredText: (() => {
        const a = releases.find(([f]) => Math.floor(f) === min)?.[1], b = releases.find(([f]) => Math.floor(f) === max)?.[1];
        const range = min === max ? `format ${min}` : `formats ${min} to ${max}`;
        return a && b ? `${first(a) === last(b) ? first(a) : `${first(a)} to ${last(b)}`}, ${range}` : range;
      })(),
      here,
      mc,
    };
  });
  return (
    <Show when={model()}>
      {(m) => (
        <figure class="pv-ruler" data-level={props.verdict.level} aria-label={`Declared ${m().declaredText}`}>
          <div class="pv-ruler-track" style={{ '--pv-rows': m().overlays.length }}>
            <span class="pv-ruler-band" data-inside={m().inside ? '' : undefined} style={m().band} />
            <For each={m().overlays}>
              {(o, i) => <span class="pv-ruler-overlay" data-active={o.active ? '' : undefined} title={`${o.label}: formats ${o.from}${o.to !== o.from ? ` to ${o.to}` : ''}${o.active ? ', applies here' : ''}`} style={{ left: o.left, width: o.width, '--pv-row': i() }} />}
            </For>
            <For each={m().ticks}>{(tick) => <span class="pv-ruler-tick" style={{ left: tick.x }}><Show when={tick.labelled}><span>{tick.label}</span></Show></span>}</For>
            <Show when={m().pin}>{(x) => <span class="pv-ruler-pin" style={{ left: x() }}><span>{m().mc}</span></span>}</Show>
          </div>
          <figcaption class="pv-ruler-key">
            <span><i class="pv-key-band" data-inside={m().inside ? '' : undefined} />Pack declares {m().declaredText}</span>
            <Show when={m().here !== undefined}><span><i class="pv-key-pin" />This instance, {m().mc} (format {m().here})</span></Show>
            <Show when={m().overlays.length}><span><i class="pv-key-overlay" />{m().overlays.length} overlay{m().overlays.length === 1 ? '' : 's'}, {m().overlays.filter((o) => o.active).length} apply here</span></Show>
          </figcaption>
        </figure>
      )}
    </Show>
  );
}
