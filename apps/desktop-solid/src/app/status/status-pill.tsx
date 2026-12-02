import { isForeground } from '../../features/activity/activity-model';
import { Popover } from '@vesta/ui';
import { For, Show, createEffect, createMemo, createSignal, onSettled, untrack } from 'solid-js';
import {
  activities,
  backgroundActivities,
  configureActivityTargets,
  markInstancesPlayed,
  markSeen,
  pillState,
  type Activity,
  type PillState,
} from '../../features/activity';
import { findInstance, instances, playInstance, playingInstanceIds } from '../../features/instances/catalog';
import { tour } from '../../features/onboarding/tour';
import demoArt from '../../assets/images/placeholders/placeholder-image1.jpg';
import { Icon } from '../../components/icon';
import { t } from '../../localization';
import { percentText } from './format';
import { ActivityIcon } from './activity-icon';
import { ActivityPanel } from './activity-panel';
import { PlayingArt } from './playing-art';
import { nextPlayOrder, playingEntries, type PlayingEntry } from './playing-model';
import './status-pill.css';

type Shown = Exclude<PillState, { state: 'idle' }>;
type Face = 'single' | 'multi' | 'success' | 'failed' | 'ready' | 'playing';

const faceOf = (state: Shown): Face =>
  state.state === 'running' ? (state.count > 1 ? 'multi' : 'single') : state.state;
const leadOf = (state: Shown): Activity => ('activity' in state ? state.activity : state.activities[0]!);

// Ready installs wait only while their instance is still in the library.
configureActivityTargets((id) => !!findInstance(id));

/** The instance's current name, so a rename after install still reads correctly. */
const readyName = (activity: Activity) =>
  findInstance(activity.target?.instanceId)?.instance.name
  ?? activity.subject?.name
  ?? activity.doneTitle
  ?? activity.title;

/** "3 installs" when every running task ends in Play (instance installs), else "3 tasks". */
const countLabel = (rows: readonly Activity[]) =>
  t(rows.every((row) => row.action === 'play') ? 'activity.installs' : 'activity.tasks', { count: rows.length });

/** "Playing Vanilla Plus", or "2 playing" when several games are open. */
const playingText = (rows: readonly PlayingEntry[]) =>
  rows.length > 1 ? t('activity.playing-count', { count: rows.length }) : t('activity.playing', { title: rows[0]?.name ?? '' });

/** What the pill is doing, without the percentage (also the polite announcement). */
function statusText(state: Shown): string {
  switch (state.state) {
    case 'running':
      return t('activity.status-running', { count: state.count, title: state.activities[0]!.title });
    case 'success':
      return state.activity.doneTitle ?? t('activity.status-complete', { title: state.activity.title });
    case 'failed':
      return state.activity.failTitle ?? t('activity.status-failed', { title: state.activity.title });
    case 'ready':
      return state.activities.length > 1
        ? t('activity.status-ready-more', { title: readyName(state.activities[0]!), count: state.activities.length - 1 })
        : t('activity.status-success', { title: readyName(state.activities[0]!) });
  }
}

/** Progress ring for narrow windows; it replaces the icon when the label has already gone. */
function Ring() {
  return (
    <svg data-vesta="status-pill-ring" viewBox="0 0 18 18" aria-hidden="true">
      <circle data-vesta="status-pill-ring-track" cx="9" cy="9" r="7" />
      <circle data-vesta="status-pill-ring-value" cx="9" cy="9" r="7" pathLength="100" />
    </svg>
  );
}

/** The calm "playing" layer: up to two arts with a live dot. With a label when nothing else
 * is running; just the art in front of running work, so progress keeps the room. */
function Playing(props: { rows: readonly PlayingEntry[]; labelled: boolean }) {
  return (
    <span data-vesta="status-pill-playing" data-labelled={props.labelled ? '' : undefined}>
      <span data-vesta="status-pill-lead">
        <span data-vesta="status-pill-stack">
          <For each={props.rows.slice(0, 2)} keyed={(row) => row.id}>
            {(row) => <PlayingArt entry={row()} />}
          </For>
        </span>
        <i data-vesta="status-pill-live-dot" aria-hidden="true" />
      </span>
      <Show when={props.labelled}>
        <span data-vesta="status-pill-label" data-tip-overflow>{playingText(props.rows)}</span>
      </Show>
    </span>
  );
}

