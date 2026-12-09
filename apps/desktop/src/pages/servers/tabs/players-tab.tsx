import { Metadata } from '../../../components/metadata';
import { Badge, Button, Dialog, IconButton, Menu, MenuItem, MenuSeparator, SegmentedControl, Select, TextField, toast } from '@vesta/ui';
import { For, Show, createMemo, createSignal, untrack } from 'solid-js';
import { EmptyLine, EmptyState } from '../../../components/empty-state';
import { Icon } from '../../../components/icon';
import { PlayerHead } from '../../../components/player-head';
import { formatDate, formatNumber, t } from '../../../localization';
import type { MessageId } from '../../../localization/messages';
import { gate } from '../../../features/servers/capabilities';
import { stableConnectionId } from '../../../features/servers/connection-id';
import { isPlayerName, newIntentId } from '../../../features/servers/model';
import { errorMessage } from '../../../features/servers/errors';
import { playersNative } from '../../../features/servers/host-features';
import { afterFailure, isWhitelist, moderationRequest, routeFor, standing, type Attempt, type AttemptFields } from '../../../features/servers/moderation-attempt';
import { banDuration } from '../../../features/servers/operations-model';
import {
  BAN_DURATIONS, PLAYER_FILTERS, PLAYER_PAGE_SIZE, playerPage, banExpiry, filterCounts, filterPlayers, isPlayerUuid, mergePlayers, playerChips,
  resolveWhitelistPlayer, type KnownPlayer, type PlayerFilter,
} from '../../../features/servers/player-manager';
import { effectiveValue, parseProperties, propertyDef } from '../../../features/servers/properties-model';
import { invalidateServerResources, useServerResource } from '../../../features/servers/resources';
import { PLAYER_LIST_RESOURCES, bansResource, operatorsResource, propertiesResource, whitelistResource } from '../../../features/servers/server-resources';
import { agentReachable } from '../../../features/servers/shell-model';
import { putOperations, serverCommand, serverPlayers, useServersClock } from '../../../features/servers/store';
import type { ModerationAction, ServerCommandError, ServerSnapshot } from '../../../features/servers/native';
import { Sensitive, ServerErrorNote } from '../parts';
import { CopyValue, SettingsPage, SettingsSearch } from '../settings-parts';
import { useServerShell } from '../shell-context';

type Action = ModerationAction['action'];
type Request = { action: Action; player: string; choices?: Action[] };

const running = (snapshot: ServerSnapshot) => snapshot.status?.state === 'running' && !!snapshot.status.generation;

/** Most online players the Overview lists; the rest are one click away in Players. */
const SUMMARY_LIMIT = 5;

/** A player the Overview asked Players to open, read once when Players mounts. */
let focusRequest: { id: string; key: string } | null = null;

/**
 * Who is online right now, for the Overview: the count and the first few players as the same
 * rows the Players list uses (heads from the whitelist and operators when known). A row opens
 * that player in Players. The roster comes from the shared live stream; one from another run,
 * or one the server can't observe, reads as unknown.
 */
