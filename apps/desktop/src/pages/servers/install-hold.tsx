// While a modpack install or a software change owns a server, the pages that start it or
// write its files are held behind one calm notice (components/install-lock). Reading stays
// open: Overview, Console and Players. Settings → Software is the job's own page: it shows the
// same notice with Cancel instead of a way to it.
import { Button } from '@vesta/ui';
import type { JSX } from '@solidjs/web';
import { Show, createEffect, onCleanup } from 'solid-js';
import { InstallLock } from '../../components/install-lock';
import { transitionTo } from '../../app/transition';
import { t } from '../../localization';
import { gate } from '../../features/servers/capabilities';
import { stableConnectionId } from '../../features/servers/connection-id';
import { jobActive } from '../../features/servers/hosting-model';
import type { ServerSnapshot } from '../../features/servers/native';
import { serverModpackPath } from '../../features/servers/modpack-area-model';
import { packInstallBusy, packInstallJob, packJobPhase } from '../../features/servers/pack-install-store';
import { useServerResource } from '../../features/servers/resources';
import { softwareJobsResource } from '../../features/servers/server-resources';
import { serverPath } from '../../features/servers/shell-model';
import { InstallJobProgress } from './pack/install-job';

export type ServerHold = 'pack' | 'software' | null;

/**
 * What holds this server right now. A modpack install comes from the shared job store (it
 * also adopts installs started on other devices). A software change comes from the server's
 * software jobs, re-read every few seconds while one runs so the hold lifts on its own.
 *
 * TODO(server): the snapshot should say this directly (for example a `hold` field naming the
 * running job and its kind), so every device sees it at once without reading jobs.
 */
export function useServerHold(snapshot: () => ServerSnapshot) {
  const id = stableConnectionId(snapshot);
  const software = useServerResource(id, softwareJobsResource, {
    enabled: () => snapshot().state.phase === 'online' && gate(snapshot().capabilities, 'content.install') === 'allowed',
  });
  const softwareRunning = () => jobActive(software.value()?.[0]);
  let timer: ReturnType<typeof setInterval> | undefined;
  createEffect(softwareRunning, (running) => {
    clearInterval(timer);
    timer = running ? setInterval(() => void software.refresh(), 3000) : undefined;
  }, { name: 'server-hold:software-poll' });
  onCleanup(() => clearInterval(timer));
  // Preparing only reads the pack and the server to show what would change; nothing is held yet.
  const packHold = () => packJobPhase(id()) !== 'preparing' && packInstallBusy(id());
  const hold = (): ServerHold => (packHold() ? 'pack' : softwareRunning() ? 'software' : null);
  return hold;
}

/**
 * One held page. `except` leaves the job's own page open so people can follow it there; `own`
 * marks the page that follows a modpack install, where the notice offers Cancel, not a link.
 */
export function ServerHoldLock(props: { snapshot: ServerSnapshot; hold: ServerHold; except?: ServerHold; own?: ServerHold; children: JSX.Element }) {
  const id = () => props.snapshot.connection.id;
  const locked = () => !!props.hold && props.hold !== props.except;
  const name = () => packInstallJob(id()).request?.name;
  return (
    <InstallLock
      locked={locked()}
      icon={props.hold === 'software' ? 'icons/content/cube' : 'icons/content/modpack'}
      title={props.hold === 'software'
        ? t('servers.hold.software-title')
        : name() ? t('server-pack.job-title', { name: name()! }) : t('server-pack.job-title-adopted')}
      text={t(props.hold === 'software' ? 'servers.hold.software-text' : 'servers.hold.pack-text')}
      progress={<Show when={props.hold === 'pack'}><InstallJobProgress serverId={id()} cancel={props.own === 'pack'} /></Show>}
      action={props.hold === props.own ? undefined : (
        <Button size="sm" variant="outline" onClick={() => transitionTo(props.hold === 'software'
          ? serverPath(id(), { mode: 'settings', section: 'software' })
          : serverModpackPath(id()))}>
          {t('server-pack.job-banner-open')}
        </Button>
      )}
    >
      {props.children}
    </InstallLock>
  );
}
