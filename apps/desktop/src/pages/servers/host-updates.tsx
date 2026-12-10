// Machine settings: seamless Vesta Host updates & automation (`host-updates` capability).
// Shows current version, 1-click live update with impact preview, staging progress,
// preparing/draining blockers with cancel, calm cutover reconnect state, automatic
// rollback notice, pending supervisor updates, and Host-level update automation policy.
import { Button, Progress, Select, Switch } from '@vesta/ui';
import { For, Match, Show, Switch as PhaseSwitch, createEffect, createSignal, untrack } from 'solid-js';
import { Icon } from '../../components/icon';
import { SettingRow } from '../../components/setting-row';
import { t } from '../../localization';
import { toServerError } from '../../features/servers/errors';
import { hostUpdateNotice, type HostUpdateNotice } from '../../features/servers/host-events';
import { hostStreamLive } from '../../features/servers/host-stream-health';
import { hostCommand, hostInfo } from '../../features/servers/hosts-store';
import type { ServerCommandError } from '../../features/servers/native';
import type {
  ActiveWorkSummary,
  HostUpdateChannel,
  HostUpdateMode,
  HostUpdatePhase,
  HostUpdatePolicyPatch,
  HostUpdateStatus,
} from '../../features/servers/native-hosts';
import { Card as Panel } from '../settings/parts';
import { ServerErrorNote } from './parts';
import './host-updates.css';

const ACTIVE_POLL_MS = 1000;
const SUPERVISOR_POLL_MS = 5000;
/** While the machine's events stream is live, polling is only a safety net. */
const SAFETY_POLL_MS = 60_000;

