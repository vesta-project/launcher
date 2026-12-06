// The server's software, Java and software jobs, with the job this view started or found
// running followed until it ends. Software and Settings → Java both change the server through
// software jobs, so both read them the same way.
import { createEffect, createSignal, onCleanup, untrack } from 'solid-js';
import { stableConnectionId } from '../../../features/servers/connection-id';
import { jobActive, jobPollDelay, softwareChangeAllowed } from '../../../features/servers/hosting-model';
import type { SoftwareJob } from '../../../features/servers/hosting-native';
import type { ServerSnapshot } from '../../../features/servers/native';
import { invalidateServerResources, seedServerResource, useServerResource } from '../../../features/servers/resources';
import { javaInventoryResource, softwareJobsResource, softwareResource } from '../../../features/servers/server-resources';
import { useJavaActions } from './java-panel';

export function useSoftwareJobs(snapshot: () => ServerSnapshot) {
  const id = stableConnectionId(snapshot);
  const software = useServerResource(id, softwareResource);
  const jobs = useServerResource(id, softwareJobsResource);
  const java = useServerResource(id, javaInventoryResource);
  /** The job this view accepted or found running; its outcome is shown once it ends. */
  const [followed, setFollowed] = createSignal<string | null>(null, { name: 'server-software:followed' });
  const stopped = () => softwareChangeAllowed(snapshot());
  const latest = () => jobs.value()?.[0];
  const busy = () => jobActive(latest());

  // Follow an accepted job until it ends: 2 s backing off to 10 s, only while this pane is open.
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  onCleanup(() => { disposed = true; clearTimeout(timer); });
  const follow = (attempt = 0) => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      await jobs.refresh();
      if (disposed) return;
      if (jobActive(untrack(latest))) follow(attempt + 1);
      else {
        timer = undefined; void software.refresh(); void java.refresh();
        // The software decides which content kinds the server loads.
        invalidateServerResources(id(), ['content']);
      }
    }, jobPollDelay(attempt));
  };
  createEffect(busy, (active) => {
    if (!active || timer) return;
    setFollowed(untrack(latest)?.id ?? null);
    follow();
  }, { name: 'server-software:follow' });

  const accepted = (job: SoftwareJob) => {
    seedServerResource(id(), softwareJobsResource, [job, ...(jobs.value() ?? []).filter((entry) => entry.id !== job.id)]);
    setFollowed(job.id);
    follow();
  };
  const outcome = () => { const job = latest(); return job && job.id === followed() ? job : undefined; };
  const javaActions = useJavaActions(snapshot, accepted);
  return { id, software, jobs, java, stopped, busy, accepted, outcome, javaActions };
}
