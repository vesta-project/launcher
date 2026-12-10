import { Metadata } from '../../components/metadata';
import { ContextMenu, ContextMenuItem, ContextMenuSeparator, Tooltip, mergeElementProps } from '@vesta/ui';
import { For, Show, createSignal } from 'solid-js';
import { route } from '../../app/router';
import { transitionTo } from '../../app/transition';
import { t } from '../../localization';
import { initials, serverArt } from '../../features/servers/art';
import { cardMinecraftFact, lifecycleControls, quickAction, statusDot } from '../../features/servers/model';
import { pinnedServers, serverIcon, updateServer } from '../../features/servers/store';
import { KillDialog, killMenuLabel, runKillFromMenu } from './kill';
import { hostListsOff } from '../../features/servers/power';
import { hostIdOf } from '../../features/servers/host-model';
import { hostReach } from '../../features/servers/hosts-store';
import { actionIcons, actionLabels, useLifecycle } from './lifecycle';
import { Icon } from '../../components/icon';
import { PinBadge, type PinState } from '../../components/pin-badge';
import { packInstallBusy } from '../../features/servers/pack-install-store';
import type { ServerSnapshot } from '../../features/servers/native';
import './servers.css';

/**
 * The shared sidebar badge for a server (see components/pin-badge). A turned off server and a
 * modpack install say so first; then what Minecraft is doing. Stopped and unreachable stay quiet:
 * the tooltip and the page explain those.
 */
export function serverPinState(snapshot: ServerSnapshot, installing: boolean): PinState | undefined {
  if (hostListsOff(snapshot)) return 'off';
  if (installing) return 'busy';
  const hostId = hostIdOf(snapshot);
  const dot = statusDot(snapshot, hostId ? hostReach(hostId) : undefined);
  if (dot === 'online') return 'running';
  if (dot === 'sleeping') return 'sleeping';
  if (dot === 'starting') return 'busy';
  if (dot !== 'problem') return undefined;
  // Stopping reads as a warning on cards, but it is ordinary work in progress here.
  if (cardMinecraftFact(snapshot).message === 'servers.minecraft.stopping') return 'busy';
  return 'problem';
}

/** Pinned servers, rendered inside the rail's pinned list with the same tile as pinned instances. */
export function RailServerPins() {
  return (
        <For each={pinnedServers()} keyed={(snapshot) => snapshot.connection.id}>
          {(snapshot) => {
            const href = () => `/servers/${snapshot().connection.id}`;
            const lifecycle = useLifecycle(snapshot);
            const [killing, setKilling] = createSignal(false, { name: 'rail-pin:killing' });
            // A turned off server can't start, so its menu leads with Turn on instead.
            const quick = () => (hostListsOff(snapshot()) ? null : quickAction(snapshot()));
            const busy = () => !!lifecycle.busy() || lifecycleControls(snapshot()).progress !== null;
            const label = () => `${snapshot().connection.name}
${t(cardMinecraftFact(snapshot()).message)}`;
            return (
              <>
              <ContextMenu
                trigger={(contextProps) => (
                  <Tooltip
                    content={<Metadata parts={[snapshot().connection.name, t(cardMinecraftFact(snapshot()).message)]} />}
                    placement="right"
                    trigger={(triggerProps) => (
                      <a
                        {...mergeElementProps<Record<string, unknown>>(triggerProps, contextProps)}
                        data-vesta="rail-pin"
                        data-preload-server={snapshot().connection.id}
                        href={`#${href()}`}
                        aria-label={label()}
                        aria-current={route().page === 'servers' && route().section === snapshot().connection.id ? 'page' : undefined}
                        onClick={(event) => { event.preventDefault(); transitionTo(href()); }}
                      >
                        <img
                          data-vesta="rail-pin-image"
                          src={serverIcon(snapshot().connection.id) ?? serverArt(snapshot().connection.serverId || snapshot().connection.id, initials(snapshot().connection.name))}
                          alt=""
                          draggable="false"
                        />
                        <PinBadge state={serverPinState(snapshot(), packInstallBusy(snapshot().connection.id))} />
                      </a>
                    )}
                  />
                )}
              >
                {/* Same shape as a pinned instance: the main action, where to go, then the pin. */}
                <Show when={quick()}>
                  {(action) => <ContextMenuItem icon={<Icon name={actionIcons[action()]} />} disabled={busy()} onSelect={() => void lifecycle.submit(action())}>{t(actionLabels[action()])}</ContextMenuItem>}
                </Show>
                <Show when={lifecycleControls(snapshot()).stop}>
                  <ContextMenuItem icon={<Icon name="icons/actions/stop" />} disabled={busy()} onSelect={() => void lifecycle.submit('stop')}>{t('servers.lifecycle.stop')}</ContextMenuItem>
                </Show>
                <Show when={lifecycleControls(snapshot()).primary === 'kill'}>
                  <ContextMenuItem icon={<Icon name="icons/actions/stop" />} tone="danger" onSelect={() => runKillFromMenu(snapshot(), () => setKilling(true))}>{killMenuLabel(snapshot())}</ContextMenuItem>
                </Show>
                <ContextMenuItem icon={<Icon name="icons/rail/servers" />} onSelect={() => transitionTo(href())}>{t('servers.open')}</ContextMenuItem>
                <ContextMenuItem icon={<Icon name="icons/content/terminal" />} onSelect={() => transitionTo(`${href()}/console`)}>{t('servers.tab.console')}</ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem icon={<Icon name="icons/actions/unpin" />} onSelect={() => void updateServer(snapshot().connection.id, { pinned: false })}>{t('common.unpin')}</ContextMenuItem>
              </ContextMenu>
              <KillDialog snapshot={snapshot()} open={killing()} onOpenChange={setKilling} />
              </>
            );
          }}
        </For>
  );
}
