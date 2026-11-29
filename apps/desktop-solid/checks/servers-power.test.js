// Turning a server on and off: button wording, failures in words, skipped automation runs, the
// fixture's rules, the instant switch and the warning before a running game stops.
import { describe, expect, test } from 'bun:test';
import { createPowerChanges } from '../src/features/servers/power-changes';
import { powerFailure, turnOffLabel, turnOffStopsGame } from '../src/features/servers/power-model';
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

describe('[power] instant switch', () => {
  for (const enabled of [true, false]) {
    const action = enabled ? 'turn on' : 'turn off';

    test(`${action} writes to the Host at once, with no Undo window`, async () => {
      const power = createPowerChanges();
      const calls = [];
      let done = 0;
      const id = 'host:srv';
      let finish;
      const written = new Promise((resolve) => { finish = resolve; });
      const run = power.switchTo(id, enabled, !enabled, async () => { calls.push(enabled); await written; }, () => {}, () => { done += 1; });
      // Sent synchronously on the click, and shown as on its way.
      expect(calls).toEqual([enabled]);
      expect(power.active(id)).toEqual({ enabled, phase: 'writing' });
      finish();
      await run;
      expect(power.active(id)).toBeUndefined();
      expect(done).toBe(1);
    });

    test(`${action} sends one write at a time and skips a switch to the current state`, async () => {
      const power = createPowerChanges();
      const calls = [];
      const id = 'host:srv';
      const write = async () => { calls.push(enabled); };
      const first = power.switchTo(id, enabled, !enabled, write, () => {});
      await power.switchTo(id, !enabled, enabled, write, () => {});
      await first;
      await power.switchTo(id, enabled, enabled, write, () => {});
      expect(calls).toEqual([enabled]);
    });
  }

  test('a refused switch clears its pending state and reports why, without the done toast', async () => {
    const power = createPowerChanges();
    const errors = [];
    let done = 0;
    await power.switchTo('host:srv', false, true, async () => { throw { code: 'conflict', reason: 'backup_job_active' }; },
      (reason) => errors.push(reason), () => { done += 1; });
    expect(power.active('host:srv')).toBeUndefined();
    expect(errors).toEqual([{ code: 'conflict', reason: 'backup_job_active' }]);
    expect(done).toBe(0);
  });
});

describe('[power] running game warning', () => {
  test('only a running game asks before turning off', () => {
    expect(turnOffStopsGame({ status: { state: 'running' } })).toBe(true);
    expect(turnOffStopsGame({ status: { state: 'starting' } })).toBe(true);
    expect(turnOffStopsGame({ status: { state: 'stopped' } })).toBe(false);
    expect(turnOffStopsGame({ status: null })).toBe(false);
  });

  test('the warning names the stop and the player count when known', async () => {
    const { createFluentBundle, formatMessage } = await import('../src/localization/catalog.ts');
    const ftl = await Bun.file(new URL('../src/localization/locales/en/servers.ftl', import.meta.url)).text();
    const bundle = createFluentBundle('en', [ftl]);
    // Fluent wraps placeables in bidi isolation marks; compare the words.
    const say = (id, args) => formatMessage(bundle, id, args).replace(/[⁨⁩]/g, '');
    expect(say('servers.power.stop-title', { name: 'Lobby' })).toBe('Turn off Lobby?');
    expect(say('servers.power.stop-warning', {})).toContain('stops the game');
    expect(say('servers.power.stop-warning-players', { count: 3 })).toBe('3 players are on. Turning it off stops the game for everyone.');
    expect(say('servers.power.stop-warning-players', { count: 1 })).toBe('1 player is on. Turning it off stops the game for them.');
    expect(say('servers.power.stop-warning-players', { count: 0 })).toContain('nobody on');
  });

  test('the row asks only when the game is running, and the header has no Undo left', async () => {
    const menu = await Bun.file(new URL('../src/pages/servers/power-menu.tsx', import.meta.url)).text();
    expect(menu).toContain('if (power.stopsGame()) setConfirming(true);');
    const header = await Bun.file(new URL('../src/pages/servers/server-header.tsx', import.meta.url)).text();
    expect(header).not.toContain('power.undo');
  });
});
