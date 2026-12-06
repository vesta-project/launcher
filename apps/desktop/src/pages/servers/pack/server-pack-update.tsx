import { Button, Dialog } from '@vesta/ui';
import { For, Show, createEffect, createSignal, untrack } from 'solid-js';
import { transitionTo } from '../../../app/transition';
import { Icon } from '../../../components/icon';
import { loadVersions, peekVersions } from '../../../features/browse/browse-projects';
import { releaseChangelog } from '../../../features/instances/versions';
import { lifecycleControls } from '../../../features/servers/model';
import { linkProvider } from '../../../features/servers/modpack-area-model';
import { reviewCounts, softwareName, type PackRuntime, type ReviewPlan } from '../../../features/servers/pack-install-review';
import { t } from '../../../localization';
import { useLifecycle } from '../lifecycle';
import { ServerErrorNote } from '../parts';
import { useModpackArea, type InstallRequestSource } from './area';
import { InstallChanges } from './install-changes';
import { InstallJobProgress } from './install-job';
import { ReviewChecks } from './review-checks';
import { useInstallReview } from './review-state';
import '../../library/instance/versions-tab.css';

/** A move of the linked provider pack to another of its versions: reviewed in the update dialog. */
export const isPackUpdate = (request: InstallRequestSource | null | undefined) =>
  !!request && request.mode === 'update' && !!linkProvider(request.source);

const FILE_LIMIT = 50;
const runtime = (value: { software: string; loaderVersion: string | null }) =>
  value.software === 'vanilla' ? softwareName(value.software) : `${softwareName(value.software)}${value.loaderVersion ? ` ${value.loaderVersion}` : ''}`;

/**
 * Update (or move back) the server's linked provider pack, reviewed like an instance's pack
 * update: what changes, the release notes, then the server's own checks (software switch,
 * warnings, backup). The version was chosen before this opened, so it is not asked again.
 * Applying hands over to the install job panel; the result comes back here until Done.
 */
