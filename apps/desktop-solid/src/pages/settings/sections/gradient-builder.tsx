import { SegmentedControl, Slider } from '@vesta/ui';
import { For, Show, createSignal, createUniqueId } from 'solid-js';

import { mix } from '../../../features/settings/theme-colors';
import {
  DEFAULT_ANGLE, MAX_STOPS, backgroundImage, clampDot, colourAtDot, dotAt, dotHue, dotStrength, harmonies, harmonise,
  moveStop, settleStop, startingBackground, wheelDot, wheelSpectrum, type Harmony, type ThemeBackground, type WheelDot,
} from '../../../features/settings/theme-gradient';
import { t } from '../../../localization';
import './gradient-builder.css';

/** What a change sets: the background (null removes it) and, with one colour, the frame itself. */
export interface BackgroundChange {
  background?: ThemeBackground | null;
  frame?: string;
}

/** How far a press must travel before it is a drag and not a click. */
const DRAG_THRESHOLD = 6;
const HUE_STEP = 5;
const STRENGTH_STEP = 0.05;

/**
 * The background of a theme as one model: one to three colours on a colour wheel, in the spirit
 * of Arc and Zen. One colour is the frame itself, so there is no separate flat background; two or
 * three make a gradient. A dot's angle is its hue and its distance from the centre how colourful
 * it is. Lightness never comes from the wheel (theme-gradient.ts), so every position stays
 * readable. A harmony keeps the dots turning together. The colours can be dragged into a new order
 * in the row beside the wheel, or moved with Alt and an arrow key. One background serves both
 * colour modes: the page shows it as it looks in the current mode. Changes are live while
 * dragging; the commit saves (the page makes a "My ..." copy first).
 */
