import { Metadata } from '../../../components/metadata';
import { Badge, Button, Select, toast } from '@vesta/ui';
import { Show, createEffect, createSignal, untrack } from 'solid-js';
import { transitionTo } from '../../../app/transition';
import { Icon } from '../../../components/icon';
import { sourceById } from '../../../features/browse/browse-model';
import { loadProject, loadVersions, peekProject, peekVersions } from '../../../features/browse/browse-projects';
import { initials, serverArt } from '../../../features/servers/art';
import { lifecycleControls } from '../../../features/servers/model';
import { linkProvider, linkSourceKind, linkSourceLabel, offerToPlayers } from '../../../features/servers/modpack-area-model';
import { softwareName, type ReviewPlan } from '../../../features/servers/pack-install-review';
import type { ServerCommandError } from '../../../features/servers/native';
import type { PackInstallSource } from '../../../features/servers/native-pack';
import { t } from '../../../localization';
import { useLifecycle } from '../lifecycle';
import { ServerErrorNote } from '../parts';
import { useModpackArea, type InstallRequestSource } from './area';
import { InstallChanges } from './install-changes';
import { InstallJobProgress } from './install-job';
import { ReviewChecks } from './review-checks';
import { useInstallReview } from './review-state';

/**
 * Link a modpack to the stopped server inline on its modpack page, choosing the version here.
 * A required software switch is part of the install and needs one acknowledgement; changes are
 * reviewed without downloading payloads; backup and fresh-world selection are optional. Updates
 * of a linked provider pack use the update dialog instead.
 */
export function InstallOnServerDialog(props: { request: InstallRequestSource }) {
  const area = useModpackArea();
  const lifecycle = useLifecycle(area.snapshot);
  const review = useInstallReview(() => props.request);
  const update = () => props.request.mode === 'update';

  return (
    <InlineInstall
      title={<ReviewTitle source={review.source()} name={props.request.name} />}
      description={<ReviewSummary source={review.source()} />}
      footer={
        <Show when={!review.outcome()} fallback={
          <>
            <Button variant="ghost" onClick={() => { review.done(); transitionTo(`/servers/${area.id()}/resources`); }}>{t('server-pack.link-open-resources')}</Button>
            <span data-vesta="server-toolbar-spacer" />
            <Show when={review.running() && lifecycleControls(area.snapshot()).restart}>
              <Button variant="outline" icon={<Icon name="icons/actions/reload" />} disabled={!!lifecycle.busy() || lifecycle.pending('restart')}
                onClick={() => void lifecycle.submit('restart')}>{t('server-pack.install-restart')}</Button>
            </Show>
            <Button tone="accent" onClick={review.done}>{t('server-pack.done')}</Button>
          </>
        }>
          <span data-vesta="pack-review-note">{!review.stopped() ? t('server-pack.stop-to-install') : ''}</span>
          <Button variant="ghost" onClick={review.close}>{t('common.cancel')}</Button>
          <Button tone="accent" disabled={!review.canApply()}
            data-tip={!review.stopped() ? t('server-pack.stop-to-install') : review.blocker() ? t(review.blocker()!) : undefined} onClick={() => void review.apply()}>
            {t(update() ? 'server-pack.review-update' : 'server-pack.review-install')}
          </Button>
        </Show>
      }>
      <Show when={review.outcome()} fallback={
        <div data-vesta="pack-review">
          <VersionCard source={review.source()} onSource={review.setSource} plan={review.plan()} disabled={review.busy() || !review.stopped()} />
          <Show when={review.plan()} fallback={
            <div data-vesta="pack-review-loading">
              <InstallJobProgress serverId={area.id()} />
              <ServerErrorNote error={review.error()} onRetry={() => void review.planNow(true)} />
            </div>
          }>
            <ReviewChecks review={review} />
            <InstallJobProgress serverId={area.id()} />
            <ServerErrorNote error={review.error()} />
          </Show>
        </div>
      }>
        {(result) => (
          <div data-vesta="modpack-install-done" role="status">
            <span data-vesta="modpack-done-mark"><Icon name="icons/controls/check" size={20} /></span>
            <h4>{t('server-pack.install-complete')}</h4>
            <Show when={result().decisions?.length}><InstallChanges serverId={area.id()} decisions={result().decisions!} /></Show>
            <Show when={!update()}><OfferToPlayers /></Show>
          </div>
        )}
      </Show>
    </InlineInstall>
  );
}

