import { describe, expect, test } from 'bun:test';
import { DELAY_PRESETS, delayText, delayValid, isPresetDelay, startupReportCopy } from '../src/features/servers/startup-model';

const report = (outcome, appliedAction = 'start', errorCode = null) => ({ atMs: 0, appliedAction, outcome, errorCode });

describe('[startup] wait before starting', () => {
  test('reads as words, minutes only when whole', () => {
    expect(delayText(0)).toEqual({ message: 'servers.startup.delay-none', count: 0 });
    expect(delayText(30)).toEqual({ message: 'servers.startup.delay-seconds', count: 30 });
    expect(delayText(120)).toEqual({ message: 'servers.startup.delay-minutes', count: 2 });
    expect(delayText(90)).toEqual({ message: 'servers.startup.delay-seconds', count: 90 });
  });

  test('accepts whole seconds up to an hour and knows its presets', () => {
    expect([0, 1, 3600].every(delayValid)).toBe(true);
    expect([-1, 3601, 1.5, Number.NaN].some(delayValid)).toBe(false);
    expect(DELAY_PRESETS.every(delayValid)).toBe(true);
    expect(isPresetDelay(30)).toBe(true);
    expect(isPresetDelay(45)).toBe(false);
  });
});

describe('[startup] last startup report', () => {
  test('nothing to say before the first start', () => {
    expect(startupReportCopy(null)).toBe(null);
  });

  test('says what was applied for each action', () => {
    expect(startupReportCopy(report('applied', 'start'))).toEqual({ message: 'servers.startup.report-started', tone: 'success', errorCode: null });
    expect(startupReportCopy(report('applied', 'sleep')).message).toBe('servers.startup.report-slept');
    expect(startupReportCopy(report('applied', 'stay_stopped')).message).toBe('servers.startup.report-stopped');
    expect(startupReportCopy(report('already_running')).tone).toBe('neutral');
    expect(startupReportCopy(report('pending', 'start')).message).toBe('servers.startup.report-pending-start');
    expect(startupReportCopy(report('pending', 'sleep')).message).toBe('servers.startup.report-pending');
  });

  test('a failure keeps its code for the plain reason', () => {
    expect(startupReportCopy(report('failed', 'start', 'game_port_in_use'))).toEqual({ message: 'servers.startup.report-start-failed', tone: 'danger', errorCode: 'game_port_in_use' });
    expect(startupReportCopy(report('mystery', 'start', 'x')).message).toBe('servers.startup.report-unknown');
  });
});