/** The visible contents for one face. Re-created (and faded in) when the face changes. */
function PillFace(props: { state: Shown; face: Face }) {
  const running = () => (props.state.state === 'running' ? props.state : undefined);
  const ready = () => (props.state.state === 'ready' ? props.state : undefined);
  return (
    <span data-vesta="status-pill-face" data-face={props.face}>
      <Show when={props.face === 'single' || props.face === 'success'}>
        <span data-vesta="status-pill-lead">
          <ActivityIcon activity={leadOf(props.state)} />
          <Show when={props.face === 'single'}>
            <Ring />
          </Show>
        </span>
      </Show>

      <Show when={props.face === 'multi' && running()}>
        {(state) => (
          <span data-vesta="status-pill-lead">
            <span data-vesta="status-pill-stack">
              <For each={state().icons} keyed={(row) => row.id}>
                {(row) => <ActivityIcon activity={row()} />}
              </For>
              <Show when={state().extraCount > 0}>
                <b data-vesta="status-pill-more">+{state().extraCount}</b>
              </Show>
            </span>
            <Ring />
          </span>
        )}
      </Show>

      <Show when={props.face === 'ready' && ready()}>
        {(state) => (
          <span data-vesta="status-pill-lead">
            <span data-vesta="status-pill-stack">
              <ActivityIcon activity={state().activities[0]!} />
              <For each={state().icons} keyed={(row) => row.id}>
                {(row) => <ActivityIcon activity={row()} />}
              </For>
              <Show when={state().extraCount > 0}>
                <b data-vesta="status-pill-more">+{state().extraCount}</b>
              </Show>
            </span>
          </span>
        )}
      </Show>

      <Show when={props.face === 'failed'}>
        <b data-vesta="status-pill-alert" aria-hidden="true">!</b>
      </Show>

      <span data-vesta="status-pill-label" data-tip-overflow>
        {props.face === 'single'
          ? leadOf(props.state).title
          : props.face === 'ready'
            ? readyName(leadOf(props.state))
            : props.face === 'multi'
            ? countLabel(running()?.activities ?? [])
            : statusText(props.state)}
      </span>

      <Show when={running()?.progress !== undefined}>
        <span data-vesta="status-pill-percent">{percentText(running()?.progress ?? 0)}</span>
      </Show>
    </span>
  );
}

/**
 * The titlebar status pill: a small "island" for things that are happening. It shows the
 * games being played (calm, for as long as they run), running work with its progress, a short
 * success moment and failures, and opens the activity panel. Hidden when there is nothing. Its width is measured from its
 * content and animated, so it grows leftward from its right edge; the tint behind the
 * content is the progress bar.
 */
