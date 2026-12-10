import { transitionTo } from '../../../app/transition';
import { For, Show, createSignal } from 'solid-js';
import { Button } from '@vesta/ui';
import { stableConnectionId } from '../../../features/servers/connection-id';
import { t } from '../../../localization';
import { anyVisible, gate } from '../../../features/servers/capabilities';
import { softwareLabel } from '../../../features/servers/host-add-model';
import { serverPressure, useServerResource } from '../../../features/servers/resources';
import { operationsResource, softwareResource } from '../../../features/servers/server-resources';
import { agentReachable, extraWarnings, headerNotice } from '../../../features/servers/shell-model';
import { OnlinePlayersSummary } from './players-tab';
import { ActivityRow, ActivityTab, useActorHeads } from './activity-tab';
import { serverOperations, useServerTopic, useServersClock } from '../../../features/servers/store';
import type { ServerSnapshot } from '../../../features/servers/native';
import { OverviewGraphs } from './overview-graphs';
import { Sensitive, ServerErrorNote } from '../parts';
import { PlayOnServerCard, canGetModpack, offersClientPack } from '../pack/get-modpack';
import { ServerStorageDetail } from '../server-storage';
import '../../library/instance/overview-tab.css';

/** The server's home; "Show all" on Recent tasks opens the full history in its place. */
export function OverviewTab(props: { snapshot: ServerSnapshot }) {
  const [history, setHistory] = createSignal(false, { name: 'server-overview:history' });
  return (
    <Show when={history()} fallback={<OverviewHome snapshot={props.snapshot} onHistory={() => setHistory(true)} />}>
      <ActivityTab snapshot={props.snapshot} onBack={() => setHistory(false)} />
    </Show>
  );
}

