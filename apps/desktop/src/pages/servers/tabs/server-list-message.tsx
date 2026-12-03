// The message in Minecraft's server list, edited in one place (Settings, General). While the
// game runs the list shows server.properties' MOTD; in every other state (asleep, starting,
// off...) Vesta Server has its own per state message. The switch at the head of the editor picks
// which. Only Sleeping and Waking reach Minecraft's server list (Vesta Server answers it then);
// the other states show only inside Vesta. Maintenance can't be entered, so it isn't offered.
// The running MOTD is plain text in server.properties: no values, nothing fills it in.
import { EditConflictNotice, useEditRevision } from '../edit-conflict';
import { Button, Menu, MenuCheckboxItem, MenuGroup, MenuSeparator, NumberField, Skeleton, TextField } from '@vesta/ui';
import { Icon } from '../../../components/icon';
import { For, Show, createMemo, createSignal } from 'solid-js';
import { SettingRow } from '../../../components/setting-row';
import { t } from '../../../localization';
import type { MessageId } from '../../../localization/messages';
import { refreshUnedited } from '../../../features/servers/edit-revision';
import { gate } from '../../../features/servers/capabilities';
import { stableConnectionId } from '../../../features/servers/connection-id';
import { newIntentId } from '../../../features/servers/model';
import { MOTD_PLACEHOLDERS, motdProblems, type MotdProblem } from '../../../features/servers/motd-model';
import { MOTD_KEY, propertyDef } from '../../../features/servers/properties-model';
import { seedServerResource, useServerResource } from '../../../features/servers/resources';
import { motdPolicyResource } from '../../../features/servers/server-resources';
import { serverCommand } from '../../../features/servers/store';
import type { ServerCommandError, ServerSnapshot } from '../../../features/servers/native';
import {
  PRESENCE_STATES, type MotdDocument, type MotdPreview as AgentPreview, type PresenceState, type StatePresentation,
} from '../../../features/servers/native-presence';
import { MotdEditor } from '../motd-editor';
import { ServerErrorNote } from '../parts';
import { SettingsPanel } from '../settings-parts';
import { showPropertyKeys, usePropertiesDraft } from './properties-tab';

export const stateLabels: Record<PresenceState, MessageId> = {
  online: 'servers.presence.state-online', offline: 'servers.presence.state-offline', sleeping: 'servers.presence.state-sleeping',
  waking: 'servers.presence.state-waking', starting: 'servers.presence.state-starting', stopping: 'servers.presence.state-stopping',
  maintenance: 'servers.presence.state-maintenance', crash_loop: 'servers.presence.state-crash-loop', recovery_required: 'servers.presence.state-recovery',
};

const problemMessages: Record<MotdProblem, MessageId> = {
  'too-many-lines': 'servers.presence.problem-lines',
  'too-long': 'servers.presence.problem-length',
  'unknown-placeholder': 'servers.presence.problem-placeholder',
  'unclosed-placeholder': 'servers.presence.problem-unclosed',
};

/** `running` is the game's own MOTD; the rest are Vesta Server's per state messages. */
type ListState = 'running' | PresenceState;
/** What Minecraft's own server list can show: the game's MOTD, or Vesta Server answering for it. */
const MINECRAFT_LIST_STATES = ['running', 'sleeping', 'waking'] as const satisfies readonly ListState[];
/** Shown only inside Vesta. Maintenance is left out: nothing can enter it yet. */
const VESTA_ONLY_STATES = PRESENCE_STATES.filter((entry) => entry !== 'sleeping' && entry !== 'waking' && entry !== 'maintenance');

const sameJson = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

export type ServerListMessage = ReturnType<typeof useServerListMessage>;