export function OnlinePlayersSummary(props: { snapshot: ServerSnapshot }) {
  const shell = useServerShell();
  const id = stableConnectionId(() => props.snapshot);
  const reachable = () => agentReachable(props.snapshot);
  const live = () => reachable() && running(props.snapshot);
  // Cached lists Players reads too, only for the UUIDs behind the heads.
  const whitelist = useServerResource(id, whitelistResource, { enabled: live });
  const ops = useServerResource(id, operatorsResource, { enabled: live });
  const properties = useServerResource(id, propertiesResource, {
    enabled: () => live() && gate(props.snapshot.capabilities, 'config.view') === 'allowed',
  });
  /** The roster for the run on screen, or null when it can't be trusted. */
  const known = () => {
    const roster = serverPlayers(id());
    return live() && roster.known && roster.generation === props.snapshot.status?.generation ? roster : null;
  };
  const online = createMemo(() => {
    const roster = known();
    return roster ? mergePlayers({ whitelist: whitelist.value(), ops: ops.value(), roster }).filter((player) => player.online) : [];
  }, { name: 'server-online:players' });
  const limit = () => {
    const value = properties.value()?.values['max-players'];
    return typeof value === 'number' && value > 0 ? value : null;
  };
  const dateText = (ms: number) => formatDate(ms, { dateStyle: 'medium' });
  const openPlayers = (player?: KnownPlayer) => {
    focusRequest = player ? { id: id(), key: player.key } : null;
    shell?.openTab?.('players');
  };

  return (
    <section data-vesta="overview-panel" data-server-online aria-labelledby="server-overview-online">
      <header data-vesta="overview-panel-header">
        <h2 id="server-overview-online">{t('servers.overview.online-players')}</h2>
        <Show when={shell?.openTab}>
          <Button size="sm" variant="ghost" onClick={() => openPlayers()}>{t('servers.overview.show-all')}</Button>
        </Show>
      </header>
      <Show
        when={known()}
        fallback={
          <p data-vesta="overview-quiet">
            {!reachable() ? t('servers.players.unknown-offline') : !running(props.snapshot) ? t('servers.players.not-running') : t('servers.loading')}
          </p>
        }
      >
        {(roster) => (
          <>
            <p data-vesta="server-online-count">
              <strong>{formatNumber(roster().playerCount)}</strong>
              <Show when={limit()}>{(max) => <span>{t('servers.graphs.of-max', { max: formatNumber(max()) })}</span>}</Show>
            </p>
            <Show
              when={online().length > 0}
              fallback={
                <p data-vesta="overview-quiet">
                  {/* The agent withholds names it can't safely display; the count stays authoritative. */}
                  {roster().playerCount > 0 ? t('servers.players.names-withheld', { count: roster().playerCount }) : t('servers.players.nobody')}
                </p>
              }
            >
              <ul data-vesta="server-player-list" data-compact>
                <For each={online().slice(0, SUMMARY_LIMIT)} keyed={(player) => player.key}>
                  {(player) => (
                    <li data-vesta="server-player">
                      <button type="button" data-vesta="server-player-row" onClick={() => openPlayers(player())}>
                        <PlayerLine player={player()} chips={playerChips(player(), dateText).filter((chip) => chip.message !== 'servers.people.online' && chip.message !== 'servers.people.whitelisted')} />
                      </button>
                    </li>
                  )}
                </For>
              </ul>
              <Show when={online().length > SUMMARY_LIMIT && shell?.openTab}>
                <Button size="sm" variant="ghost" onClick={() => openPlayers()}>{t('servers.overview.more-players', { count: online().length - SUMMARY_LIMIT })}</Button>
              </Show>
            </Show>
          </>
        )}
      </Show>
    </section>
  );
}

/** Head, name and status chips: one player's row, the same in Players and on the Overview. */
function PlayerLine(props: { player: KnownPlayer; chips: ReturnType<typeof playerChips> }) {
  return (
    <>
      <PlayerHead uuid={props.player.uuid} name={props.player.name} size={28} online={props.player.online} />
      <span data-vesta="server-player-name">
        <strong>{props.player.name}</strong>
      </span>
      <span data-vesta="server-player-chips">
        <For each={props.chips}>{(chip) => <Badge size="sm" variant="soft" tone={chip.tone}>{t(chip.message, chip.args)}</Badge>}</For>
      </span>
      <Icon name="icons/controls/chevron-right" size={14} />
    </>
  );
}

const filterLabels: Record<PlayerFilter, MessageId> = {
  all: 'servers.people.filter-all', online: 'servers.people.filter-online', whitelisted: 'servers.people.filter-whitelisted',
  operators: 'servers.people.filter-operators', banned: 'servers.people.filter-banned',
};

/**
 * Players: everyone the server knows (whitelist, operators, bans and who is online) in one
 * searchable list. A row opens to show the UUID and what you can do about that player.
 */
