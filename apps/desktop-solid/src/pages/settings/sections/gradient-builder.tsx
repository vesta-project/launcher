import { SegmentedControl, Slider, toast } from '@vesta/ui';
import { Match, Show, Switch, createSignal } from 'solid-js';

import { SettingRow } from '../../../components/setting-row';
import { DEFAULT_ANGLE, frameLike, type ThemeBackground } from '../../../features/settings/theme-gradient';
import { t } from '../../../localization';
import { IdeasEditor } from './gradient-builder.ideas';
import { PointEditor } from './gradient-builder.point';
import { StripEditor } from './gradient-builder.strip';
import './gradient-builder.css';

/** What a change sets: the background (null removes it) and, with one colour, the frame itself. */
export interface BackgroundChange {
  background?: ThemeBackground | null;
  frame?: string;
}

/**
 * What every background editor gets. The stored shape stays the same for all of them: one to
 * three stops (one is the frame itself) and a direction. Every colour an editor hands to `set`
 * comes from theme-gradient.ts, which keeps it readable beside the frame.
 */
export interface EditorProps {
  /** One to three colours. One is the frame. */
  stops: string[];
  frame: string;
  accent: string;
  disabled: boolean;
  /** Live while dragging, saved on commit. One colour must already be a frame colour (frameAt). */
  set: (stops: string[], commit: boolean) => void;
  /** Remove one colour, with Undo in a toast. With one left it becomes the frame. */
  remove: (index: number) => void;
}

/*
 * Three editors are on trial (dev builds only): one point that makes the whole gradient, a set of
 * ideas to pick and nudge, and a strip of colours edited one at a time. Production builds show
 * the recommended one and no switch.
 */
export const backgroundDesigns = ['point', 'ideas', 'strip'] as const;
export type BackgroundDesign = (typeof backgroundDesigns)[number];
export const recommendedDesign: BackgroundDesign = 'ideas';
const designKey = 'vesta.dev.background-editor';

function savedDesign(): BackgroundDesign {
  if (!import.meta.env.DEV) return recommendedDesign;
  try {
    const saved = localStorage.getItem(designKey);
    return backgroundDesigns.includes(saved as BackgroundDesign) ? (saved as BackgroundDesign) : recommendedDesign;
  } catch {
    return recommendedDesign;
  }
}

const [design, setDesign] = createSignal<BackgroundDesign>(savedDesign(), { name: 'backgroundDesign' });

/** The dev-only switch between the editors on trial. Renders nothing in production. */
export function BackgroundDesignSwitch() {
  return (
    <Show when={import.meta.env.DEV}>
      <div data-vesta="gradient-builder-dev">
        <SegmentedControl
          size="sm"
          aria-label="Background editor (dev)"
          value={design()}
          onChange={(value) => {
            setDesign(value as BackgroundDesign);
            try { localStorage.setItem(designKey, value); } catch { /* the choice just is not kept */ }
          }}
          options={[
            { value: 'point', label: 'Point' },
            { value: 'ideas', label: 'Ideas' },
            { value: 'strip', label: 'Strip' },
          ]}
        />
      </div>
    </Show>
  );
}

/**
 * The background of a hand-made theme: one to three colours across the window, in the spirit of
 * Arc and Zen. One colour is the frame itself, so there is no separate flat background. Lightness
 * never comes from the editor (theme-gradient.ts), so every choice keeps text readable. One
 * background serves both colour modes and the page shows it as it looks in the current mode.
 * Changes are live while dragging. The commit saves (the page makes a "My ..." copy first).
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
    <div data-vesta="gradient-builder" data-design={design()} data-stops={stops().length} data-disabled={props.disabled ? '' : undefined}>
      <Switch>
        <Match when={design() === 'point'}><PointEditor {...editor} /></Match>
        <Match when={design() === 'ideas'}><IdeasEditor {...editor} /></Match>
        <Match when={design() === 'strip'}><StripEditor {...editor} /></Match>
      </Switch>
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