export function ServerPackUpdateDialog(props: { request: InstallRequestSource }) {
  const area = useModpackArea();
  const lifecycle = useLifecycle(area.snapshot);
  const review = useInstallReview(() => props.request);
  const target = () => linkProvider(review.source())!;
  createEffect(() => `${target().provider}:${target().projectId}`, () => {
    const value = untrack(target);
    void loadVersions(value.provider, value.projectId).catch(() => {});
  }, { name: 'pack-update:versions' });
  const versions = () => peekVersions(target().provider, target().projectId) ?? [];
  const installed = () => {
    const linked = linkProvider(area.link().installed?.source ?? null);
    return linked && linked.provider === target().provider && linked.projectId === target().projectId ? linked.versionId : null;
  };
  const label = (id: string | null) => (id ? versions().find((version) => version.id === id)?.version_number ?? id : '');
  /** Versions are newest first: a lower index than the installed one is an update. */
  const kind = (): 'update' | 'downgrade' | 'switch' => {
    const list = versions().map((version) => version.id);
    const to = list.indexOf(target().versionId), from = installed() ? list.indexOf(installed()!) : -1;
    return to < 0 || from < 0 || to === from ? 'switch' : to < from ? 'update' : 'downgrade';
  };

  const [changelog, setChangelog] = createSignal<string | null>(null, { name: 'pack-update:changelog' });
  createEffect(() => `${target().provider}:${target().projectId}:${target().versionId}`, () => {
    const value = untrack(target);
    setChangelog(null);
    let stale = false;
    void releaseChangelog(value.provider === 'curseforge' ? 'CurseForge' : 'Modrinth', value.projectId, value.versionId)
      .then((text) => { if (!stale) setChangelog(text ?? null); }, () => {});
    return () => { stale = true; };
  }, { name: 'pack-update:changelog-load' });

  const onOpenChange = (open: boolean) => {
    if (open) return;
    if (review.outcome()) review.done();
    else review.close();
  };

  return (
    <Show when={!review.outcome()} fallback={
      <Dialog open closeLabel={t('nav.close')} title={t('server-pack.update-complete', { version: label(target().versionId) })} onOpenChange={onOpenChange}
        footer={<>
          <Button variant="ghost" onClick={() => { review.done(); transitionTo(`/servers/${area.id()}/resources`); }}>{t('server-pack.link-open-resources')}</Button>
          <span data-vesta="server-toolbar-spacer" />
          <Show when={review.running() && lifecycleControls(area.snapshot()).restart}>
            <Button variant="outline" icon={<Icon name="icons/actions/reload" />} disabled={!!lifecycle.busy() || lifecycle.pending('restart')}
              onClick={() => void lifecycle.submit('restart')}>{t('server-pack.install-restart')}</Button>
          </Show>
          <Button tone="accent" onClick={review.done}>{t('server-pack.done')}</Button>
        </>}>
        <Show when={review.outcome()?.decisions?.length}><InstallChanges decisions={review.outcome()!.decisions!} /></Show>
      </Dialog>
    }>
      <Dialog open closeLabel={t('nav.close')} title={t(`linking.preview-title-${kind()}`, { version: label(target().versionId) })} onOpenChange={onOpenChange}
        footer={<>
          <Show when={!review.stopped()}><span data-vesta="pack-review-note">{t('server-pack.stop-to-install')}</span></Show>
          <Button variant="ghost" onClick={review.close}>{t('common.cancel')}</Button>
          <Button tone={kind() === 'downgrade' ? 'danger' : 'accent'} disabled={!review.canApply()}
            data-tip={!review.stopped() ? t('server-pack.stop-to-install') : review.blocker() ? t(review.blocker()!) : undefined}
            onClick={() => void review.apply()}>
            {t(`linking.preview-apply-${kind()}`)}
          </Button>
        </>}>
        {/* Only what actually changes: an unchanged game or loader is noise. */}
        <dl data-vesta="version-comparison">
          <dt>{t('versions.pack-version')}</dt>
          <dd>{installed() ? `${label(installed())} → ` : ''}{label(target().versionId)}</dd>
          <Show when={review.plan()}>
            {(plan) => <RuntimeChanges plan={plan()} current={review.current()} />}
          </Show>
        </dl>
        <Show when={review.plan()} fallback={
          <>
            <p data-vesta="version-muted">{t('linking.preview-loading')}</p>
            <InstallJobProgress serverId={area.id()} />
            <ServerErrorNote error={review.error()} onRetry={() => void review.planNow(true)} />
          </>
        }>
          {(plan) => <FileChanges plan={plan()} />}
        </Show>
        <Show when={changelog()}>
          {(text) => (
            <div data-vesta="pack-notes">
              <h4>{t('linking.preview-whats-new')}</h4>
              <pre data-vesta="release-notes">{text()}</pre>
            </div>
          )}
        </Show>
        <div data-vesta="pack-update-checks">
          <ReviewChecks review={review} switchShown />
        </div>
        <Show when={kind() === 'downgrade'}>
          <p data-vesta="version-warning">{t('linking.preview-downgrade-warning')}</p>
        </Show>
        <Show when={!review.resetWorld()}>
          <div data-vesta="keep-note">
            <Icon name="icons/controls/success" size={16} />
            <span>
              <strong>{t('linking.preview-keep-title')}</strong>
              <small>{t('linking.preview-keep-description')}</small>
            </span>
          </div>
        </Show>
        <Show when={review.plan()}><ServerErrorNote error={review.error()} /></Show>
      </Dialog>
    </Show>
  );
}

/** Minecraft and the loader, each only when the pack moves the server to another one. */
function RuntimeChanges(props: { plan: ReviewPlan; current: PackRuntime | null }) {
  const from = () => props.current;
  const loaderChanges = () => !!from() && (from()!.software !== props.plan.software || (from()!.loaderVersion ?? null) !== (props.plan.loaderVersion ?? null));
  return (
    <>
      <Show when={from() && from()!.minecraftVersion !== props.plan.minecraftVersion}>
        <dt>{t('versions.minecraft-version')}</dt>
        <dd>{from()!.minecraftVersion} → {props.plan.minecraftVersion}</dd>
      </Show>
      <Show when={loaderChanges()}>
        <dt>{t('versions.modloader')}</dt>
        <dd>{runtime(from()!)} → {runtime(props.plan)}</dd>
      </Show>
    </>
  );
}

/** "3 added · 4 updated", with the paths one click away; nothing when the plan can't know yet. */
function FileChanges(props: { plan: ReviewPlan }) {
  const groups = () => (props.plan.deferred ? [] : reviewCounts(props.plan).filter((group) => group.key === 'added' || group.key === 'updated' || group.key === 'removed'));
  const summary = () => groups().map((group) => t(`linking.preview-count-${group.key as 'added' | 'updated' | 'removed'}`, { count: group.paths.length })).join(' · ');
  const paths = () => groups().flatMap((group) => group.paths);
  return (
    <Show when={summary()}>
      <details data-vesta="change-summary">
        <summary>{summary()}</summary>
        <ul>
          <For each={paths().slice(0, FILE_LIMIT)}>{(path) => <li>{path}</li>}</For>
          <Show when={paths().length > FILE_LIMIT}>
            <li>{t('linking.preview-more-files', { count: paths().length - FILE_LIMIT })}</li>
          </Show>
        </ul>
      </details>
    </Show>
  );
}
