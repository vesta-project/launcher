import { Show } from 'solid-js';
import { t } from '../../../localization';
import type { ServerSnapshot } from '../../../features/servers/native';
import { isJavaJob } from '../../../features/servers/server-java-model';
import { SettingsPage } from '../settings-parts';
import { JavaPanel } from './java-panel';
import { HostingError } from './parts';
import { useSoftwareJobs } from './software-jobs';
import './hosting.css';

/** Settings → Java: which Java runs the server, like an instance's Java settings. */
export function JavaSection(props: { snapshot: ServerSnapshot }) {
  const jobs = useSoftwareJobs(() => props.snapshot);
  const current = () => jobs.software.value()?.current;
  return (
    <SettingsPage>
      <HostingError error={jobs.software.error()} onRetry={() => void jobs.software.refresh()} />
      <Show when={!jobs.stopped()}>
        <p data-vesta="settings-feedback" role="note">{t('server-java.stop-to-change')}</p>
      </Show>
      <JavaPanel snapshot={props.snapshot} inventory={jobs.java.value()} error={jobs.java.error()} loading={jobs.java.loading()}
        requiredMajor={current()?.javaMajor ?? null} minecraft={current()?.version ?? null}
        job={isJavaJob(jobs.outcome()) ? jobs.outcome() : undefined} jobRunning={jobs.busy()} actions={jobs.javaActions}
        onRefresh={() => void jobs.java.refresh()} />
    </SettingsPage>
  );
}
