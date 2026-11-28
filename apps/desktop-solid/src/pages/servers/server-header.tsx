import { Button, MenuItem, MenuSeparator } from '@vesta/ui';
import { Show, createSignal, onCleanup } from 'solid-js';
import { Icon } from '../../components/icon';
import { PageHeader } from '../../components/page-header';
import { t } from '../../localization';
import { initials, serverArt } from '../../features/servers/art';
import { lifecycleControls, minecraftFact, statusDot, uptimeNow } from '../../features/servers/model';
import { PinBadge, type PinState } from '../../components/pin-badge';
import type { MessageId } from '../../localization/messages';
import type { ServerHold } from './install-hold';
import { serverContactAt } from '../../features/servers/contact';
import { gate } from '../../features/servers/capabilities';
import { serverLoadingSince, serverPressure, useServerResource } from '../../features/servers/resources';
import { sleepPolicyResource } from '../../features/servers/server-resources';
import { headerNotice, joinAddress, knownPlayerCount } from '../../features/servers/shell-model';
import { sleepingMessage } from '../../features/servers/sleep-model';
import { serverIcon, serverRefreshing, updateServer, useServersClock } from '../../features/servers/store';
import type { ServerSnapshot } from '../../features/servers/native';
import { actionIcons, actionLabels, useLifecycle, type Lifecycle, type SubmittableAction } from './lifecycle';
import { KillDialog, StartKillButton } from './kill';
import { HostReadWait, Sensitive } from './parts';
import { refreshServerWithFeedback } from './refresh-button';
import { RemoveServerDialog } from './remove-dialog';
import { usePower } from '../../features/servers/power';
import { HostRemoveDialog, machineRemoval } from './host-remove-dialog';
import './server-header.css';

/**
 * The server's state in the header, in the same marks as the sidebar badge. Everyday states
 * (running, starting, sleeping, stopping, stopped) come from Minecraft. A modpack install or
 * software change and "turned off" (Vesta Server won't start it) are said first. Sleeping is
 * left to the caller, whose message also says how it wakes.
 */
export function headerState(snapshot: ServerSnapshot, off: boolean, hold: ServerHold): { badge: PinState | undefined; label: MessageId } | null {
  if (off) return { badge: 'off', label: 'servers.state.off' };
  if (hold === 'pack') return { badge: 'busy', label: 'servers.state.installing' };
  if (hold === 'software') return { badge: 'busy', label: 'servers.state.changing-software' };
  const dot = statusDot(snapshot);
  const fact = minecraftFact(snapshot.status, snapshot.publicLifecycle).message;
  if (dot === 'offline' || dot === 'unknown' || dot === 'sleeping') return null;
  if (fact === 'servers.minecraft.stopping') return { badge: 'busy', label: 'servers.state.stopping' };
  if (dot === 'online') return { badge: 'running', label: 'servers.state.running' };
  if (dot === 'starting') return { badge: 'busy', label: fact === 'servers.minecraft.waking' ? 'servers.state.waking' : 'servers.state.starting' };
  if (dot === 'problem') return { badge: 'problem', label: fact };
  return { badge: undefined, label: 'servers.state.stopped' };
}

/**
 * The shared page header for a server: gear, menu, then one primary action (Start, Stop, Sleep,
 * Wake or Starting). Rarer game controls (Stop while asleep or sleep-capable, Restart) are in
 * the menu. Turning the whole server off and on is a management choice made from the
 * machine's settings. A turned off server keeps its primary slot (disabled, so nothing
 * shifts) and offers Turn on in its notice. A lost Vesta Server turns the primary into a
 * disabled Offline or Reconnecting state.
 */
