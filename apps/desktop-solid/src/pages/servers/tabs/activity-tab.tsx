import { Badge, Button, SegmentedControl } from '@vesta/ui';
import { For, Show, createSignal } from 'solid-js';
import type { Tone } from '@vesta/ui';
import { Icon } from '../../../components/icon';
import { PlayerHead } from '../../../components/player-head';
import { ACCOUNT_TYPE_GUEST, activeAccount } from '../../../features/accounts/accounts';
import { gate } from '../../../features/servers/capabilities';
import { t } from '../../../localization';
import { age } from '../../../features/servers/model';
import { activityPageRows, describeOperation, isTerminal, operationStateMessage } from '../../../features/servers/operations-model';
import { serverOperations, useServersClock } from '../../../features/servers/store';
import { stableConnectionId } from '../../../features/servers/connection-id';
import { useServerResource } from '../../../features/servers/resources';
import { operationsResource, operationHistoryResource, usersResource } from '../../../features/servers/server-resources';
import type { OperationActor, ServerOperation, ServerSnapshot } from '../../../features/servers/native';
import { ServerErrorNote } from '../parts';
import { PaneRefreshButton } from '../refresh-button';

const stateTone = (operation: ServerOperation): Tone => {
  if (operation.reconciling) return 'warning';
  switch (operation.state) {
    case 'succeeded': return 'success';
    case 'failed':
    case 'recovery_required': return 'danger';
    case 'cancelled': return 'neutral';
    default: return 'accent';
  }
};

/** A task author's Minecraft face: the account linked to that person, or for you, the one you play on. */
export type ActorHead = (actor: OperationActor | null | undefined) => string | undefined;

/** Faces for task authors, read from the same people list as Access when this person may see it. */
export function useActorHeads(snapshot: () => ServerSnapshot): ActorHead {
  const users = useServerResource(stableConnectionId(snapshot), usersResource, {
    enabled: () => gate(snapshot().capabilities, 'principals.view') === 'allowed',
  });
  return (actor) => {
    if (actor?.kind !== 'principal') return undefined;
    const linked = users.value()?.find((user) => user.id === actor.principalId)?.minecraftAccounts[0]?.uuid;
    if (linked || !actor.self) return linked;
    const mine = activeAccount();
    return mine && mine.account_type !== ACCOUNT_TYPE_GUEST ? mine.uuid : undefined;
  };
}

/** One task: who did what, exactly, from where and when, and how it ended. */
export function ActivityRow(props: { operation: ServerOperation; now: number; compact?: boolean; head?: ActorHead }) {
  const description = () => describeOperation(props.operation);
  const when = () => age(props.operation.createdAtMs, props.now);
  const actorName = () => t(description().actor.message, description().actor.args);
  const automated = () => description().event || props.operation.actor?.kind === 'workflow' || props.operation.actor?.kind === 'system';
  const action = () => {
    const current = description();
    const args = { ...current.action.args, ...(current.duration ? { time: t(current.duration.message, { count: current.duration.count }) } : {}) };
    return t(current.action.message, args);
  };
  return (
    <li data-vesta="server-activity-row" data-state={props.operation.state} data-compact={props.compact ? '' : undefined}>
      {/* People show their face (or their initial, not "You"); work the server did itself shows its kind. */}
      <Show
        when={!automated()}
        fallback={<span data-vesta="server-activity-avatar" data-automated aria-hidden="true"><Icon name="icons/content/timer" size={14} /></span>}
      >
        <PlayerHead
          uuid={props.head?.(props.operation.actor)}
          name={props.operation.actor?.kind === 'principal' ? props.operation.actor.displayName : actorName()}
          size={28}
        />
      </Show>
      <div data-vesta="server-activity-body">
        <p data-vesta="server-activity-line">
          <Show when={!description().event} fallback={<strong>{action()}</strong>}>
            <strong>{actorName()}</strong> {action()}
          </Show>
        </p>
        <Show when={description().command}>
          {(command) => <code data-vesta="server-activity-command">{command()}</code>}
        </Show>
        <Show when={description().detail}>
          {(detail) => <p data-vesta="server-activity-detail">“{detail()}”</p>}
        </Show>
        <p data-vesta="server-activity-meta">
          <span>{t('servers.ago', { time: t(when().message, { count: when().count }) })}</span>
          <Show when={description().device}>{(device) => <span>{device()}</span>}</Show>
          <Show when={description().outcome}>{(outcome) => <span>{t(outcome())}</span>}</Show>
        </p>
      </div>
      <Badge size="sm" tone={stateTone(props.operation)} variant="soft">{t(operationStateMessage(props.operation))}</Badge>
    </li>
  );
}

