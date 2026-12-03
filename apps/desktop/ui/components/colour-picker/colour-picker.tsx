import type { JSX } from '@solidjs/web';
import { children, createMemo, createSignal, createUniqueId, For, Show } from 'solid-js';
import { Button } from '../button/button';
import type { Placement } from '../overlay/types';
import { Popover } from '../popover/popover';
import { TextField } from '../text-field/text-field';
import {
  clamp,
  clampHsv,
  type Hsv,
  hsvToHex,
  hueToHex,
  normaliseHex,
  parseHex,
  rgbToHsv,
} from './colour-math';
import './colour-picker.css';

/** A preset swatch: a hex string, or a hex with a name for screen readers. */
export type ColourPickerPreset = string | { value: string; label: string };

export interface ColourPickerProps {
  /** Current colour as `#RRGGBB` (`#RGB` is accepted). Controlled. */
  value: string;
  /** Fires live while dragging, typing a valid hex or pressing arrow keys. */
  onChange?: (hex: string) => void;
  /** Fires when an edit is finished: pointer release, key release, Enter, or a preset. */
  onCommit?: (hex: string) => void;
  /** Visible name under the well, and the start of its accessible name. */
  label: string;
  presets?: ColourPickerPreset[];
  /** One line of help at the foot of the popover. */
  helper?: JSX.Element;
  /** Shows a Reset button. The host sets the new value. */
  onReset?: () => void;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  placement?: Placement;
  disabled?: boolean;
  /** Localized strings. English defaults are fallbacks only. */
  resetLabel?: string;
  hexLabel?: string;
  shadeLabel?: string;
  hueLabel?: string;
  /** Formats the shade square's value for screen readers. */
  getShadeText?: (saturation: number, brightness: number) => string;
  class?: string;
  style?: JSX.CSSProperties;
}

const ARROWS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']);
const HUE_MAX = 359;

const presetValue = (preset: ColourPickerPreset) => (typeof preset === 'string' ? preset : preset.value);
const presetLabel = (preset: ColourPickerPreset) =>
  typeof preset === 'string' ? (normaliseHex(preset) ?? preset) : preset.label;
const percent = (n: number) => Math.round(n * 100);

/**
 * Colour well with a shade square, hue strip, preset swatches and a hex field.
 * Controlled: the host owns `value`. A local draft keeps the hue the user chose
 * while the colour passes through greys, where hex alone cannot hold it.
 */