export function ServerHeader(props: { snapshot: ServerSnapshot; compact: boolean; onOpenSettings: () => void; hold?: ServerHold }) {
  const now = useServersClock();
  const [removing, setRemoving] = createSignal(false, { name: 'server-header:removing' });
  const [copied, setCopied] = createSignal(false, { name: 'server-header:copied' });
  const [removingFromMachine, setRemovingFromMachine] = createSignal(false, { name: 'server-header:removing-from-machine' });
  /** The machine's name when this server lives on a Vesta Server this person owns and it offers removal here. */
  const machineRemove = () => machineRemoval(props.snapshot);
  const lifecycle = useLifecycle(() => props.snapshot);
  const power = usePower(() => props.snapshot);
  const id = () => props.snapshot.connection.id;
  // The banner is the server's icon, like an instance's. serverIcon is reactive, so a new icon
  // repaints the banner as soon as it is saved. Without one, the seeded art (no initials).
  const art = () => serverIcon(id()) ?? serverArt(props.snapshot.connection.serverId || id());
  /** Turning on, before the Host has it: the page already looks on, but Minecraft can't start yet. */
  const turningOn = () => power.target()?.enabled === true;
  const sleeping = () => !power.off() && props.snapshot.state.phase === 'online' && props.snapshot.status?.lifecycle === 'sleeping';
  // Whether a join wakes it lives in the sleep policy; read it only while asleep.
  const sleepPolicy = useServerResource(id, sleepPolicyResource, { enabled: () => sleeping() && gate(props.snapshot.capabilities, 'config.view') === 'allowed' });
  const uptime = () => (power.off() ? null : uptimeNow(props.snapshot, now()));
  const controls = () => lifecycleControls(props.snapshot);
  const players = () => (power.off() ? null : knownPlayerCount(props.snapshot));
  const address = () => joinAddress(props.snapshot);
  const running = () => !power.off() && !turningOn();
  // A turned off server says so instead of the usual connection and lifecycle notices.
  const notice = () => (running() ? headerNotice(props.snapshot, now(), serverPressure(id()), serverContactAt(id())) : null);
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(copiedTimer));
  const copyAddress = async () => {
    const value = address();
    if (!value) return;
    await navigator.clipboard?.writeText(value);
    setCopied(true);
    clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => setCopied(false), 1500);
  };
  const state = () => headerState(props.snapshot, power.off(), props.hold ?? null);
  const stateLine = (): { badge: PinState | undefined; text: string } | null => {
    if (sleeping()) return { badge: 'sleeping', text: t(sleepingMessage(sleepPolicy.value()?.policy)) };
    const current = state();
    return current ? { badge: current.badge, text: t(current.label) } : null;
  };
  const menuStop = () => running() && controls().stop;
  const menuRestart = () => running() && controls().restart;

  return (
    <PageHeader
      attributes={{ 'data-server-header': '' }}
      art={art()}
      icon={serverIcon(id()) ?? serverArt(props.snapshot.connection.serverId || id(), initials(props.snapshot.connection.name))}
      title={props.snapshot.connection.name}
      compact={props.compact}
      settingsLabel={t('servers.settings.title')}
      onOpenSettings={props.onOpenSettings}
      menuLabel={t('servers.actions')}
      meta={
        <>
          {/* Most important first: what it is doing, then where to join. Version and players
              are secondary and drop out of a narrow header (cards, Overview and Software keep them). */}
          <Show when={stateLine()}>
            {(current) => (
              <span data-header-fact="status" data-vesta="server-header-state" data-power-off={power.off() ? '' : undefined}>
                <Show when={current().badge}>{(badge) => <PinBadge state={badge()} inline />}</Show>
                {current().text}
              </span>
            )}
          </Show>
          <Show when={uptime()}>{(time) => <span data-vesta="server-header-uptime" data-header-fact="status">{t('servers.uptime', { time: time() })}</span>}</Show>
          <Show when={address()}>
            {(value) => (
              <span data-header-fact="address">
                {/* The whole address copies. With privacy mode on, the first click reveals it instead. */}
                <button type="button" data-vesta="server-header-address" data-copied={copied() ? '' : undefined}
                  aria-label={t('servers.copy-join-address')} data-tip={copied() ? undefined : t('servers.copy-join-address')}
                  onClick={() => void copyAddress()}>
                  <Sensitive label={t('servers.join-address')}>{value()}</Sensitive>
                  <Icon name={copied() ? 'icons/controls/check' : 'icons/actions/copy'} size={14} />
                </button>
                <Show when={copied()}><span data-vesta="server-header-copied" role="status">{t('servers.copied')}</span></Show>
              </span>
            )}
          </Show>
          <Show when={props.snapshot.info?.minecraftVersion}>{(version) => <span data-header-fact="secondary">{version()}</span>}</Show>
          <Show when={players() !== null}>
            <span data-header-fact="secondary">{t('servers.players.count', { count: players()! })}</span>
          </Show>
        </>
      }
      menu={
        <>
          {/* Power first: the rarer game controls, then the whole server on or off. */}
          <Show when={menuStop()}>
            <MenuItem icon={<Icon name="icons/actions/stop" />} disabled={!!lifecycle.busy() || lifecycle.pending('stop')} onSelect={() => void lifecycle.submit('stop')}>
              {t('servers.lifecycle.stop')}
            </MenuItem>
          </Show>
          <Show when={menuRestart()}>
            <MenuItem icon={<Icon name="icons/actions/reload" />} disabled={!!lifecycle.busy() || lifecycle.pending('restart')} onSelect={() => void lifecycle.submit('restart')}>
              {t('servers.lifecycle.restart')}
            </MenuItem>
          </Show>
          <Show when={menuStop() || menuRestart()}>
            <MenuSeparator />
          </Show>
          <Show when={address()}>
            <MenuItem icon={<Icon name="icons/actions/copy" />} onSelect={() => void copyAddress()}>{t('servers.copy-join-address')}</MenuItem>
          </Show>
          <MenuItem icon={<Icon name={props.snapshot.connection.pinned ? 'icons/actions/unpin' : 'icons/actions/pin'} />}
            onSelect={() => void updateServer(id(), { pinned: !props.snapshot.connection.pinned })}>
            {props.snapshot.connection.pinned ? t('common.unpin') : t('servers.pin')}
          </MenuItem>
          <MenuItem icon={<Icon name="icons/actions/refresh" />} disabled={serverRefreshing(id())} onSelect={() => void refreshServerWithFeedback(id())}>{t('servers.refresh')}</MenuItem>
          <MenuSeparator />
          {/* An owner of the server's Vesta Server removes it there. Everyone else forgets it on this device. */}
          <Show when={machineRemove()} fallback={<MenuItem icon={<Icon name="icons/actions/close" />} onSelect={() => setRemoving(true)}>{t('servers.forget')}</MenuItem>}>
            {(where) => <MenuItem icon={<Icon name="icons/actions/delete" />} tone="danger" onSelect={() => setRemovingFromMachine(true)}>{t('servers.host-remove.menu', { machine: where() })}</MenuItem>}
          </Show>
        </>
      }
      primary={
        <Show when={power.off()} fallback={<LifecyclePrimary snapshot={props.snapshot} lifecycle={lifecycle} held={turningOn()} hold={props.hold ?? null} />}>
          {/* Same slot and shape as Start, disabled: Turn on lives in the notice below. */}
          <Button variant="outline" disabled data-server-turned-off icon={<Icon name="icons/actions/power" />}>{t('servers.state.off')}</Button>
        </Show>
      }
      notices={
        <>
          {/* Off, or on its way: the change shows here at once, with its own Undo. */}
          <Show when={power.off() || turningOn()}>
            <div data-vesta="instance-notice" data-tone="neutral" data-power-change={power.target() ? '' : undefined} role="status">
              <Icon name="icons/actions/power" size={14} />
              <p>
                <strong>{power.off() ? t('servers.power.off-notice') : t('servers.power.turned-on', { name: props.snapshot.connection.name })}</strong>
                <Show when={power.busy()} fallback={<Show when={power.off()}><span>{t(power.canManage() ? 'servers.power.off-notice-text' : 'servers.power.off-notice-viewer')}</span></Show>}>
                  {(writing) => <span>{t(writing() === 'on' ? 'servers.power.turning-on' : 'servers.power.turning-off')}</span>}
                </Show>
              </p>
              <Show when={power.target()?.undoable} fallback={
                <Show when={power.off() && power.canManage()}>
                  <Button size="sm" tone="accent" icon={<Icon name="icons/actions/power" />} disabled={!!power.busy()} onClick={power.toggle}>{t('servers.power.turn-on')}</Button>
                </Show>
              }>
                <Button size="sm" variant="outline" onClick={power.undo}>{t('common.undo')}</Button>
              </Show>
            </div>
          </Show>
          <Show when={lifecycle.uncertain()}>
            <div data-vesta="instance-notice" data-tone="neutral" role="status">
              <Icon name="icons/status/info" size={14} />
              <p><strong>{t('servers.operation.uncertain-retry')}</strong></p>
            </div>
          </Show>
          <HostReadWait since={serverLoadingSince(id())} />
          <Show when={notice()}>
            {(current) => (
              <div data-vesta="instance-notice" data-tone={current().tone} role={current().tone === 'danger' ? 'alert' : 'status'}>
                <Icon
                  name={current().kind === 'connection' ? 'icons/status/connection-lost' : current().tone === 'danger' ? 'icons/status/error' : current().tone === 'warning' ? 'icons/controls/warning' : 'icons/status/info'}
                  size={14}
                />
                <p>
                  <strong>{t(current().title.message, current().title.args)}</strong>
                  <Show when={current().text}>{(text) => <span>{t(text().message, text().args)}</span>}</Show>
                  <Show when={current().seen}>{(seen) => <span>{t('servers.notice.last-seen', { time: t(seen().message, { count: seen().count }) })}</span>}</Show>
                </p>
                <Show when={current().action === 'restart'}>
                  <Button size="sm" variant="outline" disabled={!!lifecycle.busy() || lifecycle.pending('restart')} onClick={() => void lifecycle.submit('restart')}>
                    {t('servers.notice.restart-now')}
                  </Button>
                </Show>
                <Show when={current().action === 'retry'}>
                  <Button size="sm" variant="outline" disabled={serverRefreshing(id())} onClick={() => void refreshServerWithFeedback(id())}>
                    {t('servers.offline.retry')}
                  </Button>
                </Show>
              </div>
            )}
          </Show>
        </>
      }
    >
      <RemoveServerDialog snapshot={props.snapshot} open={removing()} onOpenChange={setRemoving} />
      {/* Kept mounted: a "needs a newer Vesta Server" reply hides the menu item but stays readable here. */}
      <HostRemoveDialog snapshot={props.snapshot} open={removingFromMachine()} onOpenChange={setRemovingFromMachine} />
    </PageHeader>
  );
}