export function PlayerManager(props: { snapshot: ServerSnapshot }) {
  const shell = useServerShell();
  const id = stableConnectionId(() => props.snapshot);
  const [filter, setFilter] = createSignal<PlayerFilter>('all', { name: 'server-players:filter' });
  const [page, setPage] = createSignal(0, { name: 'server-players:page' });
  const [query, setQuery] = createSignal('', { name: 'server-players:query' });
  // Opened from a player on the Overview: that player starts open.
  const focused = focusRequest && focusRequest.id === untrack(id) ? focusRequest.key : null;
  focusRequest = null;
  const [expanded, setExpanded] = createSignal<string | null>(focused, { name: 'server-players:expanded' });
  const [dialog, setDialog] = createSignal<Request | null>(null, { name: 'server-players:dialog' });
  const whitelist = useServerResource(id, whitelistResource);
  const ops = useServerResource(id, operatorsResource);
  const bans = useServerResource(id, bansResource);
  // Whitelist on or off only matters to people who can switch it (Game settings).
  const changesWhitelist = () => gate(props.snapshot.capabilities, 'config.view') === 'allowed' && gate(props.snapshot.capabilities, 'config.edit') === 'allowed';
  const properties = useServerResource(id, propertiesResource, { enabled: changesWhitelist });
  const moderate = () => gate(props.snapshot.capabilities, 'players.moderate') === 'allowed';
  const operator = () => gate(props.snapshot.capabilities, 'players.operator') === 'allowed';
  const live = () => running(props.snapshot);
  /** Whitelist edits also work while stopped or starting: the agent keeps them for the run. */
  const canWhitelist = () => agentReachable(props.snapshot) && !!routeFor('whitelist_add', { state: props.snapshot.status?.state, generation: props.snapshot.status?.generation });
  const canAct = (action: Action) =>
    isWhitelist(action) ? moderate() && canWhitelist() : live() && (action === 'op' || action === 'deop' ? operator() : moderate());

  const players = createMemo(() => mergePlayers({ whitelist: whitelist.value(), ops: ops.value(), bans: bans.value(), roster: serverPlayers(id()) }), { name: 'server-players:merged' });
  const counts = createMemo(() => filterCounts(players()), { name: 'server-players:counts' });
  const shown = createMemo(() => filterPlayers(players(), filter(), query()), { name: 'server-players:shown' });
  const currentPage = () => Math.min(page(), Math.max(0, Math.ceil(shown().length / PLAYER_PAGE_SIZE) - 1));
  const loading = () => whitelist.loading() || ops.loading() || bans.loading();
  const listError = () => whitelist.error() ?? ops.error() ?? bans.error();
  /** Whitelist on/off from server.properties, for people who can change it. */
  const whitelistOn = () => {
    const file = properties.value();
    if (!file) return null;
    return effectiveValue(propertyDef('white-list')!, parseProperties(file.values).typed) === true;
  };
  const dateText = (ms: number) => formatDate(ms, { dateStyle: 'medium' });
  const ask = (request: Request) => setDialog(request);
  /** Taking someone off a list is undone by putting them back, so on native Hosts it just runs. */
  const runsAtOnce = (action: Action) =>
    playersNative(props.snapshot) && (action === 'whitelist_remove' || action === 'deop' || action === 'pardon');
  const act = (action: Action, player: KnownPlayer) => {
    if (runsAtOnce(action)) void removeWithUndo(action, player);
    else ask({ action, player: player.name });
  };
  /** One list change, routed by the server's state now. */
  const send = async (action: Action, name: string, extra: Partial<AttemptFields> = {}) => {
    const connection = props.snapshot.connection.id;
    const status = props.snapshot.status;
    const routed = routeFor(action, { state: status?.state, generation: status?.generation });
    // The game changed state since the menu opened.
    if (!routed) throw new Error('server_state_changed');
    const add = action === 'whitelist_add';
    const intentId = newIntentId();
    if (routed.route === 'offline') {
      const expected = (await serverCommand((client) => client.offlineWhitelist(connection))).sha256;
      await serverCommand((client) => client.offlineWhitelistUpdate(connection, name, add, expected ?? null, intentId));
    } else if (routed.route === 'desired') {
      await serverCommand((client) => client.startupWhitelistUpdate(connection, name, add, routed.generation!, intentId));
    } else {
      const request = moderationRequest({ action, player: name, reason: '', durationSeconds: null, ...extra });
      const result = await serverCommand((client) => client.moderate(connection, request, routed.generation!, intentId));
      if (result.kind === 'operation') putOperations(connection, [{ ...result.operation, intent: result.operation.intent ?? 'players.moderate' }]);
    }
  };
  const removeWithUndo = async (action: Action, player: KnownPlayer) => {
    const connection = props.snapshot.connection.id;
    const name = player.name;
    // What putting them back takes: the same list, and for a ban its reason and what was left of it.
    const ban = player.ban;
    const left = ban ? banExpiry(ban.expires) : null;
    const seconds = left && !left.permanent ? Math.ceil(((left as { atMs: number }).atMs - Date.now()) / 1000) : null;
    const undoAction: Action = action === 'whitelist_remove' ? 'whitelist_add' : action === 'deop' ? 'op' : 'ban';
    const undoExtra: Partial<AttemptFields> = action === 'pardon'
      ? { reason: ban?.reason ?? '', durationSeconds: seconds === null ? null : Math.max(60, seconds) }
      : {};
    const done: Record<string, MessageId> = {
      whitelist_remove: 'servers.moderate.whitelist-removed', deop: 'servers.moderate.operator-removed', pardon: 'servers.moderate.unbanned',
    };
    const undo = async () => {
      try {
        await send(undoAction, name, undoExtra);
        toast.show({ title: t('servers.moderate.undone'), tone: 'neutral' });
      } catch (reason) {
        toast.show({ title: t(errorMessage(reason)), tone: 'danger' });
      } finally {
        invalidateServerResources(connection, PLAYER_LIST_RESOURCES);
      }
    };
    try {
      await send(action, name);
      toast.show({ title: t(done[action]!, { name }), tone: 'neutral', actions: [{ label: t('common.undo'), onClick: () => void undo() }] });
    } catch (reason) {
      toast.show({ title: t(errorMessage(reason)), tone: 'danger' });
    } finally {
      invalidateServerResources(connection, PLAYER_LIST_RESOURCES);
    }
  };

  return (
    <SettingsPage class="server-player-manager">
      <div data-server-player-directory>
        <div data-vesta="server-settings-bar" data-server-player-toolbar>
          <SettingsSearch value={query()} onChange={(value) => { setQuery(value); setPage(0); }} placeholder={t('servers.people.search')} />
          <Select
            size="md"
            aria-label={t('servers.tab.players')}
            value={filter()}
            onChange={(value) => { setFilter(value as PlayerFilter); setPage(0); }}
            options={PLAYER_FILTERS.map((entry) => ({ value: entry, label: entry === 'all' ? t(filterLabels[entry]) : `${t(filterLabels[entry])} ${counts()[entry]}` }))}
          />
          <Show when={changesWhitelist() && whitelistOn() !== null && shell?.openSection}>
            <IconButton size="md" variant="ghost" tone={whitelistOn() ? 'accent' : 'neutral'}
              label={`${t(whitelistOn() ? 'servers.people.whitelist-on' : 'servers.people.whitelist-off')} ${t('servers.people.whitelist-change')}`}
              icon={<Icon name={whitelistOn() ? 'icons/security/shield-check' : 'icons/security/shield-off'} />}
              onClick={() => shell?.openSection?.('gameplay')} />
          </Show>
          <div data-server-player-add>
            <Show when={moderate() || operator()}>
              <Button size="md" tone="accent" icon={<Icon name="icons/actions/add" />} disabled={addChoices().length === 0} onClick={() => ask({ action: addChoices()[0]!, player: '', choices: addChoices() })}>
                {t('servers.people.add')}
              </Button>
            </Show>
          </div>
        </div>
        <section data-server-player-results>
          <ServerErrorNote error={listError()} onRetry={() => { void whitelist.refresh(); void ops.refresh(); void bans.refresh(); }} />

          <Show when={!loading() || players().length > 0} fallback={<EmptyLine role="status">{t('servers.loading')}</EmptyLine>}>
            <Show
              when={players().length > 0}
              fallback={
                <EmptyState variant="inline" icon="icons/content/people" title={t('servers.people.empty-title')} description={t('servers.people.empty-description')} />
              }
            >
              <Show when={shown().length > 0} fallback={<EmptyLine role="status">{query().trim() ? t('servers.people.no-match') : t('servers.people.filter-empty')}</EmptyLine>}>
                <ul data-vesta="server-player-list">
                  <For each={playerPage(shown(), page())}>
                    {(player) => (
                      <PlayerRow
                        player={player}
                        open={expanded() === player.key}
                        onToggle={() => setExpanded((current) => (current === player.key ? null : player.key))}
                        chips={playerChips(player, dateText)}
                        canAct={canAct}
                        onAction={(action) => act(action, player)}
                        date={dateText}
                      />
                    )}
                  </For>
                </ul>
                <Show when={shown().length > PLAYER_PAGE_SIZE}>
                  <div data-vesta="server-settings-bar">
                    <Button disabled={currentPage() === 0} onClick={() => setPage(Math.max(0, currentPage() - 1))}>{t('servers.people.previous-page')}</Button>
                    <span role="status">{currentPage() + 1} / {Math.ceil(shown().length / PLAYER_PAGE_SIZE)}</span>
                    <Button disabled={(currentPage() + 1) * PLAYER_PAGE_SIZE >= shown().length} onClick={() => setPage(currentPage() + 1)}>{t('servers.people.next-page')}</Button>
                  </div>
                </Show>
              </Show>
            </Show>
          </Show>
        </section>
      </div>
      <Show when={dialog()} keyed>
        {(request) => <ModerationDialog snapshot={props.snapshot} request={request} knownPlayers={players} onClose={() => setDialog(null)} onDone={() => invalidateServerResources(id(), PLAYER_LIST_RESOURCES)} />}
      </Show>
    </SettingsPage>
  );

  function addChoices(): Action[] {
    return (['whitelist_add', 'op', 'ban'] as const).filter((action) => canAct(action));
  }
}

