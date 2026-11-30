import { ColourPicker, SegmentedControl, Slider } from '@vesta/ui';
import { For, Show, createSignal } from 'solid-js';

import {
  DEFAULT_ANGLE, MAX_STOPS, backgroundImage, harmonies, harmonise, settleStop, startingBackground,
  type Harmony, type ThemeBackground,
} from '../../../features/settings/theme-gradient';
import { mix } from '../../../features/settings/theme-colors';
import { t } from '../../../localization';
import './gradient-builder.css';

type StopName = 'start' | 'middle' | 'end';

/** How far a press must travel before it is a drag and not a click that opens the well. */
const DRAG_THRESHOLD = 6;

/**
 * The background of a hand-made theme: flat, or a gradient of two or three colours. The first
 * colour leads. A harmony makes the others follow it round the colour circle, and every colour
 * is kept close to the frame's lightness so sidebar and titlebar text stays readable.
 * Colours can be dragged into a new order, or moved with Alt and an arrow key. One gradient
 * serves both colour modes: the page shows it as it looks in the current mode (theme-gradient.ts).
 * Changes are live while dragging; the commit saves (the page makes a "My ..." copy first).
 */
export function GradientBuilder(props: {
  background: ThemeBackground | undefined;
  frame: string;
  accent: string;
  disabled: boolean;
  onChange: (next: ThemeBackground | undefined, commit: boolean) => void;
}) {
  const [open, setOpen] = createSignal<number | undefined>(undefined, { name: 'gradientOpenStop' });
  const [dragging, setDragging] = createSignal<{ index: number; offset: number; target: number } | undefined>(undefined, { name: 'gradientDragStop' });
  const [status, setStatus] = createSignal('', { name: 'gradientStatus' });
  const harmony = (): Harmony => props.background?.harmony ?? 'free';
  const stops = () => props.background?.stops ?? [];
  const names = (): StopName[] => (stops().length === 3 ? ['start', 'middle', 'end'] : ['start', 'end']);
  const nameAt = (index: number) => t(`prefs.appearance.gradient-${names()[index] ?? 'end'}`);
  let row: HTMLElement | undefined;

  const change = (patch: Partial<ThemeBackground>, commit = true) => {
    const current = props.background ?? startingBackground(props.frame, props.accent);
    props.onChange({ ...current, ...patch }, commit);
  };

  /** A picked colour is settled against the frame. The lead re-derives its followers. */
  const pick = (index: number, hex: string, commit: boolean) => {
    const current = stops();
    if (index === 0 && harmony() !== 'free') {
      change({ stops: harmonise(hex, current.length, harmony(), props.frame, current) }, commit);
      return;
    }
    // Picking a follower by hand frees the colours from the harmony.
    const next = current.map((stop, at) => (at === index ? settleStop(hex, props.frame) : stop));
    change({ stops: next, ...(index > 0 ? { harmony: 'free' as const } : {}) }, commit);
  };

  const setHarmony = (value: Harmony) => {
    const current = stops();
    change({ harmony: value, stops: harmonise(current[0] ?? props.accent, current.length, value, props.frame, current) });
  };

  const addMiddle = () => {
    const [first, last] = [stops()[0]!, stops().at(-1)!];
    const next = harmony() === 'free'
      ? [first, settleStop(mix(first, last, 0.5), props.frame), last]
      : harmonise(first, 3, harmony(), props.frame);
    change({ stops: next });
  };

  const removeMiddle = () => change({ stops: [stops()[0]!, stops()[2]!] });

  const wells = () => Array.from(row?.querySelectorAll<HTMLElement>('[data-vesta="gradient-builder-stop"]') ?? []);
  const focusStop = (index: number) =>
    requestAnimationFrame(() => wells()[index]?.querySelector<HTMLElement>('[data-vesta="colour-picker-trigger"]')?.focus());

  /** Put a colour in a new place. A chosen order is the person's own, so the harmony lets go. */
  const move = (from: number, to: number) => {
    const current = stops();
    if (to < 0 || to >= current.length || to === from) return false;
    const next = [...current];
    const [stop] = next.splice(from, 1);
    next.splice(to, 0, stop!);
    change({ stops: next, harmony: 'free' });
    setStatus(t('prefs.appearance.gradient-moved', { name: nameAt(to) }));
    return true;
  };

  /** Where a stop dragged to this x would land: the slot whose centre it is nearest. */
  const slotAt = (x: number) => {
    const centres = wells().map((well) => { const box = well.getBoundingClientRect(); return box.left + box.width / 2; });
    let best = 0;
    for (let index = 1; index < centres.length; index += 1)
      if (Math.abs(centres[index]! - x) < Math.abs(centres[best]! - x)) best = index;
    return best;
  };

  const startDrag = (index: number, event: PointerEvent & { currentTarget: HTMLElement }) => {
    if (props.disabled || event.button !== 0 || stops().length < 2) return;
    const element = event.currentTarget;
    const startX = event.clientX;
    const box = element.getBoundingClientRect();
    let moved = false;
    const onMove = (next: PointerEvent) => {
      const offset = next.clientX - startX;
      if (!moved && Math.abs(offset) < DRAG_THRESHOLD) return;
      if (!moved) {
        moved = true;
        element.setPointerCapture(event.pointerId);
        setOpen(undefined);
      }
      setDragging({ index, offset, target: slotAt(box.left + box.width / 2 + offset) });
    };
    const onEnd = () => {
      element.removeEventListener('pointermove', onMove);
      element.removeEventListener('pointerup', onEnd);
      element.removeEventListener('pointercancel', onEnd);
      const drag = dragging();
      setDragging(undefined);
      if (!moved) return;
      // The press was a drag: swallow the click that would open the well.
      const swallow = (click: MouseEvent) => { click.stopPropagation(); click.preventDefault(); };
      element.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => element.removeEventListener('click', swallow, { capture: true }));
      if (drag) move(drag.index, drag.target);
    };
    element.addEventListener('pointermove', onMove);
    element.addEventListener('pointerup', onEnd);
    element.addEventListener('pointercancel', onEnd);
  };

  const keyMove = (index: number, event: KeyboardEvent) => {
    if (!event.altKey || props.disabled || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
    const rtl = row ? getComputedStyle(row).direction === 'rtl' : false;
    const step = (event.key === 'ArrowRight') !== rtl ? 1 : -1;
    event.preventDefault();
    if (move(index, index + step)) focusStop(index + step);
  };

  /** Where the dragged stop's neighbours slide to make room, in slot widths. */
  const shift = (index: number) => {
    const drag = dragging();
    if (!drag || index === drag.index) return 0;
    if (drag.index < index && index <= drag.target) return -1;
    if (drag.target <= index && index < drag.index) return 1;
    return 0;
  };

  return (
    <div data-vesta="gradient-builder" data-on={props.background ? '' : undefined}>
      <div data-vesta="gradient-builder-head">
        <span aria-hidden="true">{t('prefs.appearance.background')}</span>
        <SegmentedControl
          size="sm"
          aria-label={t('prefs.appearance.background')}
          disabled={props.disabled}
          value={props.background ? 'gradient' : 'flat'}
          onChange={(value) => props.onChange(value === 'gradient' ? startingBackground(props.frame, props.accent) : undefined, true)}
          options={[
            { value: 'flat', label: t('prefs.appearance.background-flat') },
            { value: 'gradient', label: t('prefs.appearance.background-gradient') },
          ]}
        />
      </div>
      <Show when={props.background}>
        {(background) => (
          <>
            <span data-vesta="gradient-builder-strip" aria-hidden="true" style={{ 'background-image': backgroundImage({ ...background(), angle: 90 }) }} />
            <div
              ref={(element) => { row = element; }}
              data-vesta="gradient-builder-stops"
              data-dragging={dragging() ? '' : undefined}
              role="group"
              aria-label={t('prefs.appearance.gradient-colours')}
            >
              <For each={stops()}>
                {(stop, index) => (
                  <div
                    data-vesta="gradient-builder-stop"
                    data-lifted={dragging()?.index === index() ? '' : undefined}
                    aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
                    style={{
                      '--stop-offset': dragging()?.index === index() ? `${dragging()!.offset}px` : '0px',
                      '--stop-shift': String(shift(index())),
                    }}
                    onPointerDown={(event) => startDrag(index(), event)}
                    onKeyDown={(event) => keyMove(index(), event)}
                  >
                    <ColourPicker
                      label={nameAt(index())}
                      value={stop}
                      helper={t('prefs.appearance.gradient-help')}
                      disabled={props.disabled}
                      open={open() === index()}
                      onOpenChange={(value) => setOpen(value ? index() : undefined)}
                      onChange={(hex) => pick(index(), hex, false)}
                      onCommit={(hex) => pick(index(), hex, true)}
                      hexLabel={t('prefs.appearance.paint-hex')}
                      shadeLabel={t('prefs.appearance.paint-shade')}
                      hueLabel={t('prefs.appearance.paint-hue')}
                      placement="top"
                    />
                  </div>
                )}
              </For>
              {/* Add and remove look like the stops beside them: a round well with a caption. */}
              <Show
                when={stops().length < MAX_STOPS}
                fallback={
                  <button
                    type="button"
                    data-vesta="gradient-builder-slot"
                    data-action="remove"
                    disabled={props.disabled}
                    aria-label={t('prefs.appearance.gradient-remove')}
                    onClick={removeMiddle}
                  >
                    <span data-vesta="gradient-builder-slot-well" aria-hidden="true">
                      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 12h12" /></svg>
                    </span>
                    <span data-vesta="gradient-builder-slot-label" aria-hidden="true">{t('prefs.appearance.gradient-remove-short')}</span>
                  </button>
                }
              >
                <button
                  type="button"
                  data-vesta="gradient-builder-slot"
                  data-action="add"
                  disabled={props.disabled}
                  aria-label={t('prefs.appearance.gradient-add')}
                  onClick={addMiddle}
                >
                  <span data-vesta="gradient-builder-slot-well" aria-hidden="true">
                    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 6v12M6 12h12" /></svg>
                  </span>
                  <span data-vesta="gradient-builder-slot-label" aria-hidden="true">{t('prefs.appearance.gradient-add-short')}</span>
                </button>
              </Show>
              <span data-vesta="gradient-builder-status" role="status">{status()}</span>
            </div>
            <div data-vesta="gradient-builder-row">
              <span aria-hidden="true">{t('prefs.appearance.gradient-harmony')}</span>
              <SegmentedControl
                size="sm"
                fill
                aria-label={t('prefs.appearance.gradient-harmony')}
                disabled={props.disabled}
                value={harmony()}
                onChange={(value) => setHarmony(value as Harmony)}
                options={harmonies.map((value) => ({ value, label: t(`prefs.appearance.harmony-${value}`) }))}
              />
            </div>
            <div data-vesta="gradient-builder-row">
              <span aria-hidden="true">{t('prefs.appearance.gradient-angle')}</span>
              <Slider
                showValue={false}
                size="sm"
                aria-label={t('prefs.appearance.gradient-angle')}
                min={0}
                max={360}
                step={5}
                disabled={props.disabled}
                value={[background().angle ?? DEFAULT_ANGLE]}
                onChange={([value]) => change({ angle: value }, false)}
                onChangeEnd={([value]) => change({ angle: value })}
              />
              <output>{`${background().angle ?? DEFAULT_ANGLE}°`}</output>
            </div>
          </>
        )}
      </Show>
    </div>
  );
}
