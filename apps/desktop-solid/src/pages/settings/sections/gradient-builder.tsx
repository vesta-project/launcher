import { Slider, toast } from '@vesta/ui';
import { Show } from 'solid-js';

import { SettingRow } from '../../../components/setting-row';
import { DEFAULT_ANGLE, frameLike, type ThemeBackground } from '../../../features/settings/theme-gradient';
import { t } from '../../../localization';
import { IdeasEditor } from './gradient-builder.ideas';
import './gradient-builder.css';

/** What a change sets: the background (null removes it) and, with one colour, the frame itself. */
export interface BackgroundChange {
  background?: ThemeBackground | null;
  frame?: string;
}

/**
 * What the colours editor gets. Every colour it hands to `set` comes from theme-gradient.ts, which
 * keeps it readable beside the frame.
 */
export interface EditorProps {
  /** One to three colours. One is the frame. */
  stops: string[];
  frame: string;
  accent: string;
  disabled: boolean;
  /** Live while dragging, saved on commit. One colour is already a frame colour. */
  set: (stops: string[], commit: boolean) => void;
  /** Remove one colour, with Undo in a toast. With one left it becomes the frame. */
  remove: (index: number) => void;
}

/**
 * The background of a hand-made theme: one to three colours across the window, in the spirit of
 * Arc and Zen. One colour is the frame itself, so there is no separate flat background. Lightness
 * never comes from the editor (theme-gradient.ts), so every choice keeps text readable. One
 * background serves both colour modes and the page shows it as it looks in the current mode.
 * Changes are live while dragging. The commit saves.
 */
export function GradientBuilder(props: {
  background: ThemeBackground | undefined;
  frame: string;
  accent: string;
  disabled: boolean;
  onChange: (next: BackgroundChange, commit: boolean) => void;
}) {
  const stops = () => (props.background && props.background.stops.length > 1 ? props.background.stops : [props.frame]);
  const angle = () => props.background?.angle ?? DEFAULT_ANGLE;

  const set = (next: string[], commit: boolean) => {
    if (props.disabled) return;
    if (next.length <= 1) {
      props.onChange({ frame: next[0] ?? props.frame, ...(props.background ? { background: null } : {}) }, commit);
      return;
    }
    props.onChange({ background: { stops: next, angle: angle() } }, commit);
  };

  const remove = (index: number) => {
    if (props.disabled || stops().length < 2) return;
    const before: BackgroundChange = { background: props.background ?? null, frame: props.frame };
    const rest = stops().filter((_, at) => at !== index);
    set(rest.length === 1 ? [frameLike(props.frame, rest[0]!)] : rest, true);
    toast.show({
      title: t('prefs.appearance.colour-removed'),
      duration: 8000,
      actions: [{ label: t('prefs.appearance.undo'), onClick: () => props.onChange(before, true) }],
    });
  };

  const editor: EditorProps = {
    get stops() { return stops(); },
    get frame() { return props.frame; },
    get accent() { return props.accent; },
    get disabled() { return props.disabled; },
    set,
    remove,
  };

  return (
    <div data-vesta="gradient-builder">
      <IdeasEditor {...editor} />
      <Show when={stops().length > 1}>
        <SettingRow label={t('prefs.appearance.gradient-angle')}>
          <div data-vesta="gradient-builder-slider">
            <Slider
              showValue={false}
              size="sm"
              aria-label={t('prefs.appearance.gradient-angle')}
              min={0}
              max={360}
              step={5}
              disabled={props.disabled}
              value={[angle()]}
              onChange={([value]) => props.onChange({ background: { stops: stops(), angle: value! } }, false)}
              onChangeEnd={([value]) => props.onChange({ background: { stops: stops(), angle: value! } }, true)}
            />
            <output>{`${angle()}°`}</output>
          </div>
        </SettingRow>
      </Show>
    </div>
  );
}
