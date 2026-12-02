import { Button, ColourPicker, IconButton } from '@vesta/ui';
import { For, Show, createMemo, createSignal } from 'solid-js';

import { SettingRow } from '../../../components/setting-row';
import { toOklch } from '../../../features/settings/theme-colors';
import {
  MAX_STOPS, backgroundIdeas, backgroundImage, frameLike, growStops, insertStop, pointStops, settleStop,
} from '../../../features/settings/theme-gradient';
import { t } from '../../../localization';
import type { EditorProps } from './gradient-builder';

/** Plain stroke-2 glyphs. */
const plus = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 6v12M6 12h12" /></svg>
);
const cross = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17" /></svg>
);
const shuffle = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M4 7h3c5 0 5 10 10 10h3M4 17h3c1.7 0 2.8-1.1 3.7-2.6M13.3 9.6C14.2 8.1 15.3 7 17 7h3M17 4l3 3-3 3M17 14l3 3-3 3" />
  </svg>
);

/**
 * Ideas: a handful of ready backgrounds built round the theme's accent, each one already
 * readable. Pick one, then nudge it: every colour is its own well (the shared colour picker)
 * with a remove button beside it, and Add puts one more in the middle.
 */
export function IdeasEditor(props: EditorProps) {
  const [round, setRound] = createSignal(0, { name: 'backgroundIdeasRound' });
  const [open, setOpen] = createSignal<number | undefined>(undefined, { name: 'backgroundIdeasOpen' });
  const ideas = createMemo(
    () => backgroundIdeas(props.accent, round()).map((idea) => ({ ...idea, stops: pointStops(idea.point, idea.count, props.frame) })),
    { name: 'backgroundIdeas' },
  );
  const solid = () => props.stops.length === 1;
  const same = (stops: string[]) => stops.join() === props.stops.join();
  const nameAt = (index: number) => {
    if (solid()) return t('prefs.appearance.paint-frame');
    const names = props.stops.length === 3 ? ['start', 'middle', 'end'] : ['start', 'end'];
    return t(`prefs.appearance.gradient-${(names[index] ?? 'end') as 'start' | 'middle' | 'end'}`);
  };
  const preview = (stops: string[]) => backgroundImage({ stops, angle: 135 });

  /** A picked colour keeps its hue and strength. Its lightness stays beside the frame. */
  const settle = (hex: string) => (solid() ? frameLike(props.frame, hex) : settleStop(hex, props.frame));
  const paint = (index: number, hex: string, commit: boolean) =>
    props.set(props.stops.map((stop, at) => (at === index ? settle(hex) : stop)), commit);

  /** Calm presets for a well: the same colour turned round the circle, already settled. */
  const presets = (index: number) => {
    const [, chroma, hue] = toOklch(props.stops[index]!);
    const strength = Math.max(0.5, Math.min(1, chroma / 0.12));
    return [0, 45, 90, 150, 210, 270, 315].map((turn) => pointStops({ hue: (hue + turn) % 360, strength, spread: 0 }, solid() ? 1 : 2, props.frame)[0]!);
  };

  const add = () => {
    if (props.disabled || props.stops.length >= MAX_STOPS) return;
    if (solid()) props.set(growStops(props.frame, props.accent, 2), true);
    else props.set(insertStop(props.stops, 0.5, props.frame).stops, true);
  };

  return (
    <>
      <div data-vesta="gradient-ideas">
        <ul data-vesta="gradient-ideas-grid" aria-label={t('prefs.appearance.ideas')}>
          <For each={ideas()} keyed={false}>
            {(idea) => (
              <li>
                <button
                  type="button"
                  data-vesta="gradient-idea"
                  aria-pressed={same(idea().stops) ? 'true' : 'false'}
                  aria-label={t(`prefs.appearance.idea-${idea().id}` as never)}
                  disabled={props.disabled}
                  style={{ 'background-image': preview(idea().stops) }}
                  onClick={() => props.set(idea().stops, true)}
                />
              </li>
            )}
          </For>
        </ul>
        <Button size="sm" variant="ghost" icon={shuffle()} disabled={props.disabled} onClick={() => setRound(round() + 1)}>
          {t('prefs.appearance.more-ideas')}
        </Button>
      </div>
      <SettingRow label={t('prefs.appearance.gradient-count')}>
        <div data-vesta="gradient-ideas-colours" role="group" aria-label={t('prefs.appearance.gradient-count')}>
          <For each={props.stops} keyed={false}>
            {(stop, index) => (
              <div data-vesta="gradient-ideas-colour">
                <ColourPicker
                  label={nameAt(index)}
                  value={stop()}
                  presets={presets(index)}
                  disabled={props.disabled}
                  open={open() === index}
                  onOpenChange={(next) => setOpen(next ? index : undefined)}
                  onChange={(hex) => paint(index, hex, false)}
                  onCommit={(hex) => paint(index, hex, true)}
                  hexLabel={t('prefs.appearance.paint-hex')}
                  shadeLabel={t('prefs.appearance.paint-shade')}
                  hueLabel={t('prefs.appearance.paint-hue')}
                  placement="top"
                />
                <Show when={!solid()}>
                  <IconButton
                    size="sm"
                    variant="ghost"
                    label={`${t('prefs.appearance.gradient-remove')}: ${nameAt(index)}`}
                    icon={cross()}
                    disabled={props.disabled}
                    onClick={() => props.remove(index)}
                  />
                </Show>
              </div>
            )}
          </For>
          <Show when={props.stops.length < MAX_STOPS}>
            <IconButton size="sm" variant="outline" label={t('prefs.appearance.gradient-add')} icon={plus()} disabled={props.disabled} onClick={add} />
          </Show>
        </div>
      </SettingRow>
    </>
  );
}
