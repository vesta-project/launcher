// Startup: what Minecraft does when Vesta Server starts, how long it waits first, and what
// happened last time, in plain words.
import type { MessageId } from '../../localization/messages';
import type { OnAgentStart, StartupReport } from './native-presence';

export const STARTUP_DELAY_MAX = 3600;
/** Quick picks for the wait; anything else in range is a custom wait. */
export const DELAY_PRESETS: readonly number[] = [0, 30, 60, 120, 300];

export const ON_AGENT_START: readonly OnAgentStart[] = ['restore_previous', 'stay_stopped', 'sleep', 'start'];

export const onAgentStartLabels: Record<OnAgentStart, MessageId> = {
  restore_previous: 'servers.presence.agent-start-restore-previous',
  stay_stopped: 'servers.presence.agent-start-stay-stopped',
  sleep: 'servers.presence.agent-start-sleep',
  start: 'servers.presence.agent-start-start',
};

/** A wait the server accepts: whole seconds from 0 to an hour. */
export const delayValid = (seconds: number) => Number.isInteger(seconds) && seconds >= 0 && seconds <= STARTUP_DELAY_MAX;

/** "Right away", "Wait 30 seconds", "Wait 2 minutes". Minutes only when they are whole. */
export function delayText(seconds: number): { message: MessageId; count: number } {
  if (seconds <= 0) return { message: 'servers.startup.delay-none', count: 0 };
  if (seconds % 60 === 0) return { message: 'servers.startup.delay-minutes', count: seconds / 60 };
  return { message: 'servers.startup.delay-seconds', count: seconds };
}

export const isPresetDelay = (seconds: number) => DELAY_PRESETS.includes(seconds);

export type ReportTone = 'success' | 'neutral' | 'warning' | 'danger';
export interface ReportCopy { message: MessageId; tone: ReportTone; errorCode: string | null }

const applied: Record<StartupReport['appliedAction'], MessageId> = {
  start: 'servers.startup.report-started',
  sleep: 'servers.startup.report-slept',
  stay_stopped: 'servers.startup.report-stopped',
};
const failed: Record<StartupReport['appliedAction'], MessageId> = {
  start: 'servers.startup.report-start-failed',
  sleep: 'servers.startup.report-sleep-failed',
  stay_stopped: 'servers.startup.report-stop-failed',
};

/** What happened the last time Vesta Server started, or null before it has. */
export function startupReportCopy(report: StartupReport | null | undefined): ReportCopy | null {
  if (!report) return null;
  switch (report.outcome) {
    case 'applied': return { message: applied[report.appliedAction], tone: 'success', errorCode: null };
    case 'already_running': return { message: 'servers.startup.report-already-running', tone: 'neutral', errorCode: null };
    case 'pending': return { message: report.appliedAction === 'start' ? 'servers.startup.report-pending-start' : 'servers.startup.report-pending', tone: 'neutral', errorCode: null };
    case 'failed': return { message: failed[report.appliedAction], tone: 'danger', errorCode: report.errorCode };
    default: return { message: 'servers.startup.report-unknown', tone: 'neutral', errorCode: report.errorCode };
  }
}
