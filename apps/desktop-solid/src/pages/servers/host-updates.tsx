// Machine settings: seamless Vesta Host updates & automation (`host-updates` capability).
// Shows current version, 1-click live update with impact preview, staging progress,
// preparing/draining blockers with cancel, calm cutover reconnect state, automatic
// rollback notice, pending supervisor updates, and Host-level update automation policy.
import { Badge, Button, Progress, Select, Switch } from '@vesta/ui';
import { For, Show, createEffect, createSignal, onSettled } from 'solid-js';
import { Icon } from '../../components/icon';
import { SettingRow } from '../../components/setting-row';
import { t } from '../../localization';
import { toServerError } from '../../features/servers/errors';
import { hostCommand, hostInfo } from '../../features/servers/hosts-store';
import type { ServerCommandError } from '../../features/servers/native';
import type {
  HostUpdateChannel,
  HostUpdateMode,
  HostUpdatePolicyPatch,
  HostUpdateStatus,
} from '../../features/servers/native-hosts';
import { Card as Panel } from '../settings/parts';
import { ServerErrorNote } from './parts';

const ACTIVE_POLL_MS = 1000;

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

  onSettled(() => void load());

  createEffect(() => isActivePhase(), (active) => {
    if (!active) return;
    const timer = setInterval(() => void load(), ACTIVE_POLL_MS);
    return () => clearInterval(timer);
  });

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
            : t('vesta-server.host.checking')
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
        <Show when={error()}>
          {(err) => <ServerErrorNote error={err()} />}
        </Show>

        <Show when={status()}>
          {(current) => {
            const phase = () => current().phase;
            const available = () => current().available;
            const outcome = () => current().lastOutcome;
            const rolledBack = () => outcome()?.state === 'rolled_back';

            return (
              <div data-vesta="host-updates">
                <Show when={rolledBack() && outcome()?.failedVersion}>
                  <p data-vesta="server-muted" class="server-panel-note">
                    {t('vesta-server.updates.rolled-back', {
                      failed: outcome()!.failedVersion!,
                      active: outcome()!.activeVersion,
                    })}
                    {outcome()?.reason ? ` (${outcome()!.reason})` : ''}
                  </p>
                </Show>

                <Show when={phase().phase === 'staging' ? (phase() as Extract<HostUpdateStatus['phase'], { phase: 'staging' }>) : undefined}>
                  {(st) => {
                    const pct = () => {
                      const total = st().totalBytes;
                      return total && total > 0 ? Math.min(100, (st().progressBytes / total) * 100) : 0;
                    };
                    return (
                      <div>
                        <Progress
                          size="sm"
                          value={pct()}
                          label={t('vesta-server.updates.staging', { version: st().targetVersion })}
                        />
                        <Show when={props.canManage}>
                          <Button size="sm" variant="ghost" disabled={busy() !== null} onClick={() => void cancelUpdate()}>
                            {t('vesta-server.updates.cancel')}
                          </Button>
                        </Show>
                      </div>
                    );
                  }}
                </Show>

                <Show when={phase().phase === 'preparing' ? (phase() as Extract<HostUpdateStatus['phase'], { phase: 'preparing' }>) : undefined}>
                  {(prep) => (
                    <div>
                      <p data-vesta="server-muted" class="server-panel-note">
                        {t('vesta-server.updates.preparing', { version: prep().targetVersion })}
                      </p>
                      <Show when={prep().blockers.length > 0}>
                        <ul>
                          <For each={prep().blockers}>
                            {(blocker) => <li>{blocker.label}</li>}
                          </For>
                        </ul>
                      </Show>
                      <Show when={props.canManage}>
                        <Button size="sm" variant="ghost" disabled={busy() !== null} onClick={() => void cancelUpdate()}>
                          {t('vesta-server.updates.cancel')}
                        </Button>
                      </Show>
                    </div>
                  )}
                </Show>

                <Show when={phase().phase === 'cutover' ? (phase() as Extract<HostUpdateStatus['phase'], { phase: 'cutover' }>) : undefined}>
                  {(cut) => (
                    <p data-vesta="server-muted" class="server-panel-note">
                      {t('vesta-server.updates.cutover', { version: cut().targetVersion })}
                    </p>
                  )}
                </Show>

                <Show when={phase().phase === 'idle'}>
                  <Show
                    when={available()}
                    fallback={
                      <Show when={!rolledBack()}>
                        <p data-vesta="server-muted" class="server-panel-note">
                          {t('vesta-server.updates.up-to-date')}
                        </p>
                      </Show>
                    }
                  >
                    {(avail) => (
                      <SettingRow
                        label={t('vesta-server.updates.available', { version: avail().version })}
                        description={
                          avail().impact.zeroDowntime
                            ? (avail().staged
                                ? `${t('vesta-server.updates.staged')} ${t('vesta-server.updates.zero-downtime')}`
                                : t('vesta-server.updates.zero-downtime'))
                            : t('vesta-server.updates.requires-restart')
                        }
                      >
                        <Show when={props.canManage}>
                          <Button
                            size="sm"
                            disabled={busy() !== null}
                            onClick={() => void applyNow()}
                          >
                            {t('vesta-server.updates.apply')}
                          </Button>
                        </Show>
                      </SettingRow>
                    )}
                  </Show>
                </Show>

                <Show when={current().pendingSupervisors.length > 0}>
                  <p data-vesta="server-muted" class="server-panel-note">
                    <Badge variant="soft">
                      {t('vesta-server.updates.pending-supervisors', {
                        count: current().pendingSupervisors.length,
                      })}
                    </Badge>
                  </p>
                </Show>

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