/**
 * The dialog's title: pack art beside the name and source tag, with the provider's one-line
 * summary under the name. The summary is read once, as the dialog's description.
 */
function ReviewTitle(props: { source: PackInstallSource; name: string }) {
  const area = useModpackArea();
  const provider = () => linkProvider(props.source);
  createEffect(() => { const value = provider(); return value ? `${value.provider}:${value.projectId}` : null; }, (key) => {
    const value = key ? linkProvider(untrack(() => props.source)) : null;
    if (value) void loadProject(value.provider, value.projectId).catch(() => {});
  }, { name: 'pack-review:project' });
  const project = () => { const value = provider(); return value ? peekProject(value.provider, value.projectId) : undefined; };
  const kind = () => linkSourceKind(props.source);
  const name = () => project()?.name ?? (props.name || t('server-pack.untitled'));
  const icon = () => project()?.icon_url ?? serverArt(`${area.snapshot().connection.serverId}:review:${name()}`, initials(name()));
  const sourceName = () => (kind() === 'modrinth' || kind() === 'curseforge' ? sourceById(kind() as 'modrinth' | 'curseforge').label : t(linkSourceLabel[kind() as 'upload' | 'vesta']));
  return (
    <span data-vesta="pack-review-title" data-summary={project()?.summary ? '' : undefined}>
      <img src={icon()} alt="" width={40} height={40} draggable="false" />
      <span data-vesta="pack-review-name">
        <span>{name()}</span>
        <span data-vesta="source-tag" data-source={kind()}>{sourceName()}</span>
      </span>
      <Show when={project()?.summary}>
        {(text) => <span data-vesta="pack-review-summary" aria-hidden="true" data-tip-overflow>{text()}</span>}
      </Show>
    </span>
  );
}

/** The provider's summary for assistive technology; the title shows it under the name. */
function ReviewSummary(props: { source: PackInstallSource }) {
  const summary = () => { const value = linkProvider(props.source); return value ? peekProject(value.provider, value.projectId)?.summary : undefined; };
  return <Show when={summary()}>{(text) => <span>{text()}</span>}</Show>;
}

/**
 * The version as one row, like an instance's modpack card: the version (a dropdown for provider
 * packs), what the server runs now, the pack's runtime and its update state.
 */
