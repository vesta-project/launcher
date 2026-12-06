import { Button, Skeleton } from '@vesta/ui';
import { transitionTo } from '../../../app/transition';
import { Icon } from '../../../components/icon';
import { modpackPath } from '../../../features/servers/modpack-area-model';
import { t } from '../../../localization';
import { Show } from 'solid-js';
import type { JSX } from '@solidjs/web';
import { modpackPick } from '../../../features/servers/modpack-handoff';
import type { ServerSnapshot } from '../../../features/servers/native';
import { isActivePhase } from '../../../features/servers/pack-install-job';
import { packJobPhase } from '../../../features/servers/pack-install-store';
import { SettingsColumns } from '../settings-parts';
import { useServerShell } from '../shell-context';
import { ServerErrorNote } from '../parts';
import { ModpackAreaContext, createModpackArea, useModpackArea } from './area';
import { FirstRun } from './first-run';
import { InstallJobPanel, showsJobPanel } from './install-job';
import { InstallOnServerDialog } from './install-on-server';
import { ProviderPickDialog } from './provider-pick';
import { ServerModpack } from './server-modpack';
import { isPackUpdate } from './server-pack-update';
import './modpack.css';

/**
 * The Software tab, modpack-aware. Like an instance linked to a
 * modpack, a linked server shows its modpack (identity, version, updates, owned content) in
 * place of the version pickers: the pack decides the software. An install or review in progress
 * shows here too, so reopening the section after leaving finds the same live job. Unlinked, a
 * compact Modpack card sits above the pickers.
 *
 * `unlinkedAside` (custom JAR) sits beside the pickers only while no modpack decides the software.
 */
export function SoftwareModpack(props: { snapshot: ServerSnapshot; unlinkedAside: JSX.Element; notice?: JSX.Element; children: JSX.Element }) {
  const area = createModpackArea(() => props.snapshot);
  return (
    <ModpackAreaContext value={area}>
      <Show when={area.gates().edit} fallback={<SettingsColumns aside={props.unlinkedAside}>{props.notice}{props.children}</SettingsColumns>}>
        <SoftwareModpackBody unlinkedAside={props.unlinkedAside} notice={props.notice}>{props.children}</SoftwareModpackBody>
        <Show when={area.workspace() ? modpackPick(area.id()) : undefined} keyed>
          {(pick) => <ProviderPickDialog pick={pick} />}
        </Show>
      </Show>
    </ModpackAreaContext>
  );
}

function SoftwareModpackBody(props: { unlinkedAside: JSX.Element; notice?: JSX.Element; children: JSX.Element }) {
  const area = useModpackArea();
  const phase = () => packJobPhase(area.id());
  const linked = () => area.link().phase !== 'unlinked';
  const shell = useServerShell();
  // A running install is shown by the page lock (progress and cancel) over this page; the job
  // panel is only for what needs an answer afterwards (failed, interrupted, recovery).
  const locked = () => shell?.hold?.() === 'pack' && isActivePhase(phase());
  // Until the workspace is read, linked or not is unknown: hold the space rather than flash the
  // unlinked pickers. A failed read falls back to them so the software stays editable.
  // A linked pack's update is a dialog over the linked view; a link review replaces it.
  const view = () => locked() ? (area.workspace() && linked() ? 'linked' : 'waiting')
    : showsJobPanel(phase()) ? 'job' : area.install() && !isPackUpdate(area.install()) ? 'review'
    : !area.workspace() ? (area.error() ? 'unlinked' : 'waiting') : linked() ? 'linked' : 'unlinked';
  return (
    <SettingsColumns aside={<Show when={view() === 'unlinked'}>{props.unlinkedAside}</Show>}>
      {props.notice}
      <ServerErrorNote error={area.error()} onRetry={() => void area.reload()} />
      <Show when={view() !== 'waiting'} fallback={<Skeleton height={88} />}>
      <Show when={view() !== 'unlinked'} fallback={<>
        <Show when={!!area.workspace()}><FirstRun section="server" /></Show>
        {/* Player modpack is hidden until players get one; this is the way in while nothing is linked. */}
        <Show when={area.workspace() && area.clientMode() === 'none' && area.gates().edit}>
          <div data-vesta="software-player-pack">
            <Button size="sm" variant="ghost" icon={<Icon name="icons/content/modpack" />} onClick={() => transitionTo(modpackPath(area.id(), 'overview'))}>
              {t('server-pack.make-player-pack')}
            </Button>
          </div>
        </Show>
        {props.children}
      </>}>
        <div data-vesta="software-modpack" data-linked={linked() ? '' : undefined}>
          <Show when={view() === 'job'} fallback={
            <Show when={view() === 'review' ? area.install() : undefined} keyed fallback={<ServerModpack />}>
              {(request) => <InstallOnServerDialog request={request} />}
            </Show>
          }>
            <InstallJobPanel />
          </Show>
        </div>
      </Show>
      </Show>
    </SettingsColumns>
  );
}
