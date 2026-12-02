import { Button, Slider } from '@vesta/ui';
import { For, Show, createSignal } from 'solid-js';

import { SettingRow } from '../../../components/setting-row';
import {
  MAX_STOPS, backgroundImage, frameAt, hueTrack, insertStop, retoneStop, stopTone, strengthTrack,
} from '../../../features/settings/theme-gradient';
import { t } from '../../../localization';
import type { EditorProps } from './gradient-builder';

const plus = () => (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 6v12M6 12h12" /></svg>
);
const cross = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17" /></svg>
);

/**
 * Strip: the background as one bar with its colours sitting on it. Press a colour to choose it,
 * a plus between two colours adds one there, and the chosen colour has its own hue, strength and
 * Remove under the bar. Delete removes the chosen colour from the keyboard too.
 */
export function StripEditor(props: EditorProps) {
  const [selected, setSelected] = createSignal(0, { name: 'backgroundStripSelected' });
  const solid = () => props.stops.length === 1;
  const active = () => Math.min(selected(), props.stops.length - 1);
  const colour = () => props.stops[active()]!;
  const tone = () => stopTone(colour(), props.frame);
  /** The hue a grey colour last had, so turning its strength up does not jump to red. */
  const [heldHue, setHeldHue] = createSignal<number | undefined>(undefined, { name: 'backgroundStripHue' });
  const hue = () => (tone().strength < 0.03 && heldHue() !== undefined ? heldHue()! : tone().hue);
  const nameAt = (index: number) => {
    if (solid()) return t('prefs.appearance.paint-frame');
    const names = props.stops.length === 3 ? ['start', 'middle', 'end'] : ['start', 'end'];
    return t(`prefs.appearance.gradient-${(names[index] ?? 'end') as 'start' | 'middle' | 'end'}`);
  };
  const place = (index: number) => (props.stops.length === 1 ? 50 : (index / (props.stops.length - 1)) * 100);
  /** Where the plus buttons sit: between each pair, or either side of a single colour. */
  const gaps = () => (props.stops.length >= MAX_STOPS ? []
    : solid() ? [25, 75]
      : props.stops.slice(1).map((_, index) => (place(index) + place(index + 1)) / 2));

  let handles: HTMLElement[] = [];
  const focusHandle = (index: number) => requestAnimationFrame(() => handles[index]?.focus());

  const add = (at: number) => {
    if (props.disabled) return;
    const next = insertStop(props.stops, at / 100, props.frame, props.accent);
    if (next.index < 0) return;
    props.set(next.stops, true);
    setSelected(next.index);
    focusHandle(next.index);
  };

  const retone = (nextHue: number, strength: number, commit: boolean) => {
    setHeldHue(nextHue);
    const next = solid() ? frameAt(props.frame, nextHue, strength) : retoneStop(colour(), props.frame, nextHue, strength);
    props.set(props.stops.map((stop, at) => (at === active() ? next : stop)), commit);
  };

  const remove = () => {
    const index = active();
    props.remove(index);
    setSelected(Math.max(0, index - 1));
    focusHandle(Math.max(0, index - 1));
  };

  const onHandleKey = (index: number, event: KeyboardEvent) => {
    if (props.disabled) return;
    if ((event.key === 'Delete' || event.key === 'Backspace') && !solid()) {
      event.preventDefault();
      setSelected(index);
      remove();
      return;
    }
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = Math.min(props.stops.length - 1, Math.max(0, index + step));
    setSelected(next);
    handles[next]?.focus();
  };

  return (
    <>
      <div data-vesta="gradient-strip">
        <div data-vesta="gradient-strip-bar" style={{ 'background-image': backgroundImage({ stops: props.stops, angle: 90 }) }}>
          <For each={gaps()} keyed={false}>
            {(at) => (
              <button
                type="button"
                data-vesta="gradient-strip-add"
                style={{ left: `${at()}%` }}
                aria-label={t('prefs.appearance.gradient-add')}
                disabled={props.disabled}
                onClick={() => add(at())}
              >
                {plus()}
              </button>
            )}
          </For>
          <div data-vesta="gradient-strip-handles" role="group" aria-label={t('prefs.appearance.gradient-count')}>
            <For each={props.stops} keyed={false}>
              {(stop, index) => (
                <button
                  ref={(element) => { handles[index] = element; }}
                  type="button"
                  data-vesta="gradient-strip-handle"
                  aria-pressed={active() === index ? 'true' : 'false'}
                  aria-label={nameAt(index)}
                  aria-keyshortcuts={solid() ? undefined : 'Delete'}
                  disabled={props.disabled}
                  style={{ left: `${place(index)}%`, '--strip-colour': stop() }}
                  onClick={() => setSelected(index)}
                  onKeyDown={(event) => onHandleKey(index, event)}
                />
              )}
            </For>
          </div>
        </div>
        <span data-vesta="gradient-strip-names" aria-hidden="true">
          <For each={props.stops} keyed={false}>
            {(_, index) => (
              <span data-selected={active() === index ? '' : undefined} style={{ left: `${place(index)}%` }}>{nameAt(index)}</span>
            )}
          </For>
        </span>
      </div>
      <Show when={!solid()}>
        <SettingRow label={nameAt(active())}>
          <Button size="sm" variant="ghost" icon={cross()} disabled={props.disabled} onClick={remove}>
            {t('prefs.appearance.gradient-remove-short')}
          </Button>
        </SettingRow>
      </Show>
      <SettingRow label={t('prefs.appearance.paint-hue')}>
        <div data-vesta="gradient-builder-slider">
          <Slider
            showValue={false}
            size="sm"
            aria-label={`${t('prefs.appearance.paint-hue')}: ${nameAt(active())}`}
            style={{ '--slider-track-bg': hueTrack(props.frame), '--slider-fill-bg': 'transparent' }}
            min={0}
            max={355}
            step={5}
            disabled={props.disabled}
            value={[Math.round(hue() / 5) * 5]}
            onChange={([value]) => retone(value!, Math.max(tone().strength, 0.2), false)}
            onChangeEnd={([value]) => retone(value!, Math.max(tone().strength, 0.2), true)}
          />
        </div>
      </SettingRow>
      <SettingRow label={t('prefs.appearance.gradient-strength')}>
        <div data-vesta="gradient-builder-slider">
          <Slider
            showValue={false}
            size="sm"
            aria-label={`${t('prefs.appearance.gradient-strength')}: ${nameAt(active())}`}
            style={{ '--slider-track-bg': strengthTrack(props.frame, hue()), '--slider-fill-bg': 'transparent' }}
            min={0}
            max={100}
            step={5}
            disabled={props.disabled}
            value={[Math.round(tone().strength * 20) * 5]}
            onChange={([value]) => retone(hue(), value! / 100, false)}
            onChangeEnd={([value]) => retone(hue(), value! / 100, true)}
          />
        </div>
      </SettingRow>
    </>
  );
}