function PlayerRow(props: {
  player: KnownPlayer;
  open: boolean;
  onToggle: () => void;
  chips: ReturnType<typeof playerChips>;
  canAct: (action: Action) => boolean;
  onAction: (action: Action) => void;
  date: (ms: number) => string;
}) {
  const ban = () => props.player.ban;
  const whitelistAction = () => props.player.whitelisted ? 'whitelist_remove' : 'whitelist_add';
  const operatorAction = () => props.player.operator ? 'deop' : 'op';
  const banAction = () => ban() ? 'pardon' : 'ban';
  const hasActions = () => ([whitelistAction(), operatorAction(), banAction()] as const).some(props.canAct) ||
    (props.player.online && props.canAct('kick'));
  const expiry = () => (ban() ? banExpiry(ban()!.expires) : null);
  const created = () => { const value = ban() ? banExpiry(ban()!.created) : null; return value && !value.permanent ? props.date(value.atMs) : null; };
  return (
    <li data-vesta="server-player" data-open={props.open ? '' : undefined}>
      <button type="button" data-vesta="server-player-row" aria-expanded={props.open ? 'true' : 'false'} onClick={() => props.onToggle()}>
        <PlayerLine player={props.player} chips={props.chips} />
      </button>
      <Show when={props.open}>
        <div data-vesta="server-player-detail">
          <div data-vesta="server-player-detail-bar">
            <div data-vesta="server-player-uuid">
              <span>{t('servers.people.uuid')}</span>
              <Show when={props.player.uuid} fallback={<span>{t('servers.people.no-uuid')}</span>}>
                {(uuid) => <CopyValue value={uuid()} label={t('servers.people.copy-uuid')}><Sensitive label={t('servers.people.uuid')}>{uuid()}</Sensitive></CopyValue>}
              </Show>
            </div>
            <Show when={hasActions()}>
              <Menu placement="bottom-end" trigger={(triggerProps) =>
                <IconButton {...triggerProps} size="sm" variant="ghost" tooltip={false}
                  label={t('common.actions-for', { name: props.player.name })} icon={<Icon name="icons/content/ellipsis-v" />} />
              }>
                <MenuItem disabled={!props.canAct(whitelistAction())} onSelect={() => props.onAction(whitelistAction())}>{t(actionTitles[whitelistAction()])}</MenuItem>
                <MenuItem disabled={!props.canAct(operatorAction())} onSelect={() => props.onAction(operatorAction())}>{t(actionTitles[operatorAction()])}</MenuItem>
                <MenuSeparator />
                <Show when={props.player.online}>
                  <MenuItem tone="danger" disabled={!props.canAct('kick')} onSelect={() => props.onAction('kick')}>{t(actionTitles.kick)}</MenuItem>
                </Show>
                <MenuItem tone={ban() ? 'neutral' : 'danger'} disabled={!props.canAct(banAction())} onSelect={() => props.onAction(banAction())}>
                  {t(actionTitles[banAction()])}
                </MenuItem>
              </Menu>
            </Show>
          </div>
          <div data-vesta="server-player-facts">
            <div data-vesta="server-player-fact">
              <span>{t('servers.people.whitelist-section')}</span>
              <p>{props.player.whitelisted ? t('servers.people.on-whitelist') : t('servers.people.not-on-whitelist')}</p>
            </div>
            <div data-vesta="server-player-fact">
              <span>{t('servers.people.operator-section')}</span>
              <Show when={props.player.operator} fallback={<p>{t('servers.people.not-operator')}</p>}>
                {(op) => (
                  <p>
                    {t('servers.people.operator-level', { count: op().level })}
                    <small>{t('servers.people.operator-level-help')}{op().bypassesPlayerLimit ? ` ${t('servers.people.bypass')}` : ''}</small>
                  </p>
                )}
              </Show>
            </div>
            <div data-vesta="server-player-fact" data-tone={ban() ? 'danger' : undefined}>
              <span>{t('servers.people.ban-section')}</span>
              <Show when={ban()} fallback={<p>{t('servers.people.not-banned')}</p>}>
                {(entry) => (
                  <p>
                    {entry().reason || t('servers.people.no-reason')}
                    <small>
                      <Metadata parts={[
                        entry().source ? t('servers.people.ban-by', { name: entry().source }) : null,
                        created() ? t('servers.people.ban-since', { time: created()! }) : null,
                        expiry() && !expiry()!.permanent ? t('servers.people.ban-ends', { time: props.date((expiry() as { atMs: number }).atMs) }) : t('servers.people.ban-permanent'),
                      ]} />
                    </small>
                  </p>
                )}
              </Show>
            </div>
          </div>
        </div>
      </Show>
    </li>
  );
}