function OverviewHome(props: { snapshot: ServerSnapshot; onHistory: () => void }) {
  const now = useServersClock();
  const id = stableConnectionId(() => props.snapshot);
  const metricsAllowed = () => gate(props.snapshot.capabilities, 'metrics.view') === 'allowed';
  const [showGraphs, setShowGraphs] = createSignal(false, { name: 'server-overview:performance' });
  useServerTopic(() => showGraphs() && metricsAllowed() && props.snapshot.state.phase === 'online' ? id() : undefined, 'metrics');
  const recent = () => serverOperations(id()).slice(0, 4);
  const head = useActorHeads(() => props.snapshot);
  // Recent tasks: one cached read per connection; the operations topic keeps it current.
  const operations = useServerResource(id, operationsResource, { enabled: () => agentReachable(props.snapshot) && anyVisible(props.snapshot.capabilities, ['tasks.view']) });
  // What it runs, for people who may see the software (the header drops it when narrow).
  const software = useServerResource(id, softwareResource, {
    enabled: () => agentReachable(props.snapshot) && gate(props.snapshot.capabilities, 'content.install') === 'allowed',
  });
  const softwareText = () => {
    const current = software.value()?.current;
    if (!current) return null;
    if (current.customJar) return t('servers.overview.custom-jar');
    const name = softwareLabel(current.software);
    return name && current.loaderVersion ? `${name} ${current.loaderVersion}` : name;
  };
  const offersPack = () => offersClientPack(props.snapshot);
  const packCard = () => offersPack() ? null : props.snapshot.pack;
  // The disk this server uses, read from the server itself, for people who may see it.
  const storageVisible = () => agentReachable(props.snapshot) && gate(props.snapshot.capabilities, 'storage.view') === 'allowed';
  /** Warnings beyond the one the header strip already shows. */
  const warnings = () => extraWarnings(props.snapshot, headerNotice(props.snapshot, now(), serverPressure(id())));

  const goto = (section: string) => transitionTo(`/servers/${encodeURIComponent(props.snapshot.connection.id)}/${section}`);
  const playersVisible = () => anyVisible(props.snapshot.capabilities, ['players.view']);

  // Laid out like an instance's Overview: what changes (graphs, tasks) in the main column,
  // the server at a glance (players, pack, storage, details) beside it; narrow panes stack them.
  return (
    <div data-vesta="overview" data-server-overview>
      <div data-vesta="overview-main">
        <ServerErrorNote error={operations.error()} onRetry={() => void operations.refresh()} />
        <Show when={warnings().length > 0}>
          <div data-vesta="server-callout" data-tone="warning" role="status">
            <For each={warnings()}>{(message) => <p>{t(message)}</p>}</For>
          </div>
        </Show>

        <Show when={canGetModpack(props.snapshot) && offersPack()}>
          <PlayOnServerCard snapshot={props.snapshot} />
        </Show>

        <Show when={metricsAllowed()}>
          <Button size="sm" variant="ghost" aria-expanded={showGraphs() ? "true" : "false"} onClick={() => setShowGraphs(value => !value)}>
            {t('servers.overview.performance')}
          </Button>
          <Show when={showGraphs()}>
            <OverviewGraphs snapshot={props.snapshot} id={id()} now={now()} />
          </Show>
        </Show>

        <Show when={recent().length > 0}>
          <section aria-labelledby="server-overview-recent">
            <header data-vesta="overview-panel-header">
              <h2 id="server-overview-recent">{t('servers.overview.recent')}</h2>
              <Button size="sm" variant="ghost" onClick={() => props.onHistory()}>{t('servers.overview.show-all')}</Button>
            </header>
            <ul data-vesta="server-activity-list">
              <For each={recent()} keyed={(operation) => operation.operationId}>
                {(operation) => <ActivityRow operation={operation()} now={now()} head={head} compact />}
              </For>
            </ul>
          </section>
        </Show>
      </div>

      <aside data-vesta="overview-side">
        <Show when={playersVisible()}>
          <OnlinePlayersSummary snapshot={props.snapshot} />
        </Show>

        <Show when={packCard()}>
          {(pack) => (
            <section data-vesta="overview-panel" aria-labelledby="server-overview-pack">
              <header data-vesta="overview-panel-header">
                <h2 id="server-overview-pack">{t('servers.overview.pack')}</h2>
                <PackAction snapshot={props.snapshot} onOpen={() => goto('pack')} />
              </header>
              <Show when={pack().status === 'published'} fallback={<p data-vesta="overview-quiet">{t('servers.overview.pack-unpublished')}</p>}>
                <dl data-vesta="overview-facts">
                  <div><dt>{t('servers.overview.pack-revision')}</dt><dd>{pack().hostedRevision}</dd></div>
                  <div><dt>{t('servers.overview.pack-minimum')}</dt><dd>{pack().minimumRevision}</dd></div>
                </dl>
              </Show>
            </section>
          )}
        </Show>

        <Show when={storageVisible()}>
          <section data-vesta="overview-panel" aria-labelledby="server-overview-storage">
            <header data-vesta="overview-panel-header">
              <h2 id="server-overview-storage">{t('vesta-server.storage.title')}</h2>
              <Show when={gate(props.snapshot.capabilities, 'files.list') === 'allowed'}>
                <Button size="sm" variant="ghost" onClick={() => goto('files')}>{t('servers.overview.open-files')}</Button>
              </Show>
            </header>
            <ServerStorageDetail connectionId={props.snapshot.connection.id} compact />
          </section>
        </Show>

        <section data-vesta="overview-panel" aria-labelledby="server-overview-details">
          <header data-vesta="overview-panel-header"><h2 id="server-overview-details">{t('overview.details')}</h2></header>
          <dl data-vesta="overview-facts">
            <Show when={props.snapshot.info?.minecraftVersion}><div><dt>{t('servers.overview.minecraft')}</dt><dd>{props.snapshot.info?.minecraftVersion}</dd></div></Show>
            <Show when={softwareText()}><div><dt>{t('server-hosting.software')}</dt><dd>{softwareText()}</dd></div></Show>
            <Show when={props.snapshot.info?.agentVersion}><div><dt>{t('servers.overview.agent')}</dt><dd>{props.snapshot.info?.agentVersion}</dd></div></Show>
            <div><dt>{t('servers.server-id')}</dt><dd><code><Sensitive label={t('servers.server-id')}>{props.snapshot.connection.serverId}</Sensitive></code></dd></div>
          </dl>
        </section>
      </aside>
    </div>
  );
}

/** All publication changes go through the client-pack review workspace. */
function PackAction(props: { snapshot: ServerSnapshot; onOpen: () => void }) {
  return <Show when={gate(props.snapshot.capabilities, 'pack.edit') === 'allowed' || gate(props.snapshot.capabilities, 'pack.download') === 'allowed' || gate(props.snapshot.capabilities, 'pack.access') === 'allowed'}>
    <Button size="sm" variant="ghost" onClick={() => props.onOpen()}>{t('servers.overview.open-pack')}</Button>
  </Show>;
}