/** While Vesta Server can't be reached, the primary slot says so instead of offering controls. */
const disconnectedLabel = (phase: ServerSnapshot['state']['phase']) =>
  phase === 'online' ? null
    : phase === 'connecting' ? 'servers.connection.connecting' as const
      : phase === 'backoff' ? 'servers.lifecycle.reconnecting' as const
        : 'servers.lifecycle.unreachable' as const;

/**
 * The one primary lifecycle control: Start, Stop, Sleep, Wake, Starting (arming Kill) or Kill.
 * `held` keeps it visible but disabled while a Turn on is still on its way to the Host.
 */
function LifecyclePrimary(props: { snapshot: ServerSnapshot; lifecycle: Lifecycle; held: boolean; hold: ServerHold }) {
  const [killOpen, setKillOpen] = createSignal(false, { name: 'server-lifecycle:kill-open' });
  const controls = () => lifecycleControls(props.snapshot);
  const { busy, pending, submit } = props.lifecycle;
  // A submitted start shows Starting before the snapshot reports it.
  const startProgress = (): 'starting' | 'waking' | null =>
    controls().progress ?? (busy() === 'start' || pending('start') ? 'starting' : null);
  // Turning on: the server was off, so the first thing it will offer is Start.
  const primary = () => (props.held ? 'start' as const : controls().primary);

  return (
    <>
      <Show when={!props.held && disconnectedLabel(props.snapshot.state.phase)}>
        {(label) => (
          <Button variant="outline" disabled data-server-disconnected data-phase={props.snapshot.state.phase}
            icon={<Icon name="icons/status/connection-lost" />}>
            {t(label())}
          </Button>
        )}
      </Show>
      {/* Offline and needs-attention are explained by the notice strip. */}
      <Show when={!props.held && !primary() && !startProgress() && props.snapshot.state.phase === 'online' && controls().blocked !== 'servers.lifecycle.offline' && controls().blocked !== 'servers.lifecycle.needs-attention' ? controls().blocked : null}>
        {(blocked) => <span data-vesta="page-header-note">{t(blocked())}</span>}
      </Show>
      <Show when={!props.held && startProgress()}>
        {(progress) => <StartKillButton progress={progress()} canKill={controls().primary === 'kill'} onKill={() => setKillOpen(true)} />}
      </Show>
      <Show when={(props.held || !startProgress()) && primary()}>
        {(action) => (
          <Show
            when={action() === 'kill'}
            fallback={
              <Button
                tone={action() === 'start' || action() === 'wake' ? 'accent' : 'neutral'}
                icon={<Icon name={actionIcons[action()]} />}
                // An install or software change holds Start and Wake until it finishes.
                disabled={props.held || !!busy() || pending(action()) || (!!props.hold && (action() === 'start' || action() === 'wake'))}
                onClick={() => void submit(action() as SubmittableAction)}
              >
                {busy() === action() ? t('servers.lifecycle.sending') : t(actionLabels[action()])}
              </Button>
            }
          >
            <Button tone="danger" icon={<Icon name="icons/actions/stop" />} onClick={() => setKillOpen(true)}>{t('servers.lifecycle.kill')}</Button>
          </Show>
        )}
      </Show>
      <KillDialog open={killOpen()} onOpenChange={setKillOpen} snapshot={props.snapshot} />
    </>
  );
}
