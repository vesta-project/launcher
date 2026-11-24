import { Button, IconButton, Menu, MenuItem, MenuSeparator } from '@vesta/ui';
import { Show, createSignal, onCleanup } from 'solid-js';
import { Icon } from '../../components/icon';
import { HeaderIdentity } from '../library/instance/header-identity';
import { t } from '../../localization';
import { initials, serverArt } from '../../features/servers/art';
import { lifecycleControls, uptimeNow } from '../../features/servers/model';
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
import { turnOffLabel, usePower } from '../../features/servers/power';
import { HostRemoveDialog, machineRemoval } from './host-remove-dialog';
import './server-header.css';

/**
 * The instance header's layout: art banner, icon tile, title and meta, then actions, then one
 * notice strip. Minecraft's state is said by the lifecycle button; a lost agent turns that
 * button into a disabled Offline/Reconnecting state.
 */
export function ServerHeader(props: { snapshot: ServerSnapshot; compact: boolean; onOpenSettings: () => void }) {
  const now = useServersClock();
  const [removing, setRemoving] = createSignal(false, { name: 'server-header:removing' });
  const [copied, setCopied] = createSignal(false, { name: 'server-header:copied' });
  const [removingFromMachine, setRemovingFromMachine] = createSignal(false, { name: 'server-header:removing-from-machine' });
  /** The machine's name when this server lives on a Vesta Server this person owns and it offers removal here. */
  const machineRemove = () => machineRemoval(props.snapshot);
  const lifecycle = useLifecycle(() => props.snapshot);
  const power = usePower(() => props.snapshot);
  const id = () => props.snapshot.connection.id;
  const art = () => serverArt(props.snapshot.connection.serverId || id());
  const sleeping = () => props.snapshot.state.phase === 'online' && props.snapshot.status?.lifecycle === 'sleeping';
  // Whether a join wakes it lives in the sleep policy; read it only while asleep.
  const sleepPolicy = useServerResource(id, sleepPolicyResource, { enabled: () => sleeping() && gate(props.snapshot.capabilities, 'config.view') === 'allowed' });
  const uptime = () => uptimeNow(props.snapshot, now());
  const controls = () => lifecycleControls(props.snapshot);
  const players = () => knownPlayerCount(props.snapshot);
  const address = () => joinAddress(props.snapshot);
  // A turned off server says so instead of the usual connection and lifecycle notices.
  const notice = () => (power.off() ? null : headerNotice(props.snapshot, now(), serverPressure(id()), serverContactAt(id())));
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

  return (
    <header data-vesta="instance-header" data-server-header data-compact={props.compact ? '' : undefined} style={{ '--header-image': `url("${art()}")` } as never}>
      <div data-vesta="instance-header-art" aria-hidden="true" />
      <div data-vesta="instance-header-main">
        <HeaderIdentity icon={serverIcon(id()) ?? serverArt(props.snapshot.connection.serverId || id(), initials(props.snapshot.connection.name))} title={props.snapshot.connection.name}>
          {/* Most important first: what it is doing, then where to join. Version and players
              are secondary and drop out of a narrow header (cards, Overview and Software keep them). */}
          <Show when={sleeping()}><span data-header-fact="status">{t(sleepingMessage(sleepPolicy.value()?.policy))}</span></Show>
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
        </HeaderIdentity>
        <div data-vesta="instance-header-actions">
          {/* Settings stays one click away in the menu; the gear goes from a narrow header. */}
          <IconButton variant="ghost" class="server-header-settings" label={t('servers.settings.title')} icon={<Icon name="icons/rail/settings" />} onClick={props.onOpenSettings} />
          {/* On and off is a first class control, beside Start and Stop. Off shows Turn on as the main action instead. */}
          <Show when={power.canManage() && !power.off() && !power.pending()}>
            <IconButton variant="ghost" label={t(turnOffLabel(props.snapshot))} icon={<Icon name="icons/actions/power" />}
              disabled={!!power.busy()} onClick={power.turnOff} />
          </Show>
          <Menu
            placement="bottom-end"
            trigger={(menuProps) => (
              <IconButton {...menuProps} variant="ghost" label={t('servers.actions')} tooltip={false} icon={<Icon name="icons/content/ellipsis-v" />} />
            )}
          >
            {/* Power first: Stop the game, then turn the whole server on or off. */}
            <Show when={controls().stop && !sleeping() && !power.off() && !power.pending()}>
              <MenuItem
                icon={<Icon name="icons/actions/stop" />}
                disabled={!!lifecycle.busy() || lifecycle.pending('stop')}
                onSelect={() => void lifecycle.submit('stop')}
              >
                {t('servers.lifecycle.stop')}
              </MenuItem>
            </Show>
            <Show when={power.canManage()}>
              <MenuItem icon={<Icon name="icons/actions/power" />} disabled={!!power.busy()} onSelect={power.toggle}>{t(power.actionLabel())}</MenuItem>
            </Show>
            <Show when={power.canManage() || (controls().stop && !sleeping() && !power.off() && !power.pending())}>
              <MenuSeparator />
            </Show>
            <MenuItem icon={<Icon name="icons/rail/settings" />} onSelect={props.onOpenSettings}>{t('servers.settings.title')}</MenuItem>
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
          </Menu>
          <Show when={power.off() || power.pending()} fallback={<LifecycleBar snapshot={props.snapshot} lifecycle={lifecycle} />}>
            <div data-vesta="server-lifecycle">
              <Show when={power.canManage()} fallback={<span data-vesta="server-lifecycle-note">{t('servers.power.off')}</span>}>
                <Button tone={power.off() ? 'accent' : undefined} variant={power.off() ? undefined : 'outline'}
                  icon={<Icon name="icons/actions/power" />} disabled={!!power.busy()}
                  onClick={power.toggle}>
                  {t(power.actionLabel())}
                </Button>
              </Show>
            </div>
          </Show>
        </div>
      </div>
      <Show when={power.off()}>
        <div data-vesta="instance-notice" data-tone="neutral" role="status">
          <Icon name="icons/actions/power" size={14} />
          <p><strong>{t('servers.power.off-banner', { name: props.snapshot.connection.name })}</strong></p>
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
      <RemoveServerDialog snapshot={props.snapshot} open={removing()} onOpenChange={setRemoving} />
      {/* Kept mounted: a "needs a newer Vesta Server" reply hides the menu item but stays readable here. */}
      <HostRemoveDialog snapshot={props.snapshot} open={removingFromMachine()} onOpenChange={setRemovingFromMachine} />
    </header>
  );
}

