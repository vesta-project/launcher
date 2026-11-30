import { ColourPicker, IconButton, SegmentedControl, Slider } from '@vesta/ui';
import { For, Show, createSignal } from 'solid-js';

import { Icon } from '../../../components/icon';
import {
  DEFAULT_ANGLE, MAX_STOPS, backgroundImage, harmonies, harmonise, settleStop, startingBackground,
  type Harmony, type ThemeBackground,
} from '../../../features/settings/theme-gradient';
import { mix } from '../../../features/settings/theme-colors';
import { t } from '../../../localization';
import './gradient-builder.css';

/**
 * The background of a hand-made theme: flat, or a gradient of two or three colours. The first
 * colour leads. A harmony makes the others follow it round the colour circle, and every colour
 * is kept close to the frame's lightness so sidebar and titlebar text stays readable.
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
  const harmony = (): Harmony => props.background?.harmony ?? 'free';
  const stops = () => props.background?.stops ?? [];
  const names = () => (stops().length === 3 ? ['start', 'middle', 'end'] : ['start', 'end']) as ('start' | 'middle' | 'end')[];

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
            <div data-vesta="gradient-builder-stops">
              <For each={stops()}>
                {(stop, index) => (
                  <ColourPicker
                    label={t(`prefs.appearance.gradient-${names()[index()] ?? 'end'}`)}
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
                )}
              </For>
              <Show
                when={stops().length < MAX_STOPS}
                fallback={
                  <IconButton
                    size="sm"
                    variant="ghost"
                    disabled={props.disabled}
                    label={t('prefs.appearance.gradient-remove')}
                    icon={<Icon name="icons/actions/close" />}
                    onClick={removeMiddle}
                  />
                }
              >
                <IconButton
                  size="sm"
                  variant="ghost"
                  disabled={props.disabled}
                  label={t('prefs.appearance.gradient-add')}
                  icon={<Icon name="icons/actions/add" />}
                  onClick={addMiddle}
                />
              </Show>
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
