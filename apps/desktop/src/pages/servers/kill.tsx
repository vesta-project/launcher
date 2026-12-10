// Force kill, shared by the header, server cards and rail pins: the confirm dialog, the
// primary button that shows a start in progress and arms Kill on hover or focus, and the
// menu action. A Host with one-request force stop gets a plain confirm, and menu items run
// at once; older Hosts keep the two-step prepare and confirm.
import { Button, Dialog, Tooltip, toast } from '@vesta/ui';
import { Show, createEffect, createSignal, untrack } from 'solid-js';
import { Icon } from '../../components/icon';
import { t } from '../../localization';
import { errorMessage, toServerError } from '../../features/servers/errors';
import { hostIdOf } from '../../features/servers/host-model';
import { hostInfo } from '../../features/servers/hosts-store';
import { lifecycleControls, newIntentId } from '../../features/servers/model';
import { putOperations, serverCommand, useServersClock } from '../../features/servers/store';
import type { ServerCommandError, ServerSnapshot } from '../../features/servers/native';
import { ServerErrorNote } from './parts';

/** Whether this server's Host force stops in one request, with no prepared confirmation. */
export const forceStopInOneStep = (snapshot: ServerSnapshot) => {
  const host = hostIdOf(snapshot);
  return !!host && !!hostInfo(host)?.capabilities?.includes('server-power-v1');
};

/** Force stop the run `generation` names, in one request. A newer run is left alone. */
async function forceStop(snapshot: ServerSnapshot, generation: string) {
  const id = snapshot.connection.id;
  const operation = await serverCommand((client) => client.forceStop(id, generation, newIntentId()));
  putOperations(id, [{ ...operation, intent: operation.intent ?? 'lifecycle.kill' }]);
}

/**
 * Force kill from a menu: it runs at once where the Host takes it in one request, since
 * reaching it through a menu is deliberate. Older Hosts open the two-step dialog instead.
 */
export function runKillFromMenu(snapshot: ServerSnapshot, openDialog: () => void) {
  const generation = snapshot.status?.generation;
  if (!forceStopInOneStep(snapshot) || !generation) return openDialog();
  void forceStop(snapshot, generation).catch((reason) => {
    toast.show({ title: t(errorMessage(toServerError(reason))), tone: 'danger' });
  });
}

/** The menu item's label: no ellipsis when it runs without a dialog. */
export const killMenuLabel = (snapshot: ServerSnapshot) =>
  t(forceStopInOneStep(snapshot) ? 'servers.kill.now' : 'servers.lifecycle.kill');

/** Hover, or keyboard focus, arms the control; a mouse click's focus alone does not. */
function useArmed() {
  const [hovered, setHovered] = createSignal(false, { name: 'server-start-kill:hovered' });
  const [focused, setFocused] = createSignal(false, { name: 'server-start-kill:focused' });
  const handlers = {
    onPointerEnter: () => setHovered(true),
    onPointerLeave: () => setHovered(false),
    onFocus: (event: FocusEvent) => setFocused((event.currentTarget as HTMLElement).matches(':focus-visible')),
    onBlur: () => setFocused(false),
  };
  return { armed: () => hovered() || focused(), handlers };
}

const progressLabel = (progress: 'starting' | 'waking') => t(progress === 'waking' ? 'servers.lifecycle.waking-short' : 'servers.lifecycle.starting-short');

/**
 * The header's primary while Minecraft comes up: spinner and "Starting", turning into a
 * destructive Kill on hover or focus. Both faces share one grid cell, so the button keeps
 * the wider face's width and never shifts. Without kill access it only reports progress.
 */
export function StartKillButton(props: { progress: 'starting' | 'waking'; canKill: boolean; onKill: () => void }) {
  const { armed, handlers } = useArmed();
  const live = () => props.canKill && armed();
  return (
    <Button
      {...(props.canKill ? handlers : {})}
      data-server-start-kill
      data-armed={live() ? '' : undefined}
      tone={live() ? 'danger' : 'neutral'}
      aria-label={live() ? t('servers.lifecycle.kill') : progressLabel(props.progress)}
      aria-disabled={props.canKill ? undefined : 'true'}
      aria-busy="true"
      icon={
        <span data-vesta="server-start-kill-stack">
          <span data-face="progress"><span data-vesta="server-lifecycle-spinner" /></span>
          <Show when={props.canKill}><span data-face="kill"><Icon name="icons/actions/stop" /></span></Show>
        </span>
      }
      onClick={() => { if (props.canKill) props.onKill(); }}
    >
      <span data-vesta="server-start-kill-stack" aria-hidden="true">
        <span data-face="progress">{progressLabel(props.progress)}</span>
        <Show when={props.canKill}><span data-face="kill">{t('servers.lifecycle.kill-short')}</span></Show>
      </span>
    </Button>
  );
}

/** The card's round quick action while starting: spinner, arming to a red stop on hover or focus. */
export function StartKillQuick(props: { progress: 'starting' | 'waking'; canKill: boolean; onKill: () => void }) {
  const { armed, handlers } = useArmed();
  const live = () => props.canKill && armed();
  return (
    <Tooltip
      content={live() ? t('servers.lifecycle.kill') : progressLabel(props.progress)}
      placement="top"
      trigger={(tooltip) => (
        <button
          {...tooltip}
          {...(props.canKill ? handlers : {})}
          type="button"
          data-vesta="instance-card-play"
          data-server-start-kill
          data-variant={live() ? 'kill' : 'busy'}
          data-armed={live() ? '' : undefined}
          aria-label={live() ? t('servers.lifecycle.kill') : progressLabel(props.progress)}
          aria-busy="true"
          disabled={!props.canKill}
          onClick={(event) => { event.stopPropagation(); if (props.canKill) props.onKill(); }}
        >
          <span data-vesta="server-start-kill-stack">
            <span data-face="progress"><span data-vesta="instance-card-spinner" /></span>
            <Show when={props.canKill}><span data-face="kill"><Icon name="icons/actions/stop" size={14} /></span></Show>
          </span>
        </button>
      )}
    />
  );
}