/** While the agent can't be reached, the lifecycle slot says so instead of offering controls. */
const disconnectedLabel = (phase: ServerSnapshot['state']['phase']) =>
  phase === 'online' ? null
    : phase === 'connecting' ? 'servers.connection.connecting' as const
      : phase === 'backoff' ? 'servers.lifecycle.reconnecting' as const
        : 'servers.lifecycle.unreachable' as const;

/** Start / Stop / Restart; Force kill replaces Stop while a stop hangs, and arms on the Starting button. */
function LifecycleBar(props: { snapshot: ServerSnapshot; lifecycle: Lifecycle }) {
  const [killOpen, setKillOpen] = createSignal(false, { name: 'server-lifecycle:kill-open' });
  const controls = () => lifecycleControls(props.snapshot);
  const { busy, pending, submit, uncertain } = props.lifecycle;
  // A submitted start shows Starting before the snapshot reports it.
  const startProgress = (): 'starting' | 'waking' | null =>
    controls().progress ?? (busy() === 'start' || pending('start') ? 'starting' : null);

  return (
    <div data-vesta="server-lifecycle">
      <Show when={disconnectedLabel(props.snapshot.state.phase)}>
        {(label) => (
          <Button variant="outline" disabled data-server-disconnected data-phase={props.snapshot.state.phase}
            icon={<Icon name="icons/status/connection-lost" />}>
            {t(label())}
          </Button>
        )}
      </Show>
      {/* Offline and needs-attention are explained by the notice strip. */}
      <Show when={!controls().primary && controls().blocked !== 'servers.lifecycle.offline' && controls().blocked !== 'servers.lifecycle.needs-attention' ? controls().blocked : null}>
        {(blocked) => <span data-vesta="server-lifecycle-note">{t(blocked())}</span>}
      </Show>
      <Show when={uncertain()}>
        <span data-vesta="server-lifecycle-note" role="status">{t('servers.operation.uncertain-retry')}</span>
      </Show>
      <Show when={controls().restart}>
        <Button variant="outline" icon={<Icon name="icons/actions/reload" />} disabled={!!busy() || pending('restart')} onClick={() => void submit('restart')}>
          {t('servers.lifecycle.restart')}
        </Button>
      </Show>
      <Show when={props.snapshot.status?.lifecycle === 'sleeping' && controls().stop}>
        <Button variant="outline" icon={<Icon name="icons/actions/stop" />} disabled={!!busy() || pending('stop')} onClick={() => void submit('stop')}>
          {t('servers.lifecycle.stop')}
        </Button>
      </Show>
      <Show when={startProgress()}>
        {(progress) => <StartKillButton progress={progress()} canKill={controls().primary === 'kill'} onKill={() => setKillOpen(true)} />}
      </Show>
      <Show when={!startProgress() && controls().primary}>
        {(primary) => (
          <Show
            when={primary() === 'kill'}
            fallback={
              <Button
                tone={primary() === 'start' || primary() === 'wake' ? 'accent' : 'neutral'}
                icon={<Icon name={actionIcons[primary()]} />}
                disabled={!!busy() || pending(primary())}
                onClick={() => void submit(primary() as SubmittableAction)}
              >
                {busy() === primary() ? t('servers.lifecycle.sending') : t(actionLabels[primary()])}
              </Button>
            }
          >
            <Button tone="danger" icon={<Icon name="icons/actions/stop" />} onClick={() => setKillOpen(true)}>{t('servers.lifecycle.kill')}</Button>
          </Show>
        )}
      </Show>
      <KillDialog open={killOpen()} onOpenChange={setKillOpen} snapshot={props.snapshot} />
    </div>
  );
}