export function ColourPicker(props: ColourPickerProps) {
  const helper = children(() => props.helper);
  const helperId = createUniqueId();

  const [draft, setDraft] = createSignal<Hsv | undefined>(undefined, { name: 'colour-picker-draft' });
  const [dragging, setDragging] = createSignal(false, { name: 'colour-picker-dragging' });
  const [hexText, setHexText] = createSignal<string | undefined>(undefined, { name: 'colour-picker-hex-text' });

  const hsv = createMemo(
    () => {
      const d = draft();
      if (d && dragging()) return d;
      const rgb = parseHex(props.value);
      if (!rgb) return d ?? { h: 0, s: 0, v: 0 };
      if (d && hsvToHex(d) === hsvToHex(rgbToHsv(rgb, d.h))) return d;
      return rgbToHsv(rgb, d?.h ?? 0);
    },
    { name: 'colour-picker-hsv' },
  );
  const hex = createMemo(() => (dragging() ? hsvToHex(hsv()) : (normaliseHex(props.value) ?? hsvToHex(hsv()))), {
    name: 'colour-picker-hex',
  });
  /** What the well shows: nothing for an unset or invalid value until the user picks one. */
  const shown = () => (dragging() || draft() || parseHex(props.value) ? hex() : undefined);

  let lastSent: string | undefined;
  const emit = (next: Hsv, commit: boolean) => {
    const clean = clampHsv(next);
    setDraft(clean);
    const out = hsvToHex(clean);
    if (out !== lastSent) {
      lastSent = out;
      props.onChange?.(out);
    }
    if (commit) props.onCommit?.(out);
  };
  const commitCurrent = () => props.onCommit?.(hex());

  // Shared pointer handling for the square and the strip.
  const pointerHandlers = (read: (e: PointerEvent, rect: DOMRect) => Hsv) => {
    const at = (e: PointerEvent & { currentTarget: HTMLElement }) => read(e, e.currentTarget.getBoundingClientRect());
    return {
      onPointerDown: (e: PointerEvent & { currentTarget: HTMLElement }) => {
        if (props.disabled || e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        e.currentTarget.focus();
        lastSent = hex();
        setDragging(true);
        emit(at(e), false);
      },
      onPointerMove: (e: PointerEvent & { currentTarget: HTMLElement }) => {
        if (!dragging() || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        emit(at(e), false);
      },
      onPointerUp: (e: PointerEvent & { currentTarget: HTMLElement }) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        e.currentTarget.releasePointerCapture(e.pointerId);
        if (!dragging()) return;
        const final = at(e);
        setDragging(false);
        emit(final, true);
      },
      onLostPointerCapture: () => {
        if (!dragging()) return;
        setDragging(false);
        commitCurrent();
      },
    };
  };

  const shadeAt = (e: PointerEvent, rect: DOMRect): Hsv => ({
    h: hsv().h,
    s: rect.width > 0 ? clamp((e.clientX - rect.left) / rect.width, 0, 1) : hsv().s,
    v: rect.height > 0 ? 1 - clamp((e.clientY - rect.top) / rect.height, 0, 1) : hsv().v,
  });
  const hueAt = (e: PointerEvent, rect: DOMRect): Hsv => ({
    ...hsv(),
    h: rect.width > 0 ? clamp((e.clientX - rect.left) / rect.width, 0, 1) * HUE_MAX : hsv().h,
  });

  // Keys change live; the release commits, so holding an arrow does not commit every repeat.
  let keyChanged = false;
  const keyUp = (e: KeyboardEvent) => {
    if (keyChanged && ARROWS.has(e.key)) {
      keyChanged = false;
      commitCurrent();
    }
  };
  const shadeKey = (e: KeyboardEvent) => {
    if (props.disabled) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      commitCurrent();
      return;
    }
    const step = e.shiftKey ? 0.1 : 0.01;
    const { h, s, v } = hsv();
    let next: Hsv | undefined;
    if (e.key === 'ArrowLeft') next = { h, s: s - step, v };
    else if (e.key === 'ArrowRight') next = { h, s: s + step, v };
    else if (e.key === 'ArrowUp') next = { h, s, v: v + step };
    else if (e.key === 'ArrowDown') next = { h, s, v: v - step };
    else if (e.key === 'Home') next = { h, s: 0, v };
    else if (e.key === 'End') next = { h, s: 1, v };
    else if (e.key === 'PageUp') next = { h, s, v: 1 };
    else if (e.key === 'PageDown') next = { h, s, v: 0 };
    if (!next) return;
    e.preventDefault();
    keyChanged = true;
    emit(next, false);
  };
  const hueKey = (e: KeyboardEvent) => {
    if (props.disabled) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      commitCurrent();
      return;
    }
    const step = e.shiftKey ? 10 : 1;
    const current = hsv();
    let h: number | undefined;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') h = current.h - step;
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') h = current.h + step;
    else if (e.key === 'Home') h = 0;
    else if (e.key === 'End') h = HUE_MAX;
    else if (e.key === 'PageDown') h = current.h - 30;
    else if (e.key === 'PageUp') h = current.h + 30;
    if (h === undefined) return;
    e.preventDefault();
    keyChanged = true;
    emit({ ...current, h: clamp(h, 0, HUE_MAX) }, false);
  };

  // Hex field: live while the text is a valid colour, commit on Enter or leaving the field.
  const hexValid = () => {
    const text = hexText();
    return text === undefined || normaliseHex(text) != null;
  };
  const onHexInput = (text: string) => {
    setHexText(text);
    const next = normaliseHex(text);
    if (!next || next === hex()) return;
    const rgb = parseHex(next)!;
    lastSent = next;
    setDraft(rgbToHsv(rgb, hsv().h));
    props.onChange?.(next);
  };
  const finishHex = (commit: boolean) => {
    const text = hexText();
    setHexText(undefined);
    if (commit && text !== undefined && normaliseHex(text)) commitCurrent();
  };

  const isCurrent = (preset: ColourPickerPreset) => normaliseHex(presetValue(preset)) === hex();
  const pickPreset = (preset: ColourPickerPreset) => {
    const rgb = parseHex(presetValue(preset));
    if (!rgb) return;
    emit(rgbToHsv(rgb, hsv().h), true);
  };

  const shadeText = () =>
    props.getShadeText?.(hsv().s, hsv().v) ?? `Saturation ${percent(hsv().s)}%, brightness ${percent(hsv().v)}%`;

  return (
    <Popover
      open={props.open}
      defaultOpen={props.defaultOpen}
      onOpenChange={props.onOpenChange}
      placement={props.placement ?? 'bottom-start'}
      class="ui-colour-picker-popover"
      title={props.label}
      trigger={(triggerProps) => (
        <button
          {...triggerProps}
          type="button"
          data-vesta="colour-picker-trigger"
          data-disabled={props.disabled ? '' : undefined}
          disabled={props.disabled}
          aria-label={shown() ? `${props.label}, ${shown()}` : props.label}
          class={props.class}
          style={props.style}
        >
          <span
            data-vesta="colour-picker-well"
            data-empty={shown() ? undefined : ''}
            aria-hidden="true"
            style={{ '--colour-picker-value': shown() ?? 'transparent' }}
          />
          <span data-vesta="colour-picker-label" aria-hidden="true">
            {props.label}
          </span>
        </button>
      )}
    >
      <div
        data-vesta="colour-picker-shade"
        role="slider"
        tabindex={props.disabled ? undefined : 0}
        aria-label={props.shadeLabel ?? 'Shade'}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent(hsv().s)}
        aria-valuetext={shadeText()}
        aria-describedby={helper() ? helperId : undefined}
        aria-disabled={props.disabled ? 'true' : undefined}
        data-dragging={dragging() ? '' : undefined}
        style={{ '--colour-picker-hue': hueToHex(hsv().h), '--colour-picker-value': hsvToHex(hsv()) }}
        onKeyDown={shadeKey}
        onKeyUp={keyUp}
        {...pointerHandlers(shadeAt)}
      >
        <span
          data-vesta="colour-picker-shade-handle"
          aria-hidden="true"
          style={{ left: `${hsv().s * 100}%`, top: `${(1 - hsv().v) * 100}%` }}
        />
      </div>
      <div
        data-vesta="colour-picker-hue"
        role="slider"
        tabindex={props.disabled ? undefined : 0}
        aria-label={props.hueLabel ?? 'Hue'}
        aria-orientation="horizontal"
        aria-valuemin={0}
        aria-valuemax={HUE_MAX}
        aria-valuenow={Math.round(hsv().h)}
        aria-valuetext={`${Math.round(hsv().h)}°`}
        aria-disabled={props.disabled ? 'true' : undefined}
        style={{ '--colour-picker-hue': hueToHex(hsv().h) }}
        onKeyDown={hueKey}
        onKeyUp={keyUp}
        {...pointerHandlers(hueAt)}
      >
        <span
          data-vesta="colour-picker-hue-handle"
          aria-hidden="true"
          style={{ left: `${(hsv().h / HUE_MAX) * 100}%` }}
        />
      </div>
      <Show when={props.presets?.length}>
        <div data-vesta="colour-picker-presets">
          <For each={props.presets ?? []}>
            {(preset) => (
              <button
                type="button"
                data-vesta="colour-picker-preset"
                aria-label={presetLabel(preset)}
                aria-pressed={isCurrent(preset) ? 'true' : 'false'}
                disabled={props.disabled}
                style={{ '--colour-picker-value': normaliseHex(presetValue(preset)) ?? 'transparent' }}
                onClick={() => pickPreset(preset)}
              />
            )}
          </For>
        </div>
      </Show>
      <div data-vesta="colour-picker-row">
        <div data-vesta="colour-picker-hex">
          <TextField
            size="sm"
            aria-label={props.hexLabel ?? 'Hex'}
            value={hexText() ?? hex()}
            onChange={onHexInput}
            disabled={props.disabled}
            maxlength={7}
            spellcheck={false}
            autocomplete="off"
            aria-invalid={hexValid() ? undefined : 'true'}
            data-invalid={hexValid() ? undefined : ''}
            onKeyDown={(e: KeyboardEvent) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                finishHex(true);
              }
            }}
            onBlur={() => finishHex(true)}
          />
        </div>
        <Show when={props.onReset}>
          <Button size="sm" variant="ghost" disabled={props.disabled} onClick={() => props.onReset?.()}>
            {props.resetLabel ?? 'Reset'}
          </Button>
        </Show>
      </div>
      <Show when={helper()}>
        <p data-vesta="colour-picker-helper" id={helperId}>
          {helper()}
        </p>
      </Show>
    </Popover>
  );
}
