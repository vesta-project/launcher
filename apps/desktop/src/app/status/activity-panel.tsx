import { Button, IconButton, Progress } from '@vesta/ui';
import { For, Show, createMemo, createSignal, onSettled, untrack } from 'solid-js';
import {
  clearFinishedActivities,
  activities,
  activityError,
  backgroundActivities,
  cancelActivity,
  clearFinished,
  dismissActivity,
  readyActivities,
  retryActivity,
  type Activity,
} from '../../features/activity';
import { active, activityProgress, awaitingPlay, isForeground, pillWorthy } from '../../features/activity/activity-model';
import { formatRelative } from '../../features/browse/browse-model';
import { findInstance, playInstance } from '../../features/instances/catalog';
import { EmptyLine } from '../../components/empty-state';
import { Icon } from '../../components/icon';
import { locale, t } from '../../localization';
import { taskFailureMessage } from '../../features/servers/errors';
import { transitionTo } from '../transition';
import { ActivityIcon } from './activity-icon';
import { percentText } from './format';
import { PlayingArt } from './playing-art';
import type { PlayingEntry } from './playing-model';
import './activity-panel.css';

/** How long a finished row stays in the panel. Failures stay until dismissed, and installs
 * stay under "Ready to play" until played or dismissed. */
const RECENT_WINDOW = 3 * 60_000;

const ORDER: Record<Activity['state'], number> = { running: 0, queued: 1, failed: 2, done: 2, cancelled: 2 };
/** Running, then queued (both oldest first), then finished (newest first). The ledger itself
 * reorders on every progress patch, which would make rows jump. */
function byPlace(a: Activity, b: Activity) {
  const order = ORDER[a.state] - ORDER[b.state];
  if (order) return order;
  return ORDER[a.state] < 2 ? a.startedAt - b.startedAt : (b.finishedAt ?? 0) - (a.finishedAt ?? 0);
}

/** Legacy rows without a structured stage: "Mods 47/112", else the step count. */
function stepText(activity: Activity): string {
  if (activity.step) return activity.step;
  if (activity.totalSteps) return t('activity.step-count', { count: activity.currentStep ?? 0, max: activity.totalSteps });
  return t('activity.working');
}

/** A task error as the user should read it: its own message when it has one, else as reported. */
function failureText(error: string): string {
  const message = taskFailureMessage(error);
  return message ? t(message) : error;
}

/** Keep diagnostics on one line until the user asks to read the full message. */
function ActivityError(props: { message: string }) {
  let text: HTMLSpanElement | undefined;
  const [expanded, setExpanded] = createSignal(false);
  const [overflowing, setOverflowing] = createSignal(false);
  onSettled(() => {
    if (!text) return;
    const observer = new ResizeObserver(() => {
      if (text) setOverflowing(text.scrollWidth > text.clientWidth);
    });
    observer.observe(text);
    return () => observer.disconnect();
  });
  return (
    <span data-vesta="activity-row-error" data-expanded={expanded() ? '' : undefined}>
      <span ref={(element: HTMLSpanElement) => (text = element)} data-vesta="activity-error-text">{props.message}</span>
      <Show when={overflowing() || expanded()}>
        <button type="button" data-vesta="activity-error-toggle" aria-expanded={expanded() ? "true" : "false"} onClick={() => setExpanded(!expanded())}>
          {t(expanded() ? 'activity.error-less' : 'activity.error-more')}
        </button>
      </Show>
    </span>
  );
}

/** The instance a row would open or play, only while it still exists (a deleted one never does). */
function liveInstance(activity: Activity) {
  if (activity.kind === 'instance_delete') return undefined;
  const id = activity.target?.instanceId;
  return id && findInstance(id) ? id : undefined;
}

const routeOf = (activity: Activity) => {
  if (activity.kind === 'instance_delete') return undefined;
  if (activity.target?.route) return activity.target.route;
  const id = liveInstance(activity);
  return id ? `/library/${id}` : undefined;
};

function RowTitle(props: { activity: Activity; text: string; onNavigate: () => void }) {
  return (
    <Show
      when={routeOf(props.activity)}
      fallback={<span data-vesta="activity-row-title" data-tip-overflow>{props.text}</span>}
    >
      {(to) => (
        <button
          type="button"
          data-vesta="activity-row-title"
          data-tip-overflow
          onClick={() => {
            props.onNavigate();
            transitionTo(to());
          }}
        >
          {props.text}
        </button>
      )}
    </Show>
  );
}