/**
 * Force kill bound to the run shown when the dialog opened. A Host with one-request force
 * stop gets a plain confirm; older Hosts prepare first and confirm before the server's expiry.
 */
export function KillDialog(props: { open: boolean; onOpenChange: (open: boolean) => void; snapshot: ServerSnapshot }) {
  const now = useServersClock();
  const [prepared, setPrepared] = createSignal<{ intentId: string; expiresAtMs: number; generation: string } | null>(null, { name: 'server-kill:prepared' });
  const [opened, setOpened] = createSignal<string | null>(null, { name: 'server-kill:opened' });
  const [error, setError] = createSignal<ServerCommandError | null>(null, { name: 'server-kill:error' });
  const [busy, setBusy] = createSignal(false, { name: 'server-kill:busy' });
  const generation = () => props.snapshot.status?.generation ?? null;
  const oneStep = () => forceStopInOneStep(props.snapshot);
  // The run on screen when the dialog opened is the one the kill is for.
  createEffect(() => props.open, (open) => { setOpened(open ? untrack(generation) : null); }, { name: 'server-kill:opened' });
  const starting = () => props.snapshot.status?.state === 'running';
  /** The kill only applies to the run it was prepared for, while that run still hangs or is coming up. */
  const stillKillable = () => {
    const status = props.snapshot.status;
    const target = prepared()?.generation ?? (oneStep() ? opened() : null) ?? generation();
    return !!status && lifecycleControls(props.snapshot).primary === 'kill' && !!target && status.generation === target;
  };
  const remaining = () => Math.max(0, Math.ceil(((prepared()?.expiresAtMs ?? 0) - now()) / 1000));
  const expired = () => !!prepared() && remaining() === 0;
  const id = () => props.snapshot.connection.id;

  const killNow = async () => {
    const target = opened() ?? generation();
    if (!target) return;
    setBusy(true); setError(null);
    try {
      await forceStop(props.snapshot, target);
      props.onOpenChange(false);
    } catch (reason) { setError(reason as ServerCommandError); }
    finally { setBusy(false); }
  };

  const prepare = async () => {
    const target = generation();
    if (!target) return;
    setBusy(true); setError(null);
    try {
      const intentId = newIntentId();
      const result = await serverCommand((client) => client.killPrepare(id(), target, intentId));
      setPrepared({ intentId, expiresAtMs: result.expiresAtMs, generation: target });
    } catch (reason) { setError(reason as ServerCommandError); }
    finally { setBusy(false); }
  };
  const confirm = async () => {
    const current = prepared();
    if (!current) return;
    setBusy(true); setError(null);
    try {
      const operation = await serverCommand((client) => client.killConfirm(id(), current.intentId));
      putOperations(id(), [{ ...operation, intent: operation.intent ?? 'lifecycle.kill' }]);
      setPrepared(null);
      props.onOpenChange(false);
    } catch (reason) {
      setError(reason as ServerCommandError);
      if ((reason as ServerCommandError).code === 'confirmation_expired') setPrepared(null);
    } finally { setBusy(false); }
  };

  return (
    <Dialog closeLabel={t('nav.close')} dismissible={!busy()}
      open={props.open}
      onOpenChange={(open) => { if (!open) { setPrepared(null); setError(null); } props.onOpenChange(open); }}
      title={t('servers.kill.title')}
      description={t(starting() ? 'servers.kill.description-starting' : 'servers.kill.description')}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={() => props.onOpenChange(false)}>{stillKillable() ? t('common.cancel') : t('nav.close')}</Button>
          <Show when={stillKillable() && oneStep()}>
            <Button tone="danger" disabled={busy()} onClick={() => void killNow()}>{t('servers.kill.now')}</Button>
          </Show>
          <Show when={stillKillable() && !oneStep()}>
            <Show
              when={prepared() && !expired()}
              fallback={<Button tone="danger" variant="outline" disabled={busy() || !generation()} onClick={() => void prepare()}>{t(expired() ? 'servers.kill.prepare-again' : 'servers.kill.prepare')}</Button>}
            >
              <Button tone="danger" disabled={busy()} onClick={() => void confirm()}>{t('servers.kill.confirm', { count: remaining() })}</Button>
            </Show>
          </Show>
        </>
      }
    >
      <Show when={!oneStep()}>
        <dl data-vesta="server-add-facts">
          <dt>{t('servers.kill.target')}</dt>
          <dd><code>{(prepared()?.generation ?? generation() ?? '').slice(0, 12)}</code></dd>
        </dl>
      </Show>
      <Show
        when={stillKillable()}
        fallback={<p data-vesta="server-callout" data-tone="success" role="status">{t(starting() ? 'servers.kill.already-up' : 'servers.kill.no-longer-needed')}</p>}
      >
        <p data-vesta="server-callout" data-tone="warning">{t('servers.kill.warning')}</p>
      </Show>
      <ServerErrorNote error={error()} />
    </Dialog>
  );
}