export function GradientBuilder(props: {
  background: ThemeBackground | undefined;
  frame: string;
  accent: string;
  disabled: boolean;
  onChange: (next: BackgroundChange, commit: boolean) => void;
}) {
  const hintId = createUniqueId();
  const [selected, setSelected] = createSignal(0, { name: 'wheelSelectedStop' });
  const [held, setHeld] = createSignal<number | undefined>(undefined, { name: 'wheelHeldDot' });
  const [dragging, setDragging] = createSignal<{ index: number; offset: number; target: number } | undefined>(undefined, { name: 'gradientDragStop' });
  const [status, setStatus] = createSignal('', { name: 'gradientStatus' });
  const harmony = (): Harmony => props.background?.harmony ?? 'free';
  /** One colour (no gradient) is the frame. */
  const stops = () => (props.background && props.background.stops.length > 1 ? props.background.stops : [props.frame]);
  const solid = () => stops().length === 1;
  const dots = () => stops().map((stop) => wheelDot(stop, props.frame));
  const active = () => Math.min(selected(), stops().length - 1);
  const nameAt = (index: number) => {
    if (solid()) return t('prefs.appearance.paint-frame');
    const names = stops().length === 3 ? ['start', 'middle', 'end'] : ['start', 'end'];
    return t(`prefs.appearance.gradient-${(names[index] ?? 'end') as 'start' | 'middle' | 'end'}`);
  };
  let row: HTMLElement | undefined;
  const dotEls: HTMLElement[] = [];

  const gradient = (patch: Partial<ThemeBackground>, commit = true) => {
    const current = props.background && props.background.stops.length > 1 ? props.background : startingBackground(props.frame, props.accent);
    props.onChange({ background: { ...current, ...patch } }, commit);
  };

  /** Move a dot: the frame itself with one colour, otherwise a stop (moveStop keeps a harmony). */
  const moveDot = (index: number, dot: WheelDot, commit: boolean) => {
    if (solid()) {
      props.onChange({ frame: colourAtDot(props.frame, dot, props.frame, true), ...(props.background ? { background: null } : {}) }, commit);
      return;
    }
    gradient({ stops: moveStop(stops(), index, dot, harmony(), props.frame) }, commit);
  };

  const setHarmony = (value: Harmony) => {
    const current = stops();
    gradient({ harmony: value, stops: harmonise(current[0]!, current.length, value, props.frame, current) });
  };

  const focusDot = (index: number) => requestAnimationFrame(() => dotEls[index]?.focus());

  const add = () => {
    if (props.disabled || stops().length >= MAX_STOPS) return;
    if (solid()) {
      props.onChange({ background: startingBackground(props.frame, props.accent) }, true);
      setSelected(1);
    } else {
      const [first, last] = [stops()[0]!, stops().at(-1)!];
      const next = harmony() === 'free'
        ? [first, settleStop(mix(first, last, 0.5), props.frame), last]
        : harmonise(first, 3, harmony(), props.frame);
      gradient({ stops: next });
      setSelected(1);
    }
    focusDot(active());
  };

  /** Remove the chosen colour. With one left it becomes the frame, so the look stays put. */
  const remove = (index = active()) => {
    if (props.disabled || solid()) return;
    const rest = stops().filter((_, at) => at !== index);
    if (rest.length === 1) props.onChange({ background: null, frame: rest[0]! }, true);
    else gradient({ stops: harmony() === 'free' ? rest : harmonise(rest[0]!, rest.length, harmony(), props.frame) });
    setSelected(Math.max(0, index - 1));
    focusDot(Math.max(0, index - 1));
  };

  // Pointer on the wheel: grab a dot, or press the empty wheel to bring the chosen dot there.
  let grab = { index: 0, dx: 0, dy: 0 };
  const pointAt = (event: PointerEvent, element: HTMLElement): WheelDot => {
    const box = element.getBoundingClientRect();
    const radius = box.width / 2;
    if (radius <= 0) return { x: 0, y: 0 };
    return { x: (event.clientX - box.left - radius) / radius, y: (event.clientY - box.top - radius) / radius };
  };
  const onDiscDown = (event: PointerEvent & { currentTarget: HTMLElement }) => {
    if (props.disabled || event.button !== 0) return;
    event.preventDefault();
    const point = pointAt(event, event.currentTarget);
    const hit = (event.target as HTMLElement).closest<HTMLElement>('[data-vesta="gradient-wheel-dot"]');
    const index = hit ? Number(hit.dataset.index) : active();
    const dot = dots()[index]!;
    grab = hit ? { index, dx: dot.x - point.x, dy: dot.y - point.y } : { index, dx: 0, dy: 0 };
    event.currentTarget.setPointerCapture(event.pointerId);
    setSelected(index);
    setHeld(index);
    dotEls[index]?.focus();
    if (!hit) moveDot(index, point, false);
  };
  const onDiscMove = (event: PointerEvent & { currentTarget: HTMLElement }) => {
    if (held() === undefined || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const point = pointAt(event, event.currentTarget);
    moveDot(grab.index, { x: point.x + grab.dx, y: point.y + grab.dy }, false);
  };
  const onDiscUp = (event: PointerEvent & { currentTarget: HTMLElement }) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    event.currentTarget.releasePointerCapture(event.pointerId);
    if (held() === undefined) return;
    const point = pointAt(event, event.currentTarget);
    setHeld(undefined);
    moveDot(grab.index, { x: point.x + grab.dx, y: point.y + grab.dy }, true);
  };

  // Keys on a dot: Left and Right turn its hue, Up and Down change how colourful it is.
  let keyMoved = false;
  const onDotKey = (index: number, event: KeyboardEvent) => {
    if (props.disabled) return;
    if (event.key === '+' || event.key === '=') { event.preventDefault(); add(); return; }
    if (event.key === '-' || event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); remove(index); return; }
    const dot = dots()[index]!;
    const turn = event.shiftKey ? HUE_STEP * 3 : HUE_STEP;
    const lift = event.shiftKey ? STRENGTH_STEP * 3 : STRENGTH_STEP;
    const hue = dotHue(dot);
    const strength = dotStrength(dot);
    const next = event.key === 'ArrowRight' ? dotAt(hue + turn, strength)
      : event.key === 'ArrowLeft' ? dotAt(hue - turn, strength)
        : event.key === 'ArrowUp' ? dotAt(hue, strength + lift)
          : event.key === 'ArrowDown' ? dotAt(hue, strength - lift)
            : event.key === 'Home' ? { x: 0, y: 0 }
              : undefined;
    if (!next) return;
    event.preventDefault();
    keyMoved = true;
    setSelected(index);
    moveDot(index, next, false);
  };
  const onDotKeyUp = (index: number) => {
    if (!keyMoved) return;
    keyMoved = false;
    moveDot(index, dots()[index]!, true);
  };

  /** Put a colour in a new place. A chosen order is the person's own, so the harmony lets go. */
  const move = (from: number, to: number) => {
    const current = stops();
    if (to < 0 || to >= current.length || to === from) return false;
    const next = [...current];
    const [stop] = next.splice(from, 1);
    next.splice(to, 0, stop!);
    gradient({ stops: next, harmony: 'free' });
    setSelected(to);
    setStatus(t('prefs.appearance.gradient-moved', { name: nameAt(to) }));
    return true;
  };

  const chips = () => Array.from(row?.querySelectorAll<HTMLElement>('[data-vesta="gradient-builder-stop"]') ?? []);
  /** Where a chip dragged to this x would land: the slot whose centre it is nearest. */
  const slotAt = (x: number) => {
    const centres = chips().map((chip) => { const box = chip.getBoundingClientRect(); return box.left + box.width / 2; });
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
      // The press was a drag: swallow the click that would choose the colour.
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
    if (move(index, index + step)) requestAnimationFrame(() => chips()[index + step]?.focus());
  };

  /** Where the dragged chip's neighbours slide to make room, in slot widths. */
  const shift = (index: number) => {
    const drag = dragging();
    if (!drag || index === drag.index) return 0;
    if (drag.index < index && index <= drag.target) return -1;
    if (drag.target <= index && index < drag.index) return 1;
    return 0;
  };

  const linkPoints = () => dots().map((dot) => `${dot.x.toFixed(3)},${dot.y.toFixed(3)}`).join(' ');

  return (
    <div data-vesta="gradient-builder" data-stops={stops().length} data-disabled={props.disabled ? '' : undefined}>
      <div data-vesta="gradient-builder-head">
        <span aria-hidden="true">{t('prefs.appearance.background')}</span>
      </div>
      <div data-vesta="gradient-builder-body">
        <div data-vesta="gradient-wheel" role="group" aria-label={t('prefs.appearance.wheel')} aria-describedby={hintId}>
          <div
            data-vesta="gradient-wheel-disc"
            style={{ '--wheel-spectrum': wheelSpectrum(props.frame).spectrum, '--wheel-centre': wheelSpectrum(props.frame).centre }}
            onPointerDown={onDiscDown}
            onPointerMove={onDiscMove}
            onPointerUp={onDiscUp}
            onPointerCancel={onDiscUp}
            onLostPointerCapture={() => setHeld(undefined)}
          >
            <Show when={dots().length > 1}>
              <svg data-vesta="gradient-wheel-links" viewBox="-1 -1 2 2" aria-hidden="true">
                <polyline points={linkPoints()} />
              </svg>
            </Show>
            <For each={dots()} keyed={false}>
              {(dot, index) => (
                <span
                  ref={(element) => { dotEls[index] = element; }}
                  data-vesta="gradient-wheel-dot"
                  data-index={index}
                  data-main={index === 0 ? '' : undefined}
                  data-selected={active() === index ? '' : undefined}
                  data-held={held() === index ? '' : undefined}
                  role="slider"
                  tabindex={props.disabled ? undefined : 0}
                  aria-label={nameAt(index)}
                  aria-valuemin={0}
                  aria-valuemax={359}
                  aria-valuenow={Math.round(dotHue(dot()))}
                  aria-valuetext={stops()[index]}
                  aria-disabled={props.disabled ? 'true' : undefined}
                  style={{
                    left: `${50 + clampDot(dot()).x * 50}%`,
                    top: `${50 + clampDot(dot()).y * 50}%`,
                    '--wheel-dot': stops()[index]!,
                  }}
                  onFocus={() => setSelected(index)}
                  onKeyDown={(event) => onDotKey(index, event)}
                  onKeyUp={() => onDotKeyUp(index)}
                />
              )}
            </For>
          </div>
          <span data-vesta="gradient-builder-status" id={hintId}>{t('prefs.appearance.wheel-hint')}</span>
        </div>

        <div data-vesta="gradient-builder-side">
          <Show when={!solid()}>
            <span data-vesta="gradient-builder-strip" aria-hidden="true"
              style={{ 'background-image': backgroundImage({ stops: stops(), angle: 90 }) }} />
          </Show>
          <div
            ref={(element) => { row = element; }}
            data-vesta="gradient-builder-stops"
            data-dragging={dragging() ? '' : undefined}
            role="group"
            aria-label={t('prefs.appearance.gradient-colours')}
          >
            <For each={stops()} keyed={false}>
              {(stop, index) => (
                <button
                  type="button"
                  data-vesta="gradient-builder-stop"
                  data-lifted={dragging()?.index === index ? '' : undefined}
                  aria-pressed={active() === index ? 'true' : 'false'}
                  aria-label={nameAt(index)}
                  aria-keyshortcuts={solid() ? undefined : 'Alt+ArrowLeft Alt+ArrowRight'}
                  disabled={props.disabled}
                  style={{
                    '--stop-offset': dragging()?.index === index ? `${dragging()!.offset}px` : '0px',
                    '--stop-shift': String(shift(index)),
                    '--stop-colour': stop(),
                  }}
                  onPointerDown={(event) => startDrag(index, event)}
                  onKeyDown={(event) => keyMove(index, event)}
                  onClick={() => { setSelected(index); focusDot(index); }}
                >
                  <span data-vesta="gradient-builder-swatch" aria-hidden="true" />
                  <span data-vesta="gradient-builder-slot-label" aria-hidden="true">{nameAt(index)}</span>
                </button>
              )}
            </For>
            <Show when={stops().length < MAX_STOPS}>
              <button type="button" data-vesta="gradient-builder-slot" data-action="add" disabled={props.disabled}
                aria-label={t('prefs.appearance.gradient-add')} onClick={add}>
                <span data-vesta="gradient-builder-slot-well" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 6v12M6 12h12" /></svg>
                </span>
                <span data-vesta="gradient-builder-slot-label" aria-hidden="true">{t('prefs.appearance.gradient-add-short')}</span>
              </button>
            </Show>
            <Show when={!solid()}>
              <button type="button" data-vesta="gradient-builder-slot" data-action="remove" disabled={props.disabled}
                aria-label={`${t('prefs.appearance.gradient-remove')}: ${nameAt(active())}`} onClick={() => remove()}>
                <span data-vesta="gradient-builder-slot-well" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 12h12" /></svg>
                </span>
                <span data-vesta="gradient-builder-slot-label" aria-hidden="true">{t('prefs.appearance.gradient-remove-short')}</span>
              </button>
            </Show>
            <span data-vesta="gradient-builder-status" role="status">{status()}</span>
          </div>
          <Show when={!solid()}>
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
                value={[props.background?.angle ?? DEFAULT_ANGLE]}
                onChange={([value]) => gradient({ angle: value }, false)}
                onChangeEnd={([value]) => gradient({ angle: value })}
              />
              <output>{`${props.background?.angle ?? DEFAULT_ANGLE}°`}</output>
            </div>
          </Show>
        </div>
      </div>
    </div>
  );
}