/** Both drafts behind the one editor, so General's save bar can count and save them. */
export function useServerListMessage(snapshot: () => ServerSnapshot) {
  const id = stableConnectionId(snapshot);
  const motdDef = propertyDef(MOTD_KEY)!;
  const canEdit = () => gate(snapshot().capabilities, 'config.edit') === 'allowed';
  const live = usePropertiesDraft(snapshot);
  const motd = useServerResource(id, motdPolicyResource);
  const motdRevision = useEditRevision(() => motd.value()?.revision);
  const [motdDraft, setMotdDraft] = createSignal<MotdDocument | null>(null, { name: 'server-motd:draft' });
  const [state, setState] = createSignal<ListState>('running', { name: 'server-motd:state' });
  const [checked, setChecked] = createSignal<AgentPreview | null>(null, { name: 'server-motd:checked' });
  const [motdError, setMotdError] = createSignal<ServerCommandError | null>(null, { name: 'server-motd:error' });
  const [busy, setBusy] = createSignal(false, { name: 'server-motd:busy' });

  let motdBase: MotdDocument | undefined;
  const document = () => motdDraft() && motdBase && motd.value() ? refreshUnedited(motdBase, motdDraft()!, motd.value()!.document) : motd.value()?.document;
  const motdDirty = () => !!motdDraft() && !!motd.value() && !sameJson(document(), motd.value()!.document);
  const presenceState = () => { const current = state(); return current === 'running' ? null : current; };
  const presentation = () => { const current = presenceState(); return current ? document()?.states[current] : undefined; };
  const problems = createMemo(() => motdProblems(presentation()?.template ?? ''), { name: 'server-motd:problems' });
  /** Real values are worth asking for only when the message has some. */
  const usesValues = () => /{[a-z_]+}/.test(presentation()?.template ?? '');
  const dirtyCount = () => Number(motdDirty()) + live.changeCount();
  const blocked = () => motdRevision.conflict() || live.editRevision.conflict() || live.invalid() || (motdDirty() && problems().length > 0);

  const patchDocument = (next: Partial<MotdDocument>) => {
    const current = document();
    if (!current) return;
    if (!motdDraft()) motdBase = motd.value()?.document;
    motdRevision.begin(); setChecked(null);
    setMotdDraft({ ...(motdDraft() ?? current), ...next });
  };
  const patchState = (next: Partial<StatePresentation>) => {
    const source = motdDraft() ?? document();
    const current = presenceState();
    if (source && current) patchDocument({ states: { ...source.states, [current]: { ...source.states[current], ...next } } });
  };

  /** Saves what changed; resolves with how many of the two saved. */
  const save = async (): Promise<number> => {
    if (blocked()) return 0;
    setBusy(true);
    let saved = 0;
    if (live.changeCount() && await live.save()) saved++;
    const next = document();
    const current = motd.value();
    if (motdDirty() && next && current) {
      setMotdError(null);
      try {
        seedServerResource(id(), motdPolicyResource, await serverCommand((client) => client.updateMotdPolicy(id(), next, current.revision, newIntentId())));
        motdRevision.reset(); setMotdDraft(null); setChecked(null);
        saved++;
      } catch (reason) {
        setMotdError(reason as ServerCommandError);
        if ((reason as ServerCommandError).code === 'stale_target' || (reason as ServerCommandError).code === 'conflict') void motd.refresh();
      }
    }
    setBusy(false);
    return saved;
  };
  const discard = () => { live.discard(); motdRevision.reset(); setMotdDraft(null); setChecked(null); };
  const check = async () => {
    const current = document();
    const which = presenceState();
    // The preview call renders presence states only. The running template is filled at start.
    if (!current || !which) return;
    setMotdError(null);
    try { setChecked(await serverCommand((client) => client.motdPreview(id(), which, current))); }
    catch (reason) { setMotdError(reason as ServerCommandError); }
  };

  const samples = () => ({
    server_name: snapshot().connection.name, state: presenceState() ? t(stateLabels[presenceState()!]) : '', online_players: '0',
    max_players: String(presentation()?.maximumPlayers ?? 20), minecraft_version: snapshot().info?.minecraftVersion ?? '1.21',
    loader_version: '0.16.10', pack_name: t('servers.presence.sample-pack'),
    pack_version: snapshot().info?.packVersion || '1.0', maintenance_reason: t('servers.presence.sample-reason'),
  });
  const maxPlayers = propertyDef('max-players')!;
  const onlinePlayers = () => (snapshot().status?.playerCountKnown ? snapshot().status!.playerCount ?? 0 : 0);
  const stateLabel = (entry: ListState) => (entry === 'running' ? t('servers.presence.state-running') : t(stateLabels[entry]));

  const realValues = () => (
    <Show when={usesValues() && presenceState()}>
      <Show when={!checked()} fallback={<span data-vesta="server-motd-real">{t('servers.presence.checked')}</span>}>
        <Button size="sm" variant="ghost" disabled={problems().length > 0} onClick={() => void check()}>{t('servers.presence.check')}</Button>
      </Show>
    </Show>
  );
  const valuesNote = () => (!checked() && presenceState() && usesValues() ? t('servers.presence.live-motd-note') : undefined);

  const pick = (next: ListState) => { setState(next); setChecked(null); };
  const stateItem = (entry: ListState) => (
    <MenuCheckboxItem checked={state() === entry} closeOnSelect onChange={() => pick(entry)}>
      {t('servers.presence.when-state', { name: stateLabel(entry) })}
    </MenuCheckboxItem>
  );
  /**
   * Which message is open, as the first thing in the editor's own strip: it changes everything
   * under it. Grouped by where players see it: Minecraft's server list, or only Vesta.
   */
  const stateSwitch = () => (
    <Menu trigger={(menu) => (
      <Button {...menu} size="sm" variant="ghost" data-motd-state iconEnd={<Icon name="icons/controls/chevron-down" size={14} />}>
        {t('servers.presence.when-state', { name: stateLabel(state()) })}
      </Button>
    )}>
      <MenuGroup label={t('servers.presence.group-minecraft')}><For each={MINECRAFT_LIST_STATES}>{stateItem}</For></MenuGroup>
      <MenuSeparator />
      <MenuGroup label={t('servers.presence.group-vesta')}><For each={VESTA_ONLY_STATES}>{stateItem}</For></MenuGroup>
    </Menu>
  );
  /** When one message can't load, the switch still shows, so the others stay reachable. */
  const switchOnly = () => (
    <div data-vesta="server-motd"><div data-vesta="server-motd-frame"><div data-vesta="server-motd-head">{stateSwitch()}</div></div></div>
  );
  const stateHelp = () => t(state() === 'running' ? 'servers.presence.running-help'
    : (MINECRAFT_LIST_STATES as readonly ListState[]).includes(state()) ? 'servers.presence.state-help' : 'servers.presence.vesta-only-help');

  const Panel = () => (
    <SettingsPanel title={t('servers.presence.status')} name="status" description={t('servers.presence.status-help')}>
      <Show when={state() === 'running'} fallback={
        <>
          <EditConflictNotice id={id()} resource="motd-policy" show={motdRevision.conflict()} current={motd.value()} onReview={motdRevision.review} />
          <ServerErrorNote error={motdError() ?? motd.error()} onRetry={() => void motd.refresh()} />
          <Show when={presentation()} fallback={<Show when={!motd.error()} fallback={switchOnly()}><Skeleton height={220} radius={0} /></Show>}>
            {(current) => (
              <>
                <MotdEditor
                  id={id()}
                  name={snapshot().connection.name}
                  label={t('servers.presence.template')}
                  value={current().template}
                  onChange={(template) => patchState({ template })}
                  formatting
                  placeholders={MOTD_PLACEHOLDERS}
                  readOnly={!canEdit()}
                  error={problems().length ? problems().map((problem) => t(problemMessages[problem])).join(' ') : undefined}
                  note={valuesNote()}
                  help={stateHelp()}
                  leading={stateSwitch()}
                  aside={realValues()}
                  players={`0/${current().maximumPlayers ?? 20}`}
                  version={current().versionName}
                  iconPng={current().iconPng ?? document()?.normalIconPng}
                  segments={checked()?.segments}
                  samples={samples()}
                />
                <div data-vesta="settings-panel-body">
                  <SettingRow label={t('servers.presence.version-label')} description={t('servers.presence.version-help')}>
                    <TextField size="sm" aria-label={t('servers.presence.version-label')} placeholder={t('servers.presence.version-placeholder')} readOnly={!canEdit()}
                      value={current().versionName ?? ''} onChange={(value: string) => patchState({ versionName: value || null })} />
                  </SettingRow>
                  <SettingRow label={t('servers.presence.max-players')} description={t('servers.presence.max-players-help')}>
                    <NumberField size="sm" aria-label={t('servers.presence.max-players')} readOnly={!canEdit()} value={current().maximumPlayers ?? 20} min={0} max={100_000}
                      onChange={(value: number) => patchState({ maximumPlayers: Math.round(value) })} />
                  </SettingRow>
                  <Show when={state() === 'sleeping' || state() === 'waking'}>
                    <SettingRow label={t('servers.presence.login-message')} description={t('servers.presence.login-message-help')}>
                      <TextField size="sm" aria-label={t('servers.presence.login-message')} readOnly={!canEdit()} value={document()!.loginMessage}
                        onChange={(value: string) => patchDocument({ loginMessage: value })} />
                    </SettingRow>
                  </Show>
                </div>
              </>
            )}
          </Show>
        </>
      }>
        <live.Notices />
        <Show when={live.base()} fallback={<Show when={!live.file.error()} fallback={switchOnly()}><Skeleton height={160} radius={0} /></Show>}>
          <MotdEditor
            id={id()}
            name={snapshot().connection.name}
            label={t(motdDef.label)}
            value={String(live.value(motdDef))}
            onChange={(next) => live.set(MOTD_KEY, next)}
            formatting
            readOnly={!canEdit()}
            error={live.problemText(motdDef)}
            help={stateHelp()}
            leading={stateSwitch()}
            aside={showPropertyKeys() ? <code data-vesta="server-setting-key">{MOTD_KEY}</code> : undefined}
            players={`${onlinePlayers()}/${live.value(maxPlayers)}`}
          />
        </Show>
        <live.Confirm />
      </Show>
    </SettingsPanel>
  );

  return { Panel, dirtyCount, blocked, busy: () => busy() || live.saving(), save, discard };
}