export function StatusPill() {
  let pill: HTMLDivElement | undefined;
  let content: HTMLDivElement | undefined;
  let measured = 0;
  const [open, setOpen] = createSignal(false, { name: 'activityPanelOpen' });
  let openedAt = 0;
  const animateRow = () => open() && performance.now() - openedAt > 120;

  // The tour acts out an install while it points at the pill, so the step shows something
  // instead of an empty dot. Real work always wins; the stand-in never reaches the store.
  const demoOn = createMemo(() => tour.showing() === 'status' && pillState().state === 'idle', { name: 'activityPillDemoOn' });
  const [demoProgress, setDemoProgress] = createSignal(0.08, { name: 'activityPillDemoProgress' });
  /** True once the stand-in has finished collapsing away, so an opened panel never shows it. */
  const [demoGone, setDemoGone] = createSignal(true, { name: 'activityPillDemoGone' });
  createEffect(demoOn, (on) => {
    if (!on) {
      const timer = setTimeout(() => setDemoGone(true), 600);
      return () => clearTimeout(timer);
    }
    setDemoGone(false);
    setDemoProgress(0.08);
    const timer = setInterval(() => setDemoProgress((value) => Math.min(0.9, value + 0.025 + Math.random() * 0.03)), 500);
    return () => clearInterval(timer);
  });
  // Games being played, newest first. Any launch path counts, including members of a library group.
  const [playOrder, setPlayOrder] = createSignal<readonly string[]>(untrack(playingInstanceIds), { name: 'activityPlayOrder' });
  const playing = createMemo(() => playingEntries(instances(), playOrder()), { name: 'activityPlaying' });

  const live = createMemo<PillState>(() => {
    if (!demoOn()) return pillState();
    const demo: Activity = { id: 'tour-demo', kind: 'instance_install', state: 'running', title: t('tour.demo-activity'), icon: demoArt, startedAt: 0, cancellable: false };
    return { state: 'running', activities: [demo], count: 1, icons: [demo], extraCount: 0, progress: demoProgress() };
  }, { name: 'activityPillLive' });

  // The last visible state stays on screen while the pill collapses away.
  const shown = createMemo<Shown | undefined>(
    (previous) => {
      const state = live();
      // Background chores stay behind a game being played: its calm face keeps the pill.
      if (state.state === 'running' && state.background && playing().length) return undefined;
      if (state.state !== 'idle') return state;
      // Work finished while a game is open: the playing face takes over.
      if (playing().length) return undefined;
      return previous && 'activities' in previous && previous.activities[0]?.id === 'tour-demo' && demoGone() ? undefined : previous;
    },
    { name: 'activityPillShown' },
  );
  // Finished background refreshes leave no actionable history in this panel.
  // Close only an empty panel; retain task history and failures the user is inspecting.
  createEffect(
    () => pillState().state === 'idle'
      && !playing().length
      && !backgroundActivities().length
      && !activities().some((row) => isForeground(row) || row.state === 'failed'),
    (empty) => { if (empty) setOpen(false); },
  );
  const collapsed = createMemo(() => live().state === 'idle' && !playing().length && !open(), { name: 'activityPillCollapsed' });
  /** Playing only: the calm face. Work present: its own face, with the playing art in front. */
  const playingOnly = () => !shown() && playing().length > 0;
  const face = createMemo<Face | undefined>(() => {
    const state = shown();
    return state ? faceOf(state) : playing().length ? 'playing' : undefined;
  }, { name: 'activityPillFace' });
  const faceKey = createMemo(() => {
    const state = shown();
    if (!state) return playing().length ? 'playing:' : undefined;
    // A ready face keys on its lead, so playing the front install fades in the next one.
    return `${faceOf(state)}:${faceOf(state) === 'multi' ? '' : leadOf(state).id}`;
  }, { name: 'activityPillFaceKey' });
  const progress = () => {
    const state = shown();
    if (!state) return 0;
    return state.state === 'running' ? state.progress : 1;
  };
  const label = () => {
    const state = shown();
    const games = playing().length ? playingText(playing()) : '';
    if (!state || live().state === 'idle') return games || t('activity.panel-title');
    const status = statusText(state);
    const value = progress();
    const work = state.state === 'running' && value !== undefined
      ? t('activity.status-percent', { label: status, value: percentText(value) })
      : status;
    return games ? `${games}. ${work}` : work;
  };
  // Announce state changes, not progress ticks. Playing is not announced: the user just launched it.
  // A ready install is announced once: returning after other work or moving to the front is silent.
  const announcement = createMemo<{ text: string; announced: ReadonlySet<string> }>((previous) => {
    const announced = previous?.announced ?? new Set<string>();
    const state = pillState();
    // Quiet chores are not announced while they run; only their failures are.
    if (state.state === 'idle' || (state.state === 'running' && state.background)) return { text: '', announced };
    if (state.state === 'ready') {
      if (state.activities.every((row) => announced.has(row.id))) return { text: '', announced };
      return { text: statusText(state), announced: new Set([...announced, ...state.activities.map((row) => row.id)]) };
    }
    const status = statusText(state);
    return {
      text: state.state === 'failed' && state.activity.error ? `${status}. ${state.activity.error}` : status,
      announced,
    };
  }, {
    name: 'activityAnnouncement',
    equals: (a, b) => a.text === b.text && a.announced === b.announced,
  });
  const play = () => {
    const state = shown();
    return state?.state === 'ready' ? state.activities[0] : undefined;
  };

  // A successful launch from anywhere (pill, panel, card, shortcut) ends the wait; a failed
  // launch never reaches "running", so the install stays ready.
  let runningIds: readonly string[] = untrack(playingInstanceIds);
  createEffect(playingInstanceIds, (ids) => {
    const started = ids.filter((id) => !runningIds.includes(id));
    runningIds = ids;
    setPlayOrder((order) => nextPlayOrder(order, ids));
    markInstancesPlayed(started);
  });

  const fit = (isCollapsed: boolean) => {
    if (!pill) return;
    // Collapsed falls back to the stylesheet's resting circle.
    pill.style.inlineSize = isCollapsed || !measured ? '' : `${measured}px`;
  };
  onSettled(() => {
    if (!content) return;
    const observer = new ResizeObserver(([entry]) => {
      // Layout size, so the pill's own scale animations never feed back into its width.
      measured = Math.ceil(entry?.borderBoxSize?.[0]?.inlineSize ?? entry?.contentRect.width ?? 0);
      fit(untrack(collapsed));
    });
    observer.observe(content);
    return () => observer.disconnect();
  });
  createEffect(() => collapsed(), (isCollapsed) => fit(isCollapsed));

  const changeOpen = (value: boolean) => {
    if (value) openedAt = performance.now();
    setOpen(value);
    // Opening the panel acknowledges every failure it shows (it lists all of them).
    if (value) markSeen();
  };

  return (
    <div data-vesta="status-pill-slot">
      <div
        ref={(element: HTMLDivElement) => (pill = element)}
        data-vesta="status-pill"
        data-face={face()}
        data-background={(() => { const state = shown(); return state?.state === 'running' && state.background ? '' : undefined; })()}
        data-collapsed={collapsed() ? '' : undefined}
        data-demo={(() => { const state = shown(); return state && 'activities' in state && state.activities[0]?.id === 'tour-demo' ? '' : undefined; })()}
        data-open={open() ? '' : undefined}
        data-indeterminate={progress() === undefined ? '' : undefined}
        style={{ '--status-pill-progress': String(progress() ?? 0) }}
      >
        <span data-vesta="status-pill-fill" aria-hidden="true" />
        <div ref={(element: HTMLDivElement) => (content = element)} data-vesta="status-pill-content">
          <Popover
            open={open()}
            onOpenChange={changeOpen}
            placement="bottom-end"
            anchorRef={() => pill}
            title={t('activity.panel-title')}
            class="activity-panel"
            trigger={(triggerProps) => (
              <button
                {...triggerProps}
                type="button"
                data-vesta="status-pill-button"
                aria-label={label()}
                tabindex={collapsed() ? -1 : undefined}
              >
                <Show when={!playingOnly() && playing().length}>
                  <Playing rows={playing()} labelled={false} />
                </Show>
                <Show when={faceKey()} keyed>
                  {(key) => key === 'playing:'
                    ? <span data-vesta="status-pill-face" data-face="playing"><Playing rows={playing()} labelled /></span>
                    : <PillFace state={shown()!} face={key.slice(0, key.indexOf(':')) as Face} />}
                </Show>
              </button>
            )}
          >
            <ActivityPanel onNavigate={() => setOpen(false)} playing={playing} animateRow={animateRow} />
          </Popover>
          <Show when={play()}>
            {(activity) => (
              <button
                type="button"
                data-vesta="status-pill-play"
                aria-label={t('activity.play-ready', { title: readyName(activity()) })}
                tabindex={collapsed() ? -1 : undefined}
                onClick={() => playInstance(activity().target!.instanceId!)}
              >
                <Icon name="icons/actions/play" size={10} />
                <span data-vesta="status-pill-play-label">{t('common.play')}</span>
              </button>
            )}
          </Show>
        </div>
      </div>
      <span data-vesta="status-live" aria-live="polite">
        {announcement().text}
      </span>
    </div>
  );
}
