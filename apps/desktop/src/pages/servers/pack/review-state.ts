import { sameReviewedPlan } from '../../../features/servers/review-plan';
import { createEffect, createMemo, createSignal, onCleanup, untrack } from 'solid-js';
import { gate } from '../../../features/servers/capabilities';
import { newIntentId } from '../../../features/servers/model';
import { defaultInstallChoices, type ConflictChoice } from '../../../features/servers/modpack-area-model';
import {
  backupProfileFor, offerFreshWorld, planSoftwareSwitch, reviewApplyRequest, reviewBlocker, reviewEmpty, reviewNeedsWarningConsent, worldNewerThan,
  type PackRuntime, type ReviewPlan,
} from '../../../features/servers/pack-install-review';
import type { ServerCommandError } from '../../../features/servers/native';
import type { PackInstallApply, PackInstallSource } from '../../../features/servers/native-pack';
import { isActivePhase } from '../../../features/servers/pack-install-job';
import { cancelInstall, dismissInstallResult, packInstallJob, packJobPhase, preparationCancelled, preparePlan, preparedPlan, retryInstall, runInstall } from '../../../features/servers/pack-install-store';
import { planOutOfDate } from '../../../features/servers/host-removed';
import { useServerResource } from '../../../features/servers/resources';
import { backupsResource, softwareResource, worldResource } from '../../../features/servers/server-resources';
import { serverCommand, useServersClock } from '../../../features/servers/store';
import { useModpackArea, type InstallRequestSource } from './area';

const sourceKey = (source: PackInstallSource) => JSON.stringify(source);

/**
 * One install or update review of a stopped server: the plan for the chosen source, the
 * acknowledgements it needs (software switch, warnings), optional backup and fresh world, and
 * apply / cancel / done. The link review and the update dialog share it.
 *
 * Preparation and the install itself belong to the per-server job store: leaving the page or
 * switching servers neither restarts preparation nor loses a running install.
 */