function VersionCard(props: { source: PackInstallSource; onSource: (source: PackInstallSource) => void; plan: ReviewPlan | null; disabled: boolean }) {
  const area = useModpackArea();
  const provider = () => linkProvider(props.source);
  createEffect(() => { const value = provider(); return value ? `${value.provider}:${value.projectId}` : null; }, (key) => {
    const value = key ? linkProvider(untrack(() => props.source)) : null;
    if (value) void loadVersions(value.provider, value.projectId).catch(() => {});
  }, { name: 'pack-review:versions' });
  const versions = () => { const value = provider(); return value ? peekVersions(value.provider, value.projectId) ?? [] : []; };
  const installed = () => {
    const linked = linkProvider(area.link().installed?.source ?? null);
    const value = provider();
    return linked && value && linked.provider === value.provider && linked.projectId === value.projectId ? linked.versionId : null;
  };
  const versionName = (id: string | null) => (id ? versions().find((version) => version.id === id)?.version_number ?? id : '');
  /** Versions are newest first: a lower index than the installed one is an update. */
  const state = (): 'update' | 'installed' | 'older' | null => {
    const from = installed(), to = provider()?.versionId;
    if (!from || !to) return null;
    if (from === to) return 'installed';
    const list = versions().map((version) => version.id);
    const a = list.indexOf(to), b = list.indexOf(from);
    return a < 0 || b < 0 ? null : a < b ? 'update' : 'older';
  };
  /** The pack's runtime as separate facts: Minecraft, then the loader and its version. */
  const loader = () => (props.plan && props.plan.software !== 'vanilla' ? `${softwareName(props.plan.software)}${props.plan.loaderVersion ? ` ${props.plan.loaderVersion}` : ''}` : null);
  return (
    <div data-vesta="pack-review-version">
      <Show when={provider()} fallback={<span data-vesta="pack-review-version-static"><small>{t('server-pack.review-version')}</small><strong>{t(linkSourceLabel[linkSourceKind(props.source) as 'upload' | 'vesta'])}</strong></span>}>
        {(value) => (
          <Select size="sm" aria-label={t('server-pack.review-version')} value={value().versionId} disabled={props.disabled || !versions().length}
            onChange={(versionId: string) => { if (versionId && versionId !== value().versionId) props.onSource({ source: 'provider', provider: value().provider, projectId: value().projectId, versionId }); }}
            placeholder={versionName(value().versionId)}
            options={versions().map((version) => ({ value: version.id, label: version.version_number, description: <Metadata parts={[version.game_versions.slice(0, 2).join(', '), version.loaders.join(', ')]} /> }))} />
        )}
      </Show>
      <span data-vesta="pack-review-version-meta">
        <Show when={installed()}>{(id) => <span>{t('server-pack.review-installed', { version: versionName(id()) })}</span>}</Show>
        <Show when={props.plan}>{(value) => <span>{t('server-pack.minecraft', { version: value().minecraftVersion })}</span>}</Show>
        <Show when={loader()}>{(value) => <span>{value()}</span>}</Show>
      </span>
      <Show when={state()}>
        {(value) => (
          <Badge size="sm" variant="soft" tone={value() === 'update' ? 'accent' : value() === 'older' ? 'warning' : 'neutral'}>
            {t(value() === 'update' ? 'server-pack.review-badge-update' : value() === 'older' ? 'server-pack.review-badge-older' : 'server-pack.review-badge-installed')}
          </Badge>
        )}
      </Show>
    </div>
  );
}

/**
 * After linking: players still get whatever the client pack says. Offer the same modpack to them
 * as a separate, explicit step (disabled until the agent delivers it).
 */
function OfferToPlayers() {
  const area = useModpackArea();
  const [busy, setBusy] = createSignal(false, { name: 'modpack-install:offer-busy' });
  const [error, setError] = createSignal<ServerCommandError | null>(null, { name: 'modpack-install:offer-error' });
  const option = () => offerToPlayers(area.workspace(), area.gates());
  const offer = async () => {
    setBusy(true); setError(null);
    try {
      await area.setClientMode('server-modpack');
      toast.show({ title: t('server-pack.mode-saved'), tone: 'success' });
    } catch (reason) { setError(reason as ServerCommandError); }
    finally { setBusy(false); }
  };
  return (
    <Show when={option()}>
      {(value) => (
        <div data-vesta="modpack-offer" data-disabled={value().enabled ? undefined : ''}>
          <span data-vesta="modpack-offer-copy">
            <strong>{t('server-pack.offer-title')}</strong>
            <span>{t(value().note === 'coming-soon' ? 'server-pack.mode-coming-soon' : 'server-pack.offer-description')}</span>
          </span>
          <Show when={value().note === 'coming-soon'}><Badge size="sm" variant="outline" tone="neutral">{t('server-pack.coming-soon')}</Badge></Show>
          <Button size="sm" variant="outline" disabled={!value().enabled || busy()} onClick={() => void offer()}>{t('server-pack.offer-action')}</Button>
          <ServerErrorNote error={error()} />
        </div>
      )}
    </Show>
  );
}

/** Reuse the server panel layout for the install's version, progress and result. */
function InlineInstall(props: { title?: import('@solidjs/web').JSX.Element; description?: import('@solidjs/web').JSX.Element; footer?: import('@solidjs/web').JSX.Element; children?: import('@solidjs/web').JSX.Element; [key: string]: unknown }) {
  return <div data-vesta="modpack-scroll"><section data-vesta="modpack-panel"><header data-vesta="modpack-panel-head"><h3>{props.title}</h3></header><div data-vesta="modpack-panel-body">{props.children}<div data-vesta="modpack-card-actions">{props.footer}</div></div></section></div>;
}
