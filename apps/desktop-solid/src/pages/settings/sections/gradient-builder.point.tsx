import { SegmentedControl, Slider } from '@vesta/ui';
import { For, Show, createMemo, createSignal } from 'solid-js';

import { SettingRow } from '../../../components/setting-row';
import { fromOklch, toOklch } from '../../../features/settings/theme-colors';
import {
  MAX_SPREAD, hueTrack, mapLightness, pointStops, readPoint, type BackgroundPoint,
} from '../../../features/settings/theme-gradient';
import { t } from '../../../localization';
import type { EditorProps } from './gradient-builder';

const HUE_STEP = 5;
const STRENGTH_STEP = 0.05;

/**
 * Point: one handle on a field of colour. Across is the hue, up is how colourful. The handle
 * makes the whole background: how many colours and how far apart they sit are two plain
 * controls under it. So there is never a colour to find and remove: fewer colours is one choice.
 */
export function PointEditor(props: EditorProps) {
  const accentHue = () => toOklch(props.accent)[2];
  const read = createMemo(() => readPoint(props.stops, props.frame, accentHue()), { name: 'backgroundPointRead' });
  /** The point while it is being dragged, so the handle follows the pointer exactly. */
  const [moving, setMoving] = createSignal<BackgroundPoint | undefined>(undefined, { name: 'backgroundPointMoving' });
  /** One colour has no spread, so the last one is kept for when more come back. */
  const [lastSpread, setLastSpread] = createSignal(60, { name: 'backgroundPointSpread' });
  /**
   * The point that made the stops on screen. Reading a point back from stops is close but not
   * exact (colours outside the screen's range lose a little), so the handle would creep.
   */
  const [made, setMade] = createSignal<{ point: BackgroundPoint; stops: string } | undefined>(undefined, { name: 'backgroundPointMade' });
  const point = (): BackgroundPoint => {
    const live = moving();
    if (live) return live;
    const own = made();
    if (own && own.stops === props.stops.join()) return own.point;
    return { ...read(), spread: props.stops.length > 1 ? read().spread : lastSpread() };
  };
  const count = () => props.stops.length;

  const apply = (next: BackgroundPoint, total: number, commit: boolean) => {
    if (total > 1) setLastSpread(next.spread);
    const stops = pointStops(next, total, props.frame);
    setMade({ point: next, stops: stops.join() });
    props.set(stops, commit);
  };

  /** Hue across, grey rising from the bottom: a map, drawn bright enough to read on this frame. */
  const field = () => `linear-gradient(to top, ${fromOklch([mapLightness(props.frame), 0, 0])}, transparent), ${hueTrack(props.frame)}`;

  /** Where each colour of the background sits along the field, as hue markers. */
  const marks = () => props.stops.map((stop) => {
    const [, , hue] = toOklch(stop);
    return { hue, stop };
  });

  const at = (event: PointerEvent, element: HTMLElement): BackgroundPoint => {
    const box = element.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (event.clientX - box.left) / Math.max(1, box.width)));
    const y = Math.min(1, Math.max(0, (event.clientY - box.top) / Math.max(1, box.height)));
    return { hue: x * 359.9, strength: 1 - y, spread: point().spread };
  };
  const onDown = (event: PointerEvent & { currentTarget: HTMLElement }) => {
    if (props.disabled || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    handle?.focus();
    const next = at(event, event.currentTarget);
    setMoving(next);
    apply(next, count(), false);
  };
  const onMove = (event: PointerEvent & { currentTarget: HTMLElement }) => {
    if (!moving() || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const next = at(event, event.currentTarget);
    setMoving(next);
    apply(next, count(), false);
  };
  const onUp = (event: PointerEvent & { currentTarget: HTMLElement }) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    event.currentTarget.releasePointerCapture(event.pointerId);
    const next = moving();
    setMoving(undefined);
    if (next) apply(next, count(), true);
  };

  let handle: HTMLElement | undefined;
  let keyed = false;
  const onKey = (event: KeyboardEvent) => {
    if (props.disabled) return;
    const now = point();
    const turn = event.shiftKey ? HUE_STEP * 3 : HUE_STEP;
    const lift = event.shiftKey ? STRENGTH_STEP * 3 : STRENGTH_STEP;
    const next = event.key === 'ArrowRight' ? { ...now, hue: (now.hue + turn) % 360 }
      : event.key === 'ArrowLeft' ? { ...now, hue: (now.hue - turn + 360) % 360 }
        : event.key === 'ArrowUp' ? { ...now, strength: Math.min(1, now.strength + lift) }
          : event.key === 'ArrowDown' ? { ...now, strength: Math.max(0, now.strength - lift) }
            : undefined;
    if (!next) return;
    event.preventDefault();
    keyed = true;
    setMoving(next);
    apply(next, count(), false);
  };
  const onKeyUp = () => {
    if (!keyed) return;
    keyed = false;
    const next = moving();
    setMoving(undefined);
    if (next) apply(next, count(), true);
  };

  return (
    <>
      <div data-vesta="gradient-point">
        <div
          data-vesta="gradient-point-field"
          style={{ 'background-image': field() }}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onLostPointerCapture={() => setMoving(undefined)}
        >
          <For each={marks()} keyed={false}>
            {(mark) => (
              <span data-vesta="gradient-point-mark" aria-hidden="true"
                style={{ left: `${(mark().hue / 360) * 100}%`, top: `${(1 - point().strength) * 100}%`, '--mark-colour': mark().stop }} />
            )}
          </For>
          <span
            ref={(element) => { handle = element; }}
            data-vesta="gradient-point-handle"
            data-moving={moving() ? '' : undefined}
            role="slider"
            tabindex={props.disabled ? undefined : 0}
            aria-label={t('prefs.appearance.point')}
            aria-valuemin={0}
            aria-valuemax={359}
            aria-valuenow={Math.round(point().hue)}
            aria-valuetext={t('prefs.appearance.point-value', { value: Math.round(point().hue), percent: Math.round(point().strength * 100) })}
            aria-disabled={props.disabled ? 'true' : undefined}
            style={{ left: `${(point().hue / 360) * 100}%`, top: `${(1 - point().strength) * 100}%`, '--mark-colour': props.stops[Math.floor(props.stops.length / 2)]! }}
            onKeyDown={onKey}
            onKeyUp={onKeyUp}
          />
        </div>
        <span data-vesta="gradient-point-hint" aria-hidden="true">{t('prefs.appearance.point-hint')}</span>
      </div>
      <SettingRow label={t('prefs.appearance.gradient-count')}>
        <SegmentedControl
          size="sm"
          aria-label={t('prefs.appearance.gradient-count')}
          disabled={props.disabled}
          value={String(count())}
          onChange={(value) => apply(point(), Number(value), true)}
          options={[
            { value: '1', label: t('prefs.appearance.count-one') },
            { value: '2', label: t('prefs.appearance.count-two') },
            { value: '3', label: t('prefs.appearance.count-three') },
          ]}
        />
      </SettingRow>
      <Show when={count() > 1}>
        <SettingRow label={t('prefs.appearance.gradient-spread')}>
          <div data-vesta="gradient-builder-slider">
            <Slider
              showValue={false}
              size="sm"
              aria-label={t('prefs.appearance.gradient-spread')}
              min={0}
              max={MAX_SPREAD}
              step={5}
              disabled={props.disabled}
              value={[Math.round(point().spread / 5) * 5]}
              onChange={([value]) => apply({ ...point(), spread: value! }, count(), false)}
              onChangeEnd={([value]) => apply({ ...point(), spread: value! }, count(), true)}
            />
          </div>
        </SettingRow>
      </Show>
    </>
  );
}
