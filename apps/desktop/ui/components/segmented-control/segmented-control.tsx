import { SegmentedControl as KobalteSegmentedControl } from '@kobalte/core/segmented-control';
import type { JSX } from '@solidjs/web';
import { children, createUniqueId, For, Show } from 'solid-js';
import type { ControlSize } from '../../foundation/types';
import '../field/field.css';
import './segmented-control.css';

export interface SegmentedControlOption {
  value: string;
  label: string;
  /** Secondary content, such as a count, beside the label. */
  suffix?: JSX.Element;
  /** Icon before the label. With `iconOnly` it is the only visible content. */
  icon?: JSX.Element;
  /** A few words shown on hover. Icon-only items show their label instead. */
  tip?: string;
  disabled?: boolean;
}

export interface SegmentedControlProps {
  /** The 2–5 values to choose between. */
  options: SegmentedControlOption[];
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  /**
   * Match the controls in the same row. A view switcher in a page or pane toolbar is
   * `md` (the toolbar's buttons are md, and it is that surface's navigation); `sm` is for
   * dense rows only: list headers, cards, compact filter strips whose other controls are sm.
   */
  size?: ControlSize;
  /** Show only the icons; labels stay as the accessible names. */
  iconOnly?: boolean;
  /** Items share the width equally and the control fills its container. */
  fill?: boolean;
  /** Visible label above the control. */
  label?: JSX.Element;
  disabled?: boolean;
  name?: string;
  id?: string;
  class?: string;
  style?: JSX.CSSProperties;
  /** Accessible name when there is no visible label. */
  'aria-label'?: string;
}

/** Choose one value among a few options; a raised thumb slides under the selection, at once from the keyboard. */
export function SegmentedControl(props: SegmentedControlProps) {
  // Slots are resolved once; reading a JSX prop twice would create it twice.
  const label = children(() => props.label);
  // Kobalte measures the thumb against its root, so the root is the track itself.
  // The label therefore lives beside it and names the group through aria-labelledby.
  const labelId = `segmented-label-${createUniqueId()}`;

  let field: HTMLDivElement | undefined;
  let byPointer = false;
  let slide: Animation | undefined;
  const checkedThumb = (value?: string) =>
    [...(field?.querySelectorAll<HTMLElement>('[data-vesta="segmented-item"][data-checked]') ?? [])]
      .find((item) => value === undefined || item.querySelector('input')?.value === value)
      ?.querySelector<HTMLElement>('[data-vesta="segmented-thumb"]');
  /** Where a thumb is in the control, so a control that moves with its page doesn't drag the slide. */
  const boxOf = (thumb: HTMLElement) => {
    const box = thumb.getBoundingClientRect();
    const track = thumb.closest('[data-vesta="segmented-control"]')!.getBoundingClientRect();
    return { x: box.x - track.x, y: box.y - track.y, width: box.width, height: box.height };
  };
  const onChange = (value: string) => {
    const old = checkedThumb();
    const from = byPointer && old && !document.documentElement.hasAttribute('data-vesta-reduced-motion') ? boxOf(old) : undefined;
    props.onChange?.(value);
    requestAnimationFrame(() => {
      const thumb = checkedThumb(value);
      if (!thumb) return;
      slide?.cancel();
      slide = undefined;
      if (!from?.width) return;
      const to = boxOf(thumb);
      if (!to.width) return;
      const style = getComputedStyle(thumb);
      slide = thumb.animate(
        [
          { transform: `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${from.width / to.width}, ${from.height / to.height})` },
          { transform: 'none' },
        ],
        // The thumb's own duration is --vesta-duration-normal, already resolved.
        { duration: parseFloat(style.transitionDuration) * 1000 || 0, easing: style.getPropertyValue('--vesta-ease-out').trim() || 'ease-out' },
      );
    });
  };

  return (
    <div
      ref={(element) => { field = element; }}
      onPointerDown={() => { byPointer = true; }}
      onKeyDown={() => { byPointer = false; }}
      data-vesta="segmented-field"
      data-size={props.size ?? 'md'}
      data-fill={props.fill ? '' : undefined}
      class={props.class}
      style={props.style}
    >
      <Show when={label()}>
        <span data-vesta="field-label" id={labelId}>
          {label()}
        </span>
      </Show>
      <KobalteSegmentedControl
        data-vesta="segmented-control"
        data-size={props.size ?? 'md'}
        data-fill={props.fill ? '' : undefined}
        data-icon-only={props.iconOnly ? '' : undefined}
        // Omit unset id — Kobalte stringifies undefined into the literal "undefined".
        {...(props.id != null ? { id: props.id } : {})}
        name={props.name}
        value={props.value}
        defaultValue={props.defaultValue}
        onChange={onChange}
        disabled={props.disabled}
        aria-label={props['aria-label']}
        aria-labelledby={label() ? labelId : undefined}
      >
        <For each={props.options}>
          {(option) => {
            const icon = children(() => option.icon);
            return (
              <KobalteSegmentedControl.Item
                data-vesta="segmented-item"
                value={option.value}
                disabled={option.disabled}
                // Icon-only items still name themselves on hover.
                data-tip={props.iconOnly ? option.label : option.tip}
              >
                <span data-vesta="segmented-thumb" aria-hidden="true" />
                <KobalteSegmentedControl.ItemInput />
                <Show when={icon()}>
                  <span data-vesta="segmented-icon" aria-hidden="true">
                    {icon()}
                  </span>
                </Show>
                <KobalteSegmentedControl.ItemLabel data-vesta="segmented-label">
                  <span data-vesta="segmented-text">{option.label}</span>
                  {option.suffix}
                </KobalteSegmentedControl.ItemLabel>
              </KobalteSegmentedControl.Item>
            );
          }}
        </For>
      </KobalteSegmentedControl>
    </div>
  );
}