/** Running or queued: title and percentage, a full-width bar, then the stage and its counter. */
function LiveRow(props: { activity: Activity; onNavigate: () => void; animateRow: () => boolean }) {
  const enter = untrack(() => props.animateRow());
  const value = () => activityProgress(props.activity);
  const queued = () => props.activity.state === 'queued';
  return (
    <li data-vesta="activity-row" data-enter={enter ? '' : undefined} data-state={props.activity.state}>
      <ActivityIcon activity={props.activity} size="row" />
      <div data-vesta="activity-row-line">
        <RowTitle activity={props.activity} text={props.activity.title} onNavigate={props.onNavigate} />
        <Show when={!queued() && value() !== undefined}>
          <span data-vesta="activity-row-percent">{percentText(value()!)}</span>
        </Show>
        <Show when={props.activity.cancellable}>
          <IconButton
            class="activity-row-cancel"
            variant="ghost"
            size="sm"
            label={t('activity.cancel', { title: props.activity.title })}
            icon={<Icon name="icons/actions/close" size={12} />}
            onClick={() => void cancelActivity(props.activity.id).catch(() => undefined)}
          />
        </Show>
      </div>
      <Progress
        class="activity-row-progress"
        value={queued() ? 0 : value() === undefined ? undefined : value()! * 100}
        aria-label={props.activity.title}
      />
      <div data-vesta="activity-row-status">
        <span data-vesta="activity-row-stage" data-tip-overflow>
          {queued() ? t('activity.queued') : (props.activity.stageLabel ?? stepText(props.activity))}
        </span>
        <Show when={!queued() && props.activity.counter}>
          <span data-vesta="activity-row-counter">{props.activity.counter}</span>
        </Show>
      </div>
    </li>
  );
}

/** Finished or cancelled: one quiet line in past tense, with Play only when it still applies.
 * A ready install can also be dismissed, which ends its wait in the pill. */
function RecentRow(props: { activity: Activity; now: number; ready?: boolean; onNavigate: () => void; animateRow: () => boolean }) {
  const enter = untrack(() => props.animateRow());
  const ago = () =>
    formatRelative(new Date(props.activity.finishedAt ?? props.now).toISOString(), props.now, locale());
  const cancelled = () => props.activity.state === 'cancelled';
  const playable = () =>
    !cancelled() && props.activity.action === 'play' ? liveInstance(props.activity) : undefined;
  return (
    <li data-vesta="activity-recent-row" data-enter={enter ? '' : undefined} data-state={props.activity.state}>
      <ActivityIcon activity={props.activity} />
      <Icon name={cancelled() ? 'icons/actions/close' : 'icons/controls/check'} size={11} />
      <RowTitle
        activity={props.activity}
        text={cancelled() ? props.activity.title : (props.activity.doneTitle ?? props.activity.title)}
        onNavigate={props.onNavigate}
      />
      <span data-vesta="activity-recent-time">
        {cancelled() ? t('activity.cancelled-ago', { time: ago() }) : ago()}
      </span>
      <Show when={playable()}>
        {(id) => (
          <Button
            size="sm"
            tone="accent"
            icon={<Icon name="icons/actions/play" size={10} />}
            onClick={() => playInstance(id())}
          >
            {t('common.play')}
          </Button>
        )}
      </Show>
      <Show when={props.ready}>
        <IconButton
          class="activity-row-cancel"
          variant="ghost"
          size="sm"
          label={t('activity.ready-dismiss', {
            title: findInstance(props.activity.target?.instanceId)?.instance.name ?? props.activity.subject?.name ?? props.activity.title,
          })}
          icon={<Icon name="icons/actions/close" size={12} />}
          onClick={() => dismissActivity(props.activity.id)}
        />
      </Show>
    </li>
  );
}

/** Failed: stays until dismissed, with the error, Retry when the job can run again, and a way
 * to the instance when it still exists. */
function FailedRow(props: { activity: Activity; onNavigate: () => void; animateRow: () => boolean }) {
  const enter = untrack(() => props.animateRow());
  const route = () => routeOf(props.activity);
  return (
    <li data-vesta="activity-row" data-enter={enter ? '' : undefined} data-state="failed">
      <ActivityIcon activity={props.activity} size="row" />
      <div data-vesta="activity-row-line">
        <RowTitle activity={props.activity} text={props.activity.failTitle ?? props.activity.title} onNavigate={props.onNavigate} />
        <Show when={props.activity.retryable}>
          <Button size="sm" variant="outline" onClick={() => retryActivity(props.activity.id)}>
            {t('common.retry')}
          </Button>
        </Show>
        <Show when={route()}>
          {(to) => (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                props.onNavigate();
                transitionTo(to());
              }}
            >
              {t('activity.open')}
            </Button>
          )}
        </Show>
        <IconButton
          class="activity-row-cancel"
          variant="ghost"
          size="sm"
          label={t('activity.inbox-dismiss')}
          icon={<Icon name="icons/actions/close" size={12} />}
          onClick={() => clearFinishedActivities([props.activity.id])}
        />
      </div>
      <div data-vesta="activity-row-status">
        <Icon name="icons/status/error" size={11} />
        <ActivityError message={props.activity.error ? failureText(props.activity.error) : t('activity.failed')} />
      </div>
    </li>
  );
}

/** Stops a game at once, the same way as the card and header Stop. */
function stopPlaying(id: string) {
  if (findInstance(id)?.state.kind === 'running') playInstance(id);
}

