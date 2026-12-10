import { Button, Dialog, Progress, toast } from '@vesta/ui';
import { For, Show, createEffect, createSignal } from 'solid-js';
import { t } from '../../../localization';
import { customJarReview } from '../../../features/servers/content-model';
import { gameStopped, jobActive } from '../../../features/servers/hosting-model';
import type { SoftwareJob } from '../../../features/servers/hosting-native';
import { IntentMemo } from '../../../features/servers/model';
import type { CustomJarPlan } from '../../../features/servers/native-content';
import type { ServerCommandError, ServerSnapshot } from '../../../features/servers/native';
import { seedServerResource, useServerResource } from '../../../features/servers/resources';
import { javaInventoryResource, softwareJobsResource, softwareResource } from '../../../features/servers/server-resources';
import { serverCommand, useServersClock } from '../../../features/servers/store';
import { sameReviewedPlan } from '../../../features/servers/review-plan';
import { planOutOfDate } from '../../../features/servers/host-removed';
import { Hint, HostingError } from './parts';

/**
 * Owner-only: run a JAR that is already in the server files (`path`), or go back to the managed
 * software saved before (`path` null). Opens straight into the review of what the Host reported,
 * then applies. Files offers it on a root `.jar`; Software offers the way back.
 */
export function CustomJarDialog(props: { snapshot: ServerSnapshot; path: string | null; onClose: () => void; onAccepted?: (job: SoftwareJob) => void }) {
  const now = useServersClock();
  const id = () => props.snapshot.connection.id;
  const software = useServerResource(id, softwareResource);
  const jobs = useServerResource(id, softwareJobsResource);
  const java = useServerResource(id, javaInventoryResource);
  const [plan, setPlan] = createSignal<CustomJarPlan | null>(null, { name: 'server-custom-jar:plan' });
  const [busy, setBusy] = createSignal(false, { name: 'server-custom-jar:busy' });
  const [error, setError] = createSignal<ServerCommandError | null>(null, { name: 'server-custom-jar:error' });
  /** The plan was made again because the Host's copy changed or ran out (v1 Hosts). */
  const [refreshed, setRefreshed] = createSignal(false, { name: 'server-custom-jar:refreshed' });
  const intents = new IntentMemo();
  const stopped = () => gameStopped(props.snapshot);
  const jobRunning = () => jobActive(jobs.value()?.[0]);
  const remaining = () => Math.max(0, Math.floor(((plan()?.expiresAtMs ?? 0) - now()) / 1000));
  const expired = () => !!plan() && remaining() === 0;

  const prepare = async (revision: string) => {
    setBusy(true); setError(null);
    try { setPlan(await serverCommand((client) => client.customJarPlan(id(), props.path, revision))); }
    catch (reason) { setError(reason as ServerCommandError); }
    finally { setBusy(false); }
  };
  // Plan once the software revision is known; a stale revision is refused and shown.
  let revision: string | null = null;
  createEffect(() => software.value()?.revision, (next) => {
    if (!next) return;
    const first = revision === null;
    revision = next;
    if (first) void prepare(next);
  }, { name: 'server-custom-jar:prepare' });

  const apply = async () => {
    let current = plan();
    if (!current || !stopped()) return;
    if (expired()) {
      const previous = current;
      setPlan(null);
      if (!revision) return;
      await prepare(revision);
      current = plan();
      if (!current || !sameReviewedPlan(previous, current)) {
        if (current && previous.reviewConfirms) setRefreshed(true);
        return;
      }
    }
    const planId = current.planId;
    const intentId = intents.idFor({ planId });
    setBusy(true); setError(null); setRefreshed(false);
    try {
      const job = await serverCommand((client) => client.customJarApply(id(), planId, intentId));
      intents.settle();
      // Software follows a job it finds running, so leaving this dialog loses nothing.
      seedServerResource(id(), softwareJobsResource, [job, ...(jobs.value() ?? []).filter((entry) => entry.id !== job.id)]);
      toast.show({ title: t('server-hosting.switch-accepted'), tone: 'neutral' });
      props.onAccepted?.(job);
      props.onClose();
    } catch (reason) {
      const failure = reason as ServerCommandError;
      intents.settle(failure);
      if (current.reviewConfirms && planOutOfDate(failure)) {
        // The Host's plan changed (412) or ran out (410): plan again from the
        // latest software revision and say so.
        setPlan(null);
        await software.refresh();
        revision = software.value()?.revision ?? revision;
        if (revision) await prepare(revision);
        if (plan()) setRefreshed(true);
        return;
      }
      setError(failure);
      if (failure.code === 'confirmation_expired' || failure.code === 'stale_target') setPlan(null);
    } finally { setBusy(false); }
  };

  const title = () => t(props.path ? 'server-hosting.custom-jar-review-title' : 'server-hosting.custom-jar-restore-title');
  return (
    <Dialog open size="md" closeLabel={t('nav.close')} title={title()} onOpenChange={(open) => { if (!open) props.onClose(); }}
      footer={
        <>
          <Button variant="ghost" disabled={busy() && !!plan()} onClick={() => props.onClose()}>{t('common.cancel')}</Button>
          <Button tone="accent" disabled={!plan() || busy() || !stopped() || jobRunning()} onClick={() => void apply()}>
            {t(props.path ? 'server-hosting.custom-jar-apply' : 'server-hosting.custom-jar-restore')}
          </Button>
        </>
      }>
      <div data-vesta="server-software-review" data-server-custom-jar={plan() ? 'review' : 'preparing'}>
        <Show when={plan()} fallback={<Show when={!error()}><Progress size="sm" label={t('server-hosting.preparing')} /></Show>}>
          {(current) => {
            const review = () => customJarReview(current());
            return (
              <>
                <Show when={review().path} fallback={<p data-vesta="server-hosting-hint">{t('server-hosting.custom-jar-restore-description')}</p>}>
                  {(path) => (
                    <dl data-vesta="server-custom-jar-facts">
                      <dt>{t('server-hosting.custom-jar-path')}</dt><dd><code>{path()}</code></dd>
                      <dt>{t('server-hosting.custom-jar-main-class')}</dt>
                      <dd><Show when={review().mainClass} fallback={t('server-hosting.custom-jar-main-class-none')}>{(main) => <code>{main()}</code>}</Show></dd>
                      <dt>{t('server-hosting.custom-jar-java')}</dt>
                      <dd>
                        <Show when={java.value()?.selected} fallback={t('server-hosting.custom-jar-java-unknown')}>
                          {(runtime) => t('server-hosting.custom-jar-java-current', { name: runtime().vendor, version: String(runtime().major) })}
                        </Show>
                      </dd>
                    </dl>
                  )}
                </Show>
                <Show when={refreshed()}><p data-vesta="server-callout" data-tone="warning" role="status">{t('server-hosting.plan-refreshed')}</p></Show>
                <p data-vesta="server-callout" data-tone="warning">{t('server-hosting.backup-first')}</p>
                <Show when={review().risks.length}>
                  <ul data-vesta="server-hosting-warnings"><For each={review().risks}>{(risk) => <li>{t(risk)}</li>}</For></ul>
                </Show>
              </>
            );
          }}
        </Show>
        <Hint when={!stopped()}>{t('server-hosting.stop-first')}</Hint>
        <HostingError error={error()} />
      </div>
    </Dialog>
  );
}