export function useInstallReview(requestSource: () => InstallRequestSource) {
  const area = useModpackArea();
  const now = useServersClock();
  const software = useServerResource(() => area.id(), softwareResource);
  const caps = () => area.snapshot().capabilities;
  const backups = useServerResource(() => area.id(), backupsResource, { enabled: () => gate(caps(), 'backups.create') === 'allowed' });
  const world = useServerResource(() => area.id(), worldResource, { enabled: () => gate(caps(), 'config.view') === 'allowed' });
  const job = () => packInstallJob(area.id());
  const phase = () => packJobPhase(area.id());
  const [source, setSource] = createSignal<PackInstallSource>(untrack(() => requestSource().source), { name: 'pack-review:source' });
  const [plan, setPlan] = createSignal<ReviewPlan | null>(null, { name: 'pack-review:plan' });
  const [picks, setPicks] = createSignal<Record<string, ConflictChoice>>({}, { name: 'pack-review:picks' });
  const [acknowledged, setAcknowledged] = createSignal(false, { name: 'pack-review:acknowledged' });
  const [warningsAcknowledged, setWarningsAcknowledged] = createSignal(false, { name: 'pack-review:warnings-acknowledged' });
  const [backupFirst, setBackupFirst] = createSignal(false, { name: 'pack-review:backup-first' });
  const [resetWorld, setResetWorld] = createSignal<{ name: string; revision: string } | null>(null, { name: 'pack-review:reset-world' });
  const [error, setError] = createSignal<ServerCommandError | null>(null, { name: 'pack-review:error' });
  /** The Host's plan changed or ran out at apply, so it was made again. */
  const [refreshed, setRefreshed] = createSignal(false, { name: 'pack-review:refreshed' });
  let disposed = false;
  let sequence = 0;
  onCleanup(() => { disposed = true; });

  const planning = () => phase() === 'preparing';
  const busy = () => isActivePhase(phase());
  /** The finished install this review started; shown until Done. */
  const outcome = () => (phase() === 'succeeded' ? job().outcome : null);
  const stopped = () => area.snapshot().status?.state === 'stopped' && !['starting', 'waking'].includes(area.snapshot().status?.lifecycle ?? '');
  const running = () => area.snapshot().status?.state === 'running';

  /** What the server runs now, from its software settings. */
  const current = (): PackRuntime | null => {
    const launch = software.value()?.current;
    return launch?.software && launch.version ? { software: launch.software, minecraftVersion: launch.version, loaderVersion: launch.loaderVersion ?? null } : null;
  };

  const acceptPlan = (value: ReviewPlan) => {
    setPlan(value); setAcknowledged(false); setWarningsAcknowledged(false);
    setPicks(defaultInstallChoices(value));
  };
  /** Reattaches to a preparation already running (or finished) for this source. */
  const planNow = async (fresh = false): Promise<void> => {
    const request = ++sequence;
    const target = untrack(source);
    const ready = fresh ? undefined : preparedPlan(area.id(), target);
    if (ready) { acceptPlan(ready); return; }
    const startedRevision = untrack(() => software.value()?.revision);
    setError(null); setPlan(null); setAcknowledged(false);
    try {
      const value = await preparePlan(area.id(), target, { fresh });
      if (disposed || request !== sequence) return;
      if (startedRevision !== undefined && startedRevision !== untrack(() => software.value()?.revision)) return planNow(true);
      acceptPlan(value);
    } catch (reason) {
      if (!disposed && request === sequence && !preparationCancelled(reason)) setError(reason as ServerCommandError);
    }
  };
  // Selecting a version reads runtime metadata; archive analysis waits for Install.
  createEffect(() => sourceKey(source()), () => { setResetWorld(null); setRefreshed(false); if (!untrack(outcome)) void planNow(); }, { name: 'pack-review:plan-source' });
  // A reviewed plan the Host moved past (412) or that ran out (410) is made again and said in one line.
  createEffect(() => {
    const state = job();
    return phase() === 'failed' && state.failedAt === 'install' && !state.uncertain && !!plan()?.reviewConfirms && planOutOfDate(state.error);
  }, (stale) => {
    if (!stale) return;
    retryInstall(area.id());
    setRefreshed(true);
    void planNow(true);
  }, { name: 'pack-review:plan-refreshed' });
  let softwareRevision: string | undefined;
  createEffect(() => software.value()?.revision, (revision) => {
    const previous = softwareRevision; softwareRevision = revision;
    if (previous !== undefined && revision !== previous && !untrack(busy) && !untrack(outcome)) setPlan(null);
  }, { name: 'pack-review:software-revision' });

  const switchTo = () => { const value = plan(); return value ? planSoftwareSwitch(value, current()) : null; };
  const blocker = () => { const value = plan(); return value ? reviewBlocker(value, acknowledged()) : null; };
  const request = createMemo<PackInstallApply | null>(() => { const value = plan(); return value ? reviewApplyRequest(value, picks(), acknowledged(), warningsAcknowledged()) : null; }, { name: 'pack-review:request' });
  const backupProfile = () => backupProfileFor(backups.value()?.profiles ?? [], running());
  /** The world was saved by a newer Minecraft than the pack runs, so it won't load. */
  const worldTooNew = () => !!world.value()?.exists && worldNewerThan(world.value()?.minecraftVersion, plan()?.minecraftVersion);
  const canResetWorld = () => area.snapshot().connection.role === 'owner' && !!plan()
    && (worldTooNew() || offerFreshWorld(!!world.value()?.exists, area.link().installed?.source ?? null, source(), current()?.minecraftVersion, plan()?.minecraftVersion));
  const chooseResetWorld = (checked: boolean) => {
    const value = untrack(() => world.value());
    setResetWorld(checked && value ? { name: value.name, revision: value.revision } : null);
  };
  // A world too new for the pack starts with a new world ticked; unticking keeps the old one.
  createEffect(() => worldTooNew() && canResetWorld(), (offer) => { if (offer && !untrack(resetWorld)) chooseResetWorld(true); }, { name: 'pack-review:world-too-new' });
  /** The switch acknowledgement covers the warnings it causes. */
  const acknowledgeSwitch = (value: boolean) => { setAcknowledged(value); setWarningsAcknowledged(value); };

  /** Apply is ready: stopped, planned, every acknowledgement given and something to change. */
  const canApply = () => {
    const value = plan();
    return !busy() && stopped() && (!value || (!!request() && !blocker() && !reviewEmpty(value) && (!reviewNeedsWarningConsent(value) || warningsAcknowledged())));
  };

  const apply = async () => {
    if (!stopped() || busy()) return;
    if (!plan()) {
      await planNow();
      if (disposed || !plan()) return;
    }
    let reviewed = plan()!;
    // Plans don't expire for the person: re-plan quietly and only stop if what changes differs.
    if (reviewed.expiresAtMs <= now()) {
      try {
        const fresh = await preparePlan(area.id(), untrack(source), { fresh: true });
        if (disposed) return;
        setPlan(fresh);
        if (!sameReviewedPlan(reviewed, fresh)) { setPicks(defaultInstallChoices(fresh)); setAcknowledged(false); setWarningsAcknowledged(false); return; }
        reviewed = fresh;
      } catch (reason) { if (!disposed && !preparationCancelled(reason)) setError(reason as ServerCommandError); return; }
    }
    const body = reviewApplyRequest(reviewed, picks(), acknowledged(), warningsAcknowledged());
    if (!body || blocker() || (reviewNeedsWarningConsent(reviewed) && !warningsAcknowledged())) return;
    setError(null); setRefreshed(false);
    const profile = backupFirst() ? backupProfile() : null;
    void runInstall(area.id(), { body, backupProfile: profile ?? null, resetWorld: untrack(resetWorld), softwareSwitch: !!switchTo() });
  };

  /** Cancel: stops a preparation, else closes the review (never a running install). */
  const close = () => {
    if (busy() && !planning()) return;
    if (planning()) { cancelInstall(area.id()); return; }
    // An uploaded file the review read but nobody linked is cancelled rather than abandoned.
    const uploadId = untrack(() => requestSource().uploadId);
    if (uploadId && !untrack(outcome)) void serverCommand((api) => api.packUploadCancel(area.id(), uploadId, newIntentId())).catch(() => {});
    area.startInstall(null);
  };
  const done = () => dismissInstallResult(area.id());

  return {
    source, setSource, plan, error, refreshed, planNow, current, switchTo, blocker, request,
    acknowledged, acknowledgeSwitch, warningsAcknowledged, setWarningsAcknowledged,
    backupFirst, setBackupFirst, backupProfile, resetWorld, canResetWorld, chooseResetWorld, worldTooNew,
    worldVersion: () => world.value()?.minecraftVersion ?? null,
    planning, busy, outcome, stopped, running, canApply, apply, close, done,
  };
}

export type InstallReview = ReturnType<typeof useInstallReview>;