/** A game being played: its art and name (which opens the instance), and Stop. */
function PlayingRow(props: { entry: PlayingEntry; onNavigate: () => void; animateRow: () => boolean }) {
  const enter = untrack(() => props.animateRow());
  return (
    <li data-vesta="activity-recent-row" data-enter={enter ? '' : undefined} data-state="playing">
      <PlayingArt entry={props.entry} />
      <button
        type="button"
        data-vesta="activity-row-title"
        data-tip-overflow
        onClick={() => {
          props.onNavigate();
          transitionTo(`/library/${props.entry.id}`);
        }}
      >
        {props.entry.name}
      </button>
      <Button
        size="sm"
        variant="outline"
        aria-label={t('activity.stop-playing', { title: props.entry.name })}
        icon={<Icon name="icons/actions/stop" size={10} />}
        onClick={() => stopPlaying(props.entry.id)}
      >
        {t('instance.stop')}
      </Button>
    </li>
  );
}

/** The activity panel under the status pill: games being played, then real work. */
export function ActivityPanel(props: { onNavigate: () => void; playing: () => readonly PlayingEntry[]; animateRow: () => boolean }) {
  // Relative times ("2 minutes ago") only need to move while the panel is open.
  const [now, setNow] = createSignal(Date.now(), { name: 'activityPanelClock' });
  onSettled(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  });

  const foreground = createMemo(() => activities().filter((row) => isForeground(row)), {
    name: 'activityPanelForeground',
  });
  // Quick jobs confirm where they happen; only their failures reach this panel. Background
  // chores list after the user's own work while they run, and only their failures stay.
  const live = createMemo(() => [
    ...foreground().filter((row) => active(row) && pillWorthy(row)).sort(byPlace),
    ...[...backgroundActivities()].sort(byPlace),
  ], { name: 'activityPanelLive' });
  const failed = createMemo(() => activities().filter((row) => row.state === 'failed').sort(byPlace), {
    name: 'activityPanelFailed',
  });
  // Finished work is a short receipt, not a history: it leaves the panel a few minutes later.
  // Unplayed installs wait in their own section instead (newest first, live instances only).
  const recent = createMemo(
    () =>
      foreground()
        .filter((row) => (row.state === 'done' || row.state === 'cancelled') && pillWorthy(row) && !awaitingPlay(row)
          && now() - (row.finishedAt ?? 0) < RECENT_WINDOW)
        .sort(byPlace),
    { name: 'activityPanelRecent' },
  );
  const hasFinished = () => readyActivities().length > 0 || recent().length > 0 || failed().length > 0;
  const empty = () =>
    !props.playing().length && !live().length && !failed().length && !readyActivities().length && !recent().length;

  return (
    <div data-vesta="activity-panel">
      <Show when={hasFinished()}>
        <Button
          class="activity-panel-clear"
          size="sm"
          variant="ghost"
          onClick={clearFinished}
        >
          {t('activity.clear-finished')}
        </Button>
      </Show>

      <Show when={activityError()}>
        <p data-vesta="activity-panel-error" role="alert">{activityError()}</p>
      </Show>

      <Show when={!empty()} fallback={<EmptyLine>{t('activity.empty')}</EmptyLine>}>
        <Show when={props.playing().length}>
          <section data-vesta="activity-recent" data-section="playing">
            <h3 data-vesta="activity-section-title">{t('activity.playing-section')}</h3>
            <ul data-vesta="activity-recent-rows">
              <For each={props.playing()} keyed={(row) => row.id}>
                {(row) => <PlayingRow entry={row()} onNavigate={props.onNavigate} animateRow={props.animateRow} />}
              </For>
            </ul>
          </section>
        </Show>
        <Show when={live().length || failed().length}>
          <ul data-vesta="activity-rows">
            <For each={failed()} keyed={(row) => row.id}>
              {(row) => <FailedRow activity={row()} onNavigate={props.onNavigate} animateRow={props.animateRow} />}
            </For>
            <For each={live()} keyed={(row) => row.id}>
              {(row) => <LiveRow activity={row()} onNavigate={props.onNavigate} animateRow={props.animateRow} />}
            </For>
          </ul>
        </Show>
        <Show when={readyActivities().length}>
          <section data-vesta="activity-recent" data-section="ready">
            <h3 data-vesta="activity-section-title">{t('activity.ready-to-play')}</h3>
            <ul data-vesta="activity-recent-rows">
              <For each={readyActivities()} keyed={(row) => row.id}>
                {(row) => <RecentRow activity={row()} now={now()} ready onNavigate={props.onNavigate} animateRow={props.animateRow} />}
              </For>
            </ul>
          </section>
        </Show>
        <Show when={recent().length}>
          <section data-vesta="activity-recent">
            <h3 data-vesta="activity-section-title">{t('activity.recent')}</h3>
            <ul data-vesta="activity-recent-rows">
              <For each={recent()} keyed={(row) => row.id}>
                {(row) => <RecentRow activity={row()} now={now()} onNavigate={props.onNavigate} animateRow={props.animateRow} />}
              </For>
            </ul>
          </section>
        </Show>
      </Show>
    </div>
  );
}