/** Every task, newest first, opened in place from the Overview ("Show all"); `onBack` returns there. */
export function ActivityTab(props: { snapshot: ServerSnapshot; onBack?: () => void }) {
  const now = useServersClock();
  const id = () => props.snapshot.connection.id;
  const head = useActorHeads(() => props.snapshot);
  const [filter, setFilter] = createSignal<'all' | 'mine'>('all', { name: 'server-activity:filter' });
  // Shared with Overview: switching between them reuses the read; the topic keeps it live.
  const tasks = useServerResource(stableConnectionId(() => props.snapshot), operationsResource);
  const [cursors, setCursors] = createSignal<string[]>([], { name: 'server-activity:cursors' });
  const cursor = () => cursors().at(-1);
  const history = useServerResource(stableConnectionId(() => props.snapshot), operationHistoryResource, {
    args: () => cursor()!, enabled: () => !!cursor(),
  });
  const page = () => cursor() ? history.value() : tasks.value();
  const refreshing = () => cursor() ? history.refreshing() : tasks.refreshing();
  const loading = () => cursor() ? history.loading() : tasks.loading();
  const refresh = () => cursor() ? history.refresh() : tasks.refresh();
  const visible = () => [...new Map([
    ...activityPageRows(page()?.items ?? [], serverOperations(id()), !cursor()),
    ...serverOperations(id()).filter(operation => !isTerminal(operation) || operation.reconciling),
  ].map(operation => [operation.operationId, operation])).values()].filter((operation) =>
    filter() === 'all' || operation.actor?.kind === 'principal' && operation.actor.self)
    .toSorted((a,b) => Number(!isTerminal(b) || !!b.reconciling) - Number(!isTerminal(a) || !!a.reconciling));

  return (
    <div data-vesta="server-activity">
      <div data-vesta="pane-toolbar">
        <Show when={props.onBack}>
          {(back) => <Button size="sm" variant="ghost" icon={<Icon name="icons/navigation/arrow-back" />} onClick={() => back()()}>{t('servers.tab.overview')}</Button>}
        </Show>
        <SegmentedControl
          size="md"
          aria-label={t('servers.activity.filter')}
          value={filter()}
          onChange={(value) => setFilter(value as 'all' | 'mine')}
          options={[
            { value: 'all', label: t('servers.activity.all') },
            { value: 'mine', label: t('servers.activity.mine') },
          ]}
        />
        <span data-vesta="server-toolbar-spacer" />
        <PaneRefreshButton busy={refreshing()} onClick={() => void refresh()} />
      </div>
      <div data-vesta="server-pane-body">
        <ServerErrorNote error={cursor() ? history.error() : tasks.error()} onRetry={() => void refresh()} />
        <Show when={visible().length > 0} fallback={<p data-vesta="server-muted">{loading() ? t('servers.loading') : t('servers.activity.empty')}</p>}>
          <ul data-vesta="server-activity-list" aria-label={t('servers.tab.activity')}>
            <For each={visible()} keyed={(operation) => operation.operationId}>
              {(operation) => <ActivityRow operation={operation()} now={now()} head={head} />}
            </For>
          </ul>
        </Show>
        <div data-vesta="server-backup-actions" aria-label={t('servers.activity.pages')}>
          <Show when={cursors().length}><Button size="sm" variant="outline" disabled={refreshing()} onClick={() => setCursors((items) => items.slice(0, -1))}>{t('servers.activity.newer')}</Button></Show>
          <Show when={page()?.nextCursor}><Button size="sm" variant="outline" disabled={refreshing()} onClick={() => { const next = page()?.nextCursor; if (next && next !== cursor()) setCursors((items) => [...items, next]); }}>{t('servers.activity.older')}</Button></Show>
        </div>
      </div>
    </div>
  );
}