export function HostUpdatesPanel(props: { hostId: string; canManage: boolean }) {
  const [status, setStatus] = createSignal<HostUpdateStatus | null>(null, { name: 'host-updates:status' });
  const [error, setError] = createSignal<ServerCommandError | null>(null, { name: 'host-updates:error' });
  const [busy, setBusy] = createSignal<'check' | 'apply' | 'cancel' | 'policy' | null>(null, { name: 'host-updates:busy' });
  const shown = () => !!hostInfo(props.hostId)?.capabilities.includes('host-updates');

  const isActivePhase = () => {
    const phase = status()?.phase.phase;
    return phase === 'staging' || phase === 'preparing' || phase === 'cutover';
  };

  const load = async () => {
    if (!shown()) return;
    try {
      const next = await hostCommand((client) => client.updateStatus(props.hostId));
      setStatus(next);
      setError(null);
    } catch (reason) {
      // During a planned cutover the Host reconnects in ~1-3s; keep the calm cutover banner
      // visible instead of flashing an offline error.
      if (status()?.phase.phase === 'cutover') return;
      setError(toServerError(reason));
    }
  };

  createEffect(shown, (visible) => {
    if (visible) void load();
  });

  // Events sent while the stream was down are gone: read the status again once it is back.
  let wasLive = untrack(() => hostStreamLive(props.hostId));
  createEffect(() => hostStreamLive(props.hostId), (live) => {
    const back = live && !wasLive;
    wasLive = live;
    if (back && shown()) void load();
  });

  /** Apply one `host.update` event the machine's stream delivered. */
  const applyNotice = (notice: HostUpdateNotice) => {
    const data = notice.data ?? {};
    const target = (value: unknown) => (typeof value === 'string' ? value : undefined);
    const patchPhase = (phase: (current: HostUpdateStatus) => HostUpdatePhase | undefined) => {
      const current = status();
      const next = current && phase(current);
      if (!next) return void load();
      setStatus({ ...current, phase: next });
      setError(null);
    };
    switch (notice.event) {
      case 'update.status':
        // A full status, the same body `update_status` reads.
        if (typeof data.currentVersion === 'string' && data.phase) {
          setStatus(data as unknown as HostUpdateStatus);
          setError(null);
        } else void load();
        break;
      case 'update.staging_progress': {
        const targetVersion = target(data.targetVersion);
        if (typeof data.progressBytes !== 'number' || !targetVersion) break;
        const totalBytes = typeof data.totalBytes === 'number' ? data.totalBytes : null;
        patchPhase((current) => current.phase.phase === 'idle' || current.phase.phase === 'staging'
          ? { phase: 'staging', targetVersion, progressBytes: data.progressBytes as number, totalBytes }
          : undefined);
        break;
      }
      case 'update.draining': {
        const targetVersion = target(data.targetVersion);
        if (!targetVersion || !Array.isArray(data.blockers)) break;
        patchPhase((current) => {
          if (current.phase.phase === 'cutover') return undefined;
          const startedAtMs = current.phase.phase === 'preparing' ? current.phase.startedAtMs : Date.now();
          return { phase: 'preparing', targetVersion, startedAtMs, blockers: data.blockers as ActiveWorkSummary[] };
        });
        break;
      }
      case 'host.restarting': {
        const targetVersion = target(data.toVersion);
        if (targetVersion) patchPhase(() => ({ phase: 'cutover', targetVersion }));
        break;
      }
      case 'update.completed':
      case 'update.rolled_back':
        // The outcome rides on the status: read it, and the new version with it.
        void load();
        break;
    }
  };
  // An event that was already there when the panel opened is older than the read it just made.
  let seen = untrack(() => hostUpdateNotice(props.hostId));
  createEffect(() => hostUpdateNotice(props.hostId), (notice) => {
    if (!notice || notice === seen) return;
    seen = notice;
    if (shown()) applyNotice(notice);
  });

  // The stream tells us about changes while it is live; poll only as a safety net then.
  // Down or unsupported, poll at the normal pace. Idle with nothing pending needs no poll.
  createEffect(
    () => {
      const live = hostStreamLive(props.hostId);
      if (isActivePhase()) return live ? SAFETY_POLL_MS : ACTIVE_POLL_MS;
      return status()?.pendingSupervisors.length ? (live ? SAFETY_POLL_MS : SUPERVISOR_POLL_MS) : 0;
    },
    (interval) => {
      if (!interval) return;
      const timer = setInterval(() => {
        if (isActivePhase() || !busy()) void load();
      }, interval);
      return () => clearInterval(timer);
    },
  );

  const checkNow = async () => {
    if (busy() || !props.canManage) return;
    setBusy('check');
    setError(null);
    try {
      setStatus(await hostCommand((client) => client.updateCheck(props.hostId)));
    } catch (reason) {
      setError(toServerError(reason));
    } finally {
      setBusy(null);
    }
  };

  const applyNow = async () => {
    if (busy() || !props.canManage) return;
    setBusy('apply');
    setError(null);
    try {
      setStatus(await hostCommand((client) => client.updateApply(props.hostId)));
    } catch (reason) {
      setError(toServerError(reason));
    } finally {
      setBusy(null);
    }
  };

  const cancelUpdate = async () => {
    if (busy() || !props.canManage) return;
    setBusy('cancel');
    setError(null);
    try {
      setStatus(await hostCommand((client) => client.updateCancel(props.hostId)));
    } catch (reason) {
      setError(toServerError(reason));
    } finally {
      setBusy(null);
    }
  };

  const patchPolicy = async (patch: HostUpdatePolicyPatch) => {
    if (busy() || !props.canManage) return;
    setBusy('policy');
    setError(null);
    try {
      const policy = await hostCommand((client) => client.updatePolicy(props.hostId, patch));
      setStatus((cur) => (cur ? { ...cur, policy } : cur));
    } catch (reason) {
      setError(toServerError(reason));
    } finally {
      setBusy(null);
    }
  };

  const channelOptions = [
    { value: 'stable', label: t('vesta-server.updates.channel-stable') },
    { value: 'nightly', label: t('vesta-server.updates.channel-nightly') },
  ];

  const modeOptions = [
    { value: 'automatic', label: t('vesta-server.updates.mode-automatic') },
    { value: 'stage_and_notify', label: t('vesta-server.updates.mode-stage-and-notify') },
    { value: 'manual', label: t('vesta-server.updates.mode-manual') },
  ];

  return (
    <Show when={shown()}>
      <Panel
        title={t('vesta-server.updates.title')}
        description={
          status()
            ? t('vesta-server.updates.version', { version: status()!.currentVersion })
            : undefined
        }
        action={
          <Show when={props.canManage}>
            <Button
              size="sm"
              variant="ghost"
              icon={<Icon name="icons/actions/refresh" />}
              disabled={busy() !== null || isActivePhase()}
              onClick={() => void checkNow()}
            >
              {busy() === 'check' ? t('vesta-server.updates.checking') : t('vesta-server.updates.check')}
            </Button>
          </Show>
        }
      >
        <Show when={!status() && error()}>
          {(err) => <ServerErrorNote error={err()} />}
        </Show>

        <Show when={status()}>
          {(current) => {
            const phase = () => current().phase;
            const available = () => current().available;
            const recoveryRequired = () =>
              current().lastOutcome?.state === 'recovery_required'
              || current().lastError?.startsWith('update_recovery_required:');
            const outcome = () => {
              const result = current().lastOutcome;
              return result?.activeVersion === current().currentVersion ? result : undefined;
            };
            const rollback = () => {
              const result = outcome();
              return result?.state === 'rolled_back' && result.failedVersion !== current().currentVersion
                ? result.failedVersion : undefined;
            };
            const staging = () => {
              const step = phase();
              return step.phase === 'staging' ? step : undefined;
            };
            const preparing = () => {
              const step = phase();
              return step.phase === 'preparing' ? step : undefined;
            };
            const cutover = () => {
              const step = phase();
              return step.phase === 'cutover' ? step : undefined;
            };
            const canCancel = () => props.canManage && (staging() || preparing());

            return (
              <div data-vesta="host-updates">
                <div class="host-update-status">
                  <div class="host-update-copy" role="status">
                    <Show when={error()}>
                      {(err) => <ServerErrorNote error={err()} />}
                    </Show>
                    <PhaseSwitch>
                      <Match when={recoveryRequired()}>
                        <p data-tip={current().lastOutcome?.reason ?? current().lastError ?? undefined}>
                          {t('vesta-server.updates.recovery-required')}
                        </p>
                      </Match>
                      <Match when={staging()}>
                        {(step) => {
                          const percent = () => {
                            const total = step().totalBytes;
                            return total ? Math.min(100, step().progressBytes / total * 100) : undefined;
                          };
                          return (
                            <Progress
                              size="sm"
                              value={percent()}
                              label={t('vesta-server.updates.staging', { version: step().targetVersion })}
                            />
                          );
                        }}
                      </Match>
                      <Match when={preparing()}>
                        {(step) => (
                          <>
                            <p>{t('vesta-server.updates.preparing', { version: step().targetVersion })}</p>
                            <Show when={step().blockers.length}>
                              <ul>
                                <For each={step().blockers}>{(blocker) => <li>{blocker.label}</li>}</For>
                              </ul>
                            </Show>
                          </>
                        )}
                      </Match>
                      <Match when={cutover()}>
                        {(step) => <p>{t('vesta-server.updates.cutover', { version: step().targetVersion })}</p>}
                      </Match>
                      <Match when={busy() === 'check'}>
                        <p>{t('vesta-server.updates.checking')}</p>
                      </Match>
                      <Match when={available()}>
                        {(update) => (
                          <>
                            <p>{t('vesta-server.updates.available', { version: update().version })}</p>
                            <p data-vesta="server-muted">
                              {update().staged ? `${t('vesta-server.updates.staged')} ` : ''}
                              {t(update().impact.zeroDowntime ? 'vesta-server.updates.zero-downtime' : 'vesta-server.updates.requires-restart')}
                            </p>
                          </>
                        )}
                      </Match>
                      <Match when={rollback()}>
                        {(failed) => (
                          <p data-tip={outcome()?.reason ?? undefined}>
                            {t('vesta-server.updates.rolled-back', { failed: failed(), active: current().currentVersion })}
                          </p>
                        )}
                      </Match>
                      <Match when={outcome()?.state === 'completed'}>
                        <p>{t('vesta-server.updates.completed', { version: current().currentVersion })}</p>
                      </Match>
                      <Match when={current().lastCheckedAtMs && !current().lastError && !error()}>
                        <p>{t('vesta-server.updates.up-to-date')}</p>
                      </Match>
                    </PhaseSwitch>
                    <Show when={phase().phase === 'idle' && !recoveryRequired() && !rollback() && current().lastError}>
                      {(reason) => (
                        <p data-vesta="server-muted">
                          {reason() === 'update_rollback_refused'
                            ? t('vesta-server.updates.release-already-used')
                            : t('vesta-server.updates.failed', { reason: reason() })}
                        </p>
                      )}
                    </Show>
                    <Show when={phase().phase === 'idle' && current().pendingSupervisors.length > 0}>
                      <p data-vesta="server-muted">
                        {t('vesta-server.updates.pending-supervisors', { count: current().pendingSupervisors.length })}
                      </p>
                    </Show>
                  </div>
                  <div class="host-update-action">
                    <Show when={canCancel()}>
                      <Button size="sm" variant="ghost" disabled={busy() !== null} onClick={() => void cancelUpdate()}>
                        {t('vesta-server.updates.cancel')}
                      </Button>
                    </Show>
                    <Show when={props.canManage && phase().phase === 'idle' && !recoveryRequired() && available()}>
                      <Button size="sm" disabled={busy() !== null || current().lastError === 'update_rollback_refused'} onClick={() => void applyNow()}>
                        {t('vesta-server.updates.apply')}
                      </Button>
                    </Show>
                  </div>
                </div>

                <Show when={props.canManage}>
                  <SettingRow
                    label={t('vesta-server.updates.mode')}
                    description={t('vesta-server.updates.mode-help')}
                  >
                    <Select
                      size="sm"
                      aria-label={t('vesta-server.updates.mode')}
                      options={modeOptions}
                      value={current().policy.mode}
                      disabled={busy() === 'policy'}
                      onChange={(value: string) => void patchPolicy({ mode: value as HostUpdateMode })}
                    />
                  </SettingRow>
                  <SettingRow
                    label={t('vesta-server.updates.channel')}
                    description={t('vesta-server.updates.channel-help')}
                  >
                    <Select
                      size="sm"
                      aria-label={t('vesta-server.updates.channel')}
                      options={channelOptions}
                      value={current().policy.channel}
                      disabled={busy() === 'policy'}
                      onChange={(value: string) => void patchPolicy({ channel: value as HostUpdateChannel })}
                    />
                  </SettingRow>
                  <SettingRow
                    label={t('vesta-server.updates.auto-stage')}
                    description={t('vesta-server.updates.auto-stage-help')}
                  >
                    <Switch
                      size="sm"
                      aria-label={t('vesta-server.updates.auto-stage')}
                      checked={current().policy.autoStage}
                      disabled={busy() === 'policy'}
                      onChange={(on: boolean) => void patchPolicy({ autoStage: on })}
                    />
                  </SettingRow>
                </Show>
              </div>
            );
          }}
        </Show>
      </Panel>
    </Show>
  );
}
