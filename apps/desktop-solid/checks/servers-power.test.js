// Turning a server on and off: button wording, failures in words, skipped automation runs and
// the fixture's rules.
import { describe, expect, test } from 'bun:test';
import { deferAction } from '../ui/components/toast/deferred-action';
import { createPowerChanges } from '../src/features/servers/power-changes';
import { powerFailure, turnOffLabel } from '../src/features/servers/power-model';
import { errorMessage } from '../src/features/servers/errors';
import { fixtureDisabled } from '../src/features/servers/fixtures-manage';

describe('[power] wording', () => {
  test('turning off a running game says it also stops it', () => {
    expect(turnOffLabel({ status: { state: 'running' } })).toBe('servers.power.turn-off-stop');
    expect(turnOffLabel({ status: { state: 'stopping' } })).toBe('servers.power.turn-off-stop');
    expect(turnOffLabel({ status: { state: 'stopped' } })).toBe('servers.power.turn-off');
    expect(turnOffLabel({ status: null })).toBe('servers.power.turn-off');
  });

  test('every refusal the Host names reads plainly', () => {
    expect(powerFailure({ code: 'conflict', reason: 'backup_job_active' })).toBe('servers.power.error-backup');
    expect(powerFailure({ code: 'conflict', reason: 'restore_job_active' })).toBe('servers.power.error-restore');
    expect(powerFailure({ code: 'conflict', reason: 'server_busy' })).toBe('servers.power.error-busy');
    expect(powerFailure({ code: 'conflict', reason: 'server_disable_pending' })).toBe('servers.power.error-pending');
    expect(powerFailure({ code: 'server_busy', reason: 'worker_unavailable' })).toBe('servers.power.error-worker');
    // Anywhere else a turned off server refuses work, it says why.
    expect(errorMessage({ code: 'conflict', reason: 'server_disabled' })).toBe('servers.power.error-disabled');
  });

  test('a run skipped while off says so in run history', async () => {
    // Run history maps the Host's outcome code to this message (automation-shared.ts).
    const source = await Bun.file(new URL('../src/pages/servers/tabs/automation-shared.ts', import.meta.url)).text();
    expect(source).toContain("server_disabled: 'server-automation.skipped-off'");
    const { createFluentBundle, formatMessage } = await import('../src/localization/catalog.ts');
    const ftl = await Bun.file(new URL('../src/localization/locales/en/server-automation.ftl', import.meta.url)).text();
    expect(formatMessage(createFluentBundle('en', [ftl]), 'server-automation.skipped-off', {})).toBe('Skipped because the server was off');
  });
});

describe('[power] busy Host', () => {
  test('a brief server_busy is tried again, other refusals are not', async () => {
    const { retryWhileBusy } = await import('../src/features/servers/power-model');
    const waits = [];
    const wait = async (ms) => { waits.push(ms); };
    let tries = 0;
    const result = await retryWhileBusy(async () => {
      tries += 1;
      if (tries < 3) throw { code: 'conflict', reason: 'server_busy' };
      return 'off';
    }, wait);
    expect(result).toBe('off');
    expect(tries).toBe(3);
    expect(waits).toEqual([500, 1000]);

    let backup = 0;
    await expect(retryWhileBusy(async () => { backup += 1; throw { code: 'conflict', reason: 'backup_job_active' }; }, wait))
      .rejects.toMatchObject({ reason: 'backup_job_active' });
    expect(backup).toBe(1);

    let local = 0;
    await expect(retryWhileBusy(async () => { local += 1; throw { code: 'server_busy', reason: 'server_busy', localPressure: true }; }, wait))
      .rejects.toMatchObject({ localPressure: true });
    expect(local).toBe(1);
  });

  test('a Host that stays busy gives up with its answer', async () => {
    const { retryWhileBusy } = await import('../src/features/servers/power-model');
    let tries = 0;
    await expect(retryWhileBusy(async () => { tries += 1; throw { code: 'conflict', reason: 'server_busy' }; }, async () => {}))
      .rejects.toMatchObject({ reason: 'server_busy' });
    expect(tries).toBe(6);
  });
});

describe('[power] fixture', () => {
  test('switches with versions, refuses while a backup runs, and lists the server as off', async () => {
    const { createFixtureServers } = await import('../src/features/servers/fixtures');
    const api = createFixtureServers({ latencyMs: 0, machineServer: true });
    const id = 'host-people:srv-lobby';
    const state = await api.serverEnabled(id);
    expect(state).toMatchObject({ enabled: true, canManage: true });
    await expect(api.setServerEnabled(id, false, 'stale', 'i')).rejects.toMatchObject({ code: 'stale_target' });
    const off = await api.setServerEnabled(id, false, state.version, 'i');
    expect(off.enabled).toBe(false);
    expect(fixtureDisabled.has(id)).toBe(true);
    const on = await api.setServerEnabled(id, true, off.version, 'i');
    expect(on.enabled).toBe(true);
    expect(fixtureDisabled.has(id)).toBe(false);
    await api.backupRun(id, 'daily', 'b');
    await expect(api.setServerEnabled(id, false, on.version, 'i')).rejects.toMatchObject({ reason: 'backup_job_active' });
  });
});

describe('[power] Undo', () => {
  for (const enabled of [true, false]) {
    const action = enabled ? 'turn on' : 'turn off';

    test(`${action} waits for Undo before writing to the Host`, async () => {
      const power = createPowerChanges();
      const calls = [];
      const defer = (callbacks) => {
        callbacks.apply();
        return deferAction({ ...callbacks, delay: 0, onCommit() {} });
      };
      const id = 'host:srv';
      power.switchTo(id, enabled, !enabled, defer, async () => { calls.push(enabled); }, () => {});
      expect(power.active(id)).toMatchObject({ enabled, phase: 'undo' });
      expect(calls).toEqual([]);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(calls).toEqual([enabled]);
      expect(power.active(id)).toBeUndefined();
    });

    test(`${action} can be reversed from another control without writing`, async () => {
      const power = createPowerChanges();
      const calls = [];
      const defer = (callbacks) => {
        callbacks.apply();
        return deferAction({ ...callbacks, delay: 0, onCommit() {} });
      };
      const id = 'host:srv';
      const write = async () => { calls.push(enabled); };
      power.switchTo(id, enabled, !enabled, defer, write, () => {});
      power.switchTo(id, !enabled, !enabled, defer, write, () => {});
      expect(power.active(id)).toBeUndefined();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(calls).toEqual([]);
    });
  }

  test('the toast Undo action restores the prior state', async () => {
    const power = createPowerChanges();
    let undo;
    const calls = [];
    power.switchTo('host:srv', true, false, (callbacks) => {
      callbacks.apply();
      undo = deferAction({ ...callbacks, delay: 0, onCommit() {} });
      return undo;
    }, async () => { calls.push(true); }, () => {});
    undo();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(power.active('host:srv')).toBeUndefined();
    expect(calls).toEqual([]);
  });
});