const actionTitles: Record<Action, MessageId> = {
  kick: 'servers.moderate.kick', ban: 'servers.people.ban', pardon: 'servers.people.unban',
  whitelist_add: 'servers.players.add-whitelist', whitelist_remove: 'servers.moderate.whitelist-remove',
  op: 'servers.players.make-operator', deop: 'servers.moderate.deop', kill: 'servers.moderate.kill', lightning: 'servers.moderate.lightning',
};
const choiceLabels: Partial<Record<Action, MessageId>> = {
  whitelist_add: 'servers.people.add-whitelist-choice', op: 'servers.people.add-operator-choice', ban: 'servers.people.add-ban-choice',
};

/** Every moderation change, with the server's confirmation step for operators. */
function ModerationDialog(props: {
  snapshot: ServerSnapshot;
  knownPlayers?: () => readonly KnownPlayer[];
  /** Each request mounts a fresh dialog, so its fields start from the request. */
  request: Request;
  onClose: () => void;
  /** After an accepted change: reread the lists it touches. */
  onDone: () => void;
}) {
  const now = useServersClock();
  const [action, setAction] = createSignal<Action>(untrack(() => props.request.action), { name: 'server-moderate:action' });
  const [player, setPlayer] = createSignal(untrack(() => props.request.player), { name: 'server-moderate:player' });
  const [reason, setReason] = createSignal('', { name: 'server-moderate:reason' });
  const [duration, setDuration] = createSignal('permanent', { name: 'server-moderate:duration' });
  const [busy, setBusy] = createSignal(false, { name: 'server-moderate:busy' });
  const [error, setError] = createSignal<ServerCommandError | null>(null, { name: 'server-moderate:error' });
  /** The request as first sent; frozen while it may have arrived or awaits confirmation. */
  const [attempt, setAttempt] = createSignal<Attempt | null>(null, { name: 'server-moderate:attempt' });
  const confirm = () => attempt()?.confirm;
  const remaining = () => Math.max(0, Math.ceil(((confirm()?.expiresAtMs ?? 0) - now()) / 1000));
  /** The confirmation step still stands: within its countdown, or its answer was lost. */
  const confirming = () => !!confirm() && (remaining() > 0 || !!confirm()!.uncertain);
  const locked = () => busy() || !!standing(attempt(), now());
  const uncertain = () => !!attempt()?.uncertain || !!confirm()?.uncertain;
  const takesReason = () => action() === 'kick' || action() === 'ban';
  const adding = () => !props.request.player && (props.request.choices?.length ?? 0) > 1;
  const whitelistInput = () => action() === 'whitelist_add' && !props.request.player;
  const playerName = () => {
    const value = player().trim();
    return whitelistInput()
      ? resolveWhitelistPlayer(value, props.knownPlayers?.() ?? [])
      : isPlayerName(value) ? value : undefined;
  };

  /** A fresh attempt from the fields, routed by the server's state right now. */
  const fresh = async (id: string): Promise<Attempt | null> => {
    const status = props.snapshot.status;
    const routed = routeFor(action(), { state: status?.state, generation: status?.generation });
    const name = playerName();
    if (!routed || !name) return null;
    const base: Attempt = {
      action: action(), player: name, reason: reason(), durationSeconds: duration() === 'permanent' ? null : Number(duration()),
      ...routed, intentId: newIntentId(), uncertain: false,
    };
    // Reading the file revision sends nothing; a failure here leaves no attempt behind.
    if (routed.route === 'offline') base.expected = (await serverCommand((client) => client.offlineWhitelist(id))).sha256;
    return base;
  };

  const submit = async () => {
    if (busy()) return;
    const id = props.snapshot.connection.id;
    setBusy(true); setError(null);
    let current: Attempt | null = standing(attempt(), now());
    try {
      current ??= await fresh(id);
      if (!current) return;
      setAttempt(current);
      const add = current.action === 'whitelist_add';
      if (current.confirm) {
        const ticket = current.confirm.intentId;
        const operation = await serverCommand((client) => client.moderateConfirm(id, ticket));
        putOperations(id, [{ ...operation, intent: operation.intent ?? 'players.moderate' }]);
      } else if (current.route === 'offline') {
        const { player: name, expected, intentId } = current;
        await serverCommand((client) => client.offlineWhitelistUpdate(id, name, add, expected ?? null, intentId));
      } else if (current.route === 'desired') {
        const { player: name, generation, intentId } = current;
        await serverCommand((client) => client.startupWhitelistUpdate(id, name, add, generation!, intentId));
      } else {
        const request = moderationRequest(current);
        const { generation, intentId } = current;
        const result = await serverCommand((client) => client.moderate(id, request, generation!, intentId));
        if (result.kind === 'awaitingConfirmation') {
          setAttempt({ ...current, uncertain: false, confirm: { intentId, expiresAtMs: result.expiresAtMs, player: request.player, uncertain: false } });
          return;
        }
        putOperations(id, [{ ...result.operation, intent: result.operation.intent ?? 'players.moderate' }]);
      }
      setAttempt(null);
      toast.show({ title: t('servers.moderate.accepted'), tone: 'neutral' });
      props.onDone();
      props.onClose();
    } catch (reason) {
      const failure = reason as ServerCommandError;
      setAttempt(current ? afterFailure(current, failure.code, now()) : null);
      setError(failure);
    } finally { setBusy(false); }
  };

  return (
    <Dialog closeLabel={t('nav.close')}
      open
      onOpenChange={(open) => { if (!open) props.onClose(); }}
      title={adding() ? t('servers.people.add-title') : t(actionTitles[action()])}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={props.onClose}>{t('common.cancel')}</Button>
          <Button tone={action() === 'ban' || action() === 'op' ? 'danger' : 'accent'} disabled={busy() || (!confirming() && !playerName())} onClick={() => void submit()}>
            {confirming() ? t('servers.moderate.confirm', { count: remaining() }) : t(actionTitles[action()])}
          </Button>
        </>
      }
    >
      <Show when={adding()}>
        <SegmentedControl size="md" fill aria-label={t('servers.people.add-as')} value={action()} disabled={locked()}
          onChange={(value) => setAction(value as Action)}
          options={(props.request.choices ?? []).map((choice) => ({ value: choice, label: t(choiceLabels[choice] ?? actionTitles[choice]) }))} />
      </Show>
      <TextField
        label={t('servers.players.name')}
        placeholder={whitelistInput() ? t('servers.players.whitelist-input') : undefined}
        description={whitelistInput() ? t('servers.players.whitelist-input-help') : undefined}
        value={player()}
        onChange={setPlayer}
        readOnly={!!props.request.player || locked()}
        autofocus={!props.request.player}
        error={player().trim() && !playerName() && !locked()
          ? t(whitelistInput() ? (isPlayerUuid(player()) ? 'servers.players.whitelist-uuid-unknown' : 'servers.players.whitelist-input-help') : 'servers.players.name-format')
          : undefined}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.isComposing && (playerName() || confirming())) {
            event.preventDefault();
            void submit();
          }
        }}
        spellcheck="false"
      />
      <Show when={takesReason()}>
        <TextField label={t('servers.moderate.reason')} value={reason()} onChange={setReason} readOnly={locked()} maxlength={256} />
      </Show>
      <Show when={action() === 'ban'}>
        <Select label={t('servers.moderate.duration')} value={duration()} onChange={setDuration} disabled={locked()}
          options={BAN_DURATIONS.map((seconds) => ({
            value: seconds === null ? 'permanent' : String(seconds),
            label: seconds === null ? t('servers.people.ban-permanent') : t(banDuration(seconds).message, { count: banDuration(seconds).count }),
          }))} />
      </Show>
      <Show when={action() === 'op'}>
        <p data-vesta="server-callout" data-tone="warning">{t(playersNative(props.snapshot) ? 'servers.moderate.op-warning-direct' : 'servers.moderate.op-warning')}</p>
      </Show>
      <Show when={confirming() ? confirm() : undefined}>
        {(pending) => <p data-vesta="server-callout" data-tone="warning">{t('servers.moderate.confirm-target', { name: pending().player })}</p>}
      </Show>
      <Show when={uncertain()}>
        <p data-vesta="server-muted" role="status">{t('servers.operation.uncertain-retry')}</p>
      </Show>
      <ServerErrorNote error={error()} />
    </Dialog>
  );
}

/** Kept for prefetch and checks that name the Players section's lists. */
export const PLAYER_SECTION_LISTS = [whitelistResource, operatorsResource, bansResource] as const;
export { IconButton as _PlayersIconButton };
