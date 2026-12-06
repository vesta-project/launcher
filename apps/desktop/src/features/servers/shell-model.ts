// Pure decisions for the server workspace shell: which tabs and settings sections exist,
// how old URLs map onto them, when a pane needs a live agent, which errors the header
// already explains, and the one notice the header strip shows.
import type { MessageId } from '../../localization/messages';
import { backupsTabVisible } from './backup-setup-model';
import { anyVisible, gate, roleKey } from './capabilities';
import { age, connectionFact, lastSeenAt, lifecycleControls, readinessReasonMessage, supervisorWarnings } from './model';
import type { ServerErrorCode, ServerSnapshot } from './native';

export type MainTabId = 'overview' | 'console' | 'players' | 'resources' | 'software' | 'pack' | 'backups' | 'files';
export type SettingsSectionId =
  | 'general' | 'gameplay' | 'world' | 'java' | 'startup' | 'schedules' | 'backups' | 'advanced' | 'access' | 'connection';
export type SettingsGroupId = 'game' | 'upkeep' | 'people';

export interface ShellTab<Id extends string = string> {
  id: Id;
  label: MessageId;
  icon: string;
  /** Shown once at least one listed capability is granted. Empty means always. */
  needs: readonly string[];
  /** Reads from the agent, so it shows the offline placeholder while the agent can't be reached. */
  live: boolean;
  /** Owner-reserved on the agent: hidden once the caller's role is known to be another. */
  owner?: boolean;
}

export interface ShellSection extends ShellTab<SettingsSectionId> {
  group: SettingsGroupId;
  /** Belongs to the Vesta Server machine, not one server: hidden on servers that live on one. */
  machine?: boolean;
}

/**
 * Main sections are what you open while the server is in use. What you set once and
 * rarely touch lives in Settings, behind the gear.
 */
export const mainTabs: readonly ShellTab<MainTabId>[] = [
  { id: 'overview', label: 'servers.tab.overview', icon: 'icons/navigation/home', needs: [], live: false },
  { id: 'console', label: 'servers.tab.console', icon: 'icons/content/terminal', needs: ['console.read'], live: true },
  { id: 'players', label: 'servers.tab.players', icon: 'icons/content/people', needs: ['players.view'], live: true },
  { id: 'resources', label: 'server-content.tab', icon: 'icons/content/layers', needs: ['files.list'], live: true },
  // Players get the modpack here. Pack editors find it as Resources → Players instead.
  { id: 'pack', label: 'server-pack.title', icon: 'icons/content/modpack', needs: ['pack.edit', 'pack.download', 'pack.access'], live: true },
  // The server's version, loader and modpack: an instance's Software tab, for a server.
  { id: 'software', label: 'server-hosting.software', icon: 'icons/content/cube', needs: ['content.install'], live: true, owner: true },
  { id: 'backups', label: 'servers.tab.backups', icon: 'icons/content/storage', needs: ['backups.view', 'backups.configure'], live: true },
  { id: 'files', label: 'server-files.tab', icon: 'icons/content/folder', needs: ['files.list'], live: true },
];

const ACCESS_NEEDS = ['principals.view', 'invitations.create', 'devices.revoke', 'access-sources.manage'];

/** In nav order: the game itself, keeping it running, then who and what may connect. */
export const settingsSections: readonly ShellSection[] = [
  { id: 'general', group: 'game', label: 'servers.settings.general', icon: 'icons/rail/settings', needs: ['config.view'], live: true },
  { id: 'gameplay', group: 'game', label: 'servers.settings.gameplay', icon: 'icons/content/sliders', needs: ['config.view'], live: true },
  { id: 'world', group: 'game', label: 'server-hosting.world', icon: 'icons/content/globe', needs: ['config.view'], live: true },
  { id: 'java', group: 'game', label: 'server-hosting.java', icon: 'icons/content/code', needs: ['content.install'], live: true, owner: true },
  { id: 'advanced', group: 'game', label: 'servers.settings.advanced', icon: 'icons/content/config', needs: ['config.view'], live: true },
  { id: 'startup', group: 'upkeep', label: 'servers.settings.startup', icon: 'icons/status/moon', needs: ['config.view'], live: true },
  { id: 'schedules', group: 'upkeep', label: 'servers.settings.schedules', icon: 'icons/content/timer', needs: ['automation.view'], live: true },
  { id: 'backups', group: 'upkeep', label: 'servers.tab.backups', icon: 'icons/content/storage', needs: ['backups.configure'], live: true },
  { id: 'access', group: 'people', label: 'servers.tab.access', icon: 'icons/security/shield', needs: ACCESS_NEEDS, live: true },
  { id: 'connection', group: 'people', label: 'servers.tab.connection', icon: 'icons/security/network', needs: [], live: false },
];

export const settingsGroups: readonly { id: SettingsGroupId; label: MessageId }[] = [
  { id: 'game', label: 'servers.settings.group-game' },
  { id: 'upkeep', label: 'servers.settings.group-upkeep' },
  { id: 'people', label: 'servers.settings.group-people' },
];

/**
 * The settings nav, grouped. A group the role leaves with one section joins the group
 * before it, so no heading sits over a single lonely item.
 */
export function settingsNavGroups(sections: readonly ShellSection[]): { id: SettingsGroupId; label: MessageId; items: ShellSection[] }[] {
  const groups = settingsGroups
    .map((group) => ({ ...group, items: sections.filter((section) => section.group === group.id) }))
    .filter((group) => group.items.length > 0);
  return groups.reduce<typeof groups>((merged, group) => {
    const previous = merged.at(-1);
    if (previous && group.items.length === 1) previous.items.push(...group.items);
    else merged.push(group);
    return merged;
  }, []);
}

/**
 * Old top-level locations and where each now lives, as the path after `/servers/<id>/`
 * (empty is the Overview): tab ids from before settings mode, and main sections that
 * moved into Settings or the Overview.
 */
export const legacyTabs: Readonly<Record<string, string>> = {
  presence: 'settings/startup',
  access: 'settings/access',
  connection: 'settings/connection',
  settings: 'settings/gameplay',
  automation: 'settings/schedules',
  activity: '',
};

/** Settings sections that moved or split, and where each now lives. */
export const legacySections: Readonly<Record<string, string>> = {
  game: 'settings/gameplay',
  presence: 'settings/startup',
  // Power held On and off (now in the header menu), startup, sleep and storage (now on the Overview).
  power: 'settings/startup',
  players: 'players',
  sftp: 'files',
  // Software was a settings section; it is a main tab now, with Java left in Settings.
  software: 'software',
};

export type ServerLocation =
  | { mode: 'main'; tab: MainTabId }
  | { mode: 'settings'; section: SettingsSectionId };

const isMainTab = (value: string | undefined): value is MainTabId => mainTabs.some((tab) => tab.id === value);
const isSection = (value: string | undefined): value is SettingsSectionId => settingsSections.some((section) => section.id === value);

/** A canonical path after `/servers/<id>/` as a location, with that path as the redirect. */
function redirectTo(path: string): ServerLocation & { redirect: string } {
  const [detail, item] = path.split('/');
  if (detail === 'settings' && isSection(item)) return { mode: 'settings', section: item, redirect: path };
  return { mode: 'main', tab: isMainTab(detail) ? detail : 'overview', redirect: path };
}

/**
 * Where `/servers/<id>/<detail>/<item>` points. `redirect` is set when the URL is an old
 * or partial form that should be replaced with the canonical one (empty is the Overview).
 */
export function resolveServerLocation(detail: string | undefined, item: string | undefined): ServerLocation & { redirect?: string } {
  if (detail === 'settings') {
    if (isSection(item)) return { mode: 'settings', section: item };
    if (item && legacySections[item] !== undefined) return redirectTo(legacySections[item]!);
    // `/settings` alone used to be the server.properties tab.
    return redirectTo(item ? 'settings/general' : 'settings/gameplay');
  }
  // A schedule being edited keeps its own URL (`automation/<workflow>`) inside Settings.
  if (detail === 'automation' && item) return { mode: 'settings', section: 'schedules' };
  if (detail && legacyTabs[detail] !== undefined) return redirectTo(legacyTabs[detail]!);
  // The server's own modpack lives with its software, like an instance's linked pack replaces
  // its versions; the old Server modpack location redirects there.
  if (detail === 'pack' && item === 'server') return redirectTo('software');
  if (isMainTab(detail)) return { mode: 'main', tab: detail };
  return { mode: 'main', tab: 'overview' };
}

/** The path for a tab or settings section of a server. */
export function serverPath(id: string, location: ServerLocation): string {
  if (location.mode === 'settings') return `/servers/${id}/settings/${location.section}`;
  return location.tab === 'overview' ? `/servers/${id}` : `/servers/${id}/${location.tab}`;
}

/** Whether the server has at least one backup profile; undefined while unknown. */
export type BackupsConfigured = boolean | undefined;

export interface VisibleTabsInput {
  snapshot: Pick<ServerSnapshot, 'capabilities'> & { connection?: { role: string | null } };
  /** undefined while unknown (not loaded yet). */
  backupsConfigured: BackupsConfigured;
  /** The tab in the URL, kept visible while its availability is still being learned. */
  requested?: string;
}

export function visibleMainTabs(input: VisibleTabsInput): ShellTab<MainTabId>[] {
  const role = input.snapshot.connection?.role;
  return mainTabs.filter((tab) => {
    if (tab.needs.length && !anyVisible(input.snapshot.capabilities, tab.needs)) return false;
    if (tab.owner && role && roleKey(role) !== 'owner') return false;
    // Shown once set up, or while this user could set it up (owners and administrators).
    if (tab.id === 'backups') return backupsTabVisible(input.backupsConfigured, gate(input.snapshot.capabilities, 'backups.configure') === 'allowed', input.requested === 'backups');
    return true;
  });
}

/** Whether this person can open the Software tab (change the server's software or modpack). */
export const canOpenSoftware = (snapshot: VisibleTabsInput['snapshot']) =>
  visibleMainTabs({ snapshot, backupsConfigured: undefined }).some((tab) => tab.id === 'software');

/**
 * One sidebar entry. The Modpack tab is what players get; pack editors see it named
 * "Player modpack" (the server's own modpack is on the Software tab).
 * `value` identifies the entry.
 */
export interface ServerNavEntry { value: string; tab: ShellTab<MainTabId>; label: MessageId; icon: string; group?: 'modpack' }


export function serverNavEntries(tabs: readonly ShellTab<MainTabId>[], editsPack: boolean): ServerNavEntry[] {
  // Pack editors reach what players get from Resources (its Players side), not the sidebar.
  return tabs.filter((tab) => !(editsPack && tab.id === 'pack' && tabs.some((other) => other.id === 'resources'))).map((tab): ServerNavEntry => ({
    value: tab.id, tab, icon: tab.icon,
    label: tab.id === 'pack' && editsPack ? 'server-pack.section-client' : tab.label,
  }));
}

/** The selected entry for a main tab. */
export function activeNavEntry(tab: MainTabId, _item?: string, editsPack?: boolean): string {
  return editsPack && tab === 'pack' ? 'resources' : tab;
}

/** Where a sidebar entry leads. */
export function navEntryPath(id: string, value: string): string {
  return serverPath(id, { mode: 'main', tab: value as MainTabId });
}

/**
 * SFTP for this one server, opened from Files. A server on a Vesta Server machine has it in
 * the machine's own settings and the machine refuses it per server, so it is left out there.
 */
export const sftpHere = (snapshot: Pick<ServerSnapshot, 'capabilities'> & { connection?: { signInMethod?: string } }) =>
  snapshot.connection?.signInMethod !== 'host' && anyVisible(snapshot.capabilities, ['config.view']);

/**
 * The settings sections this person can open. Access stays on a Vesta Server machine: it
 * serves per-server roles and invites (host-v1 README, "Server access").
 */
export function visibleSections(snapshot: Pick<ServerSnapshot, 'capabilities'> & { connection?: { role: string | null; signInMethod?: string } }): ShellSection[] {
  const role = snapshot.connection?.role;
  const onMachine = snapshot.connection?.signInMethod === 'host';
  return settingsSections.filter((section) =>
    (!section.needs.length || anyVisible(snapshot.capabilities, section.needs))
    && !(section.owner && role && roleKey(role) !== 'owner')
    && !(section.machine && onMachine));
}

/** The agent can be asked for data right now. */
export const agentReachable = (snapshot: Pick<ServerSnapshot, 'state'>) =>
  snapshot.state.phase === 'online' && snapshot.state.access === 'paired';

/** What a pane shows: its content, or the one offline placeholder. */
export function paneState(snapshot: Pick<ServerSnapshot, 'state'>, tab: Pick<ShellTab, 'live'>): 'ready' | 'offline' {
  return tab.live && !agentReachable(snapshot) ? 'offline' : 'ready';
}

/** Transport and capacity failures: retried quietly, explained once by the header strip. */
const QUIET: ReadonlySet<ServerErrorCode> = new Set(['unreachable', 'timeout', 'server_busy', 'rate_limited', 'outcome_unknown']);
export const isQuietError = (code: ServerErrorCode | undefined | null) => !!code && QUIET.has(code);

export interface Pressure {
  code: 'server_busy' | 'rate_limited';
  untilMs: number;
}

/**
 * Whether a panel should keep an error to itself. Quiet errors are hidden while the header
 * explains them (the connection is down, or the server asked us to slow down); real,
 * actionable errors always show where they happened.
 */
export function headerExplains(error: { code: ServerErrorCode; reason?: string | null } | null | undefined, snapshot: Pick<ServerSnapshot, 'state'>, pressure: Pressure | null, nowMs: number): boolean {
  if (error?.reason === 'host_overloaded' || error?.reason?.startsWith('content_') || error?.reason?.startsWith('pack_')) return false;
  if (!error || !isQuietError(error.code)) return false;
  if (snapshot.state.phase !== 'online') return true;
  if (snapshot.state.rateLimitedUntilMs && snapshot.state.rateLimitedUntilMs > nowMs) return true;
  return !!pressure && pressure.untilMs > nowMs;
}

export type NoticeKind = 'crash-loop' | 'recovery' | 'connection' | 'pressure' | 'degraded' | 'limited' | 'restart';

export interface HeaderNotice {
  kind: NoticeKind;
  tone: 'danger' | 'warning' | 'neutral';
  title: { message: MessageId; args?: Record<string, string | number> };
  text?: { message: MessageId; args?: Record<string, string | number> };
  /** When the agent was last seen, appended as "Last seen … ago". */
  seen?: { message: MessageId; count: number };
  /** Inline action the strip offers. */
  action?: 'retry' | 'restart';
}

/**
 * The single most important thing to say under the header, in priority order:
 * Minecraft can't run, the agent can't be reached, the server asked us to slow down,
 * Minecraft is degraded, control is limited, then a pending restart. A first or quiet
 * reconnect (`connecting`) is said by the lifecycle button alone.
 */
export function headerNotice(
  snapshot: ServerSnapshot, nowMs: number, pressure: Pressure | null = null, contactAtMs: number | null = null,
): HeaderNotice | null {
  const status = snapshot.status;
  const online = snapshot.state.phase === 'online';
  if (online && (status?.lifecycle === 'crash_loop' || status?.supervisor?.crashLoop)) {
    return { kind: 'crash-loop', tone: 'danger', title: { message: 'servers.minecraft.crash-loop' }, text: { message: 'servers.notice.crash-loop' } };
  }
  if (online && status?.lifecycle === 'recovery_required') {
    return { kind: 'recovery', tone: 'danger', title: { message: 'servers.minecraft.recovery-required' }, text: { message: 'servers.notice.recovery' } };
  }
  if (snapshot.state.phase === 'connecting') return null;
  if (!online) {
    const fact = connectionFact(snapshot, nowMs);
    const seenAt = lastSeenAt(snapshot, contactAtMs);
    const known = !!status || !!snapshot.publicLifecycle;
    return {
      kind: 'connection',
      tone: 'warning',
      title: { message: fact.message, args: fact.args },
      ...(seenAt !== null ? { seen: age(seenAt, nowMs) } : { text: { message: known ? 'servers.notice.last-known' : 'servers.notice.no-state' } }),
      action: 'retry',
    };
  }
  const limitedUntil = Math.max(snapshot.state.rateLimitedUntilMs ?? 0, pressure?.untilMs ?? 0);
  if (limitedUntil > nowMs) {
    const busy = pressure?.code === 'server_busy' && !(snapshot.state.rateLimitedUntilMs && snapshot.state.rateLimitedUntilMs > nowMs);
    return {
      kind: 'pressure',
      tone: 'neutral',
      title: { message: busy ? 'servers.error.server-busy' : 'servers.error.rate-limited' },
      text: { message: 'servers.notice.pressure' },
    };
  }
  if (status?.readinessReason) {
    return { kind: 'degraded', tone: 'warning', title: { message: 'servers.minecraft.degraded' }, text: { message: readinessReasonMessage[status.readinessReason] } };
  }
  const warnings = supervisorWarnings(status ?? null);
  if (warnings.length) return { kind: 'limited', tone: 'warning', title: { message: 'servers.notice.limited-control' }, text: { message: warnings[0]! } };
  if (restartPending(snapshot)) {
    return {
      kind: 'restart',
      tone: 'neutral',
      title: { message: 'servers.notice.restart-title' },
      text: { message: 'servers.notice.restart' },
      action: lifecycleControls(snapshot).restart ? 'restart' : undefined,
    };
  }
  return null;
}

/**
 * Settings wait for a restart only while Minecraft is up and settled. A stopped server applies
 * them on its next start, and starting, waking or stopping is already on the way, so the header
 * stays quiet then instead of asking for a restart it can't take.
 */
export const restartPending = (snapshot: Pick<ServerSnapshot, 'restartRequired' | 'status'>) => {
  const status = snapshot.status;
  if (!snapshot.restartRequired || !status || status.state !== 'running') return false;
  if (status.lifecycle === 'starting' || status.lifecycle === 'waking') return false;
  return status.readiness === 'ready' || status.readiness === 'degraded';
};

/** Supervisor warnings the header strip isn't already showing. */
export function extraWarnings(snapshot: ServerSnapshot, notice: HeaderNotice | null): MessageId[] {
  const warnings = supervisorWarnings(snapshot.status);
  if (notice?.kind === 'limited') return warnings.slice(1);
  return warnings;
}

/** Player count for the header: only when the server observed it for the running game. */
export function knownPlayerCount(snapshot: Pick<ServerSnapshot, 'status' | 'state'>): number | null {
  const status = snapshot.status;
  if (snapshot.state.phase !== 'online' || status?.state !== 'running' || !status.playerCountKnown) return null;
  return status.playerCount;
}

/**
 * The address players type into Minecraft, when the server reports one. Never the
 * agent endpoint: that is only how this device manages the server.
 */
export function joinAddress(snapshot: ServerSnapshot): string | null {
  const value = (snapshot as ServerSnapshot & { joinAddress?: string | null; gameAddress?: string | null }).joinAddress
    ?? (snapshot as ServerSnapshot & { gameAddress?: string | null }).gameAddress;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/**
 * Whether the server has backups set up: the snapshot's flag when the agent sends one,
 * otherwise the number of profiles in the last backups overview (undefined until loaded).
 */
export function backupsConfigured(snapshot: ServerSnapshot, overview: { profiles: readonly unknown[] } | null | undefined): BackupsConfigured {
  if (gate(snapshot.capabilities, 'backups.view') === 'denied') return false;
  const flag = (snapshot as ServerSnapshot & { backupsConfigured?: boolean | null }).backupsConfigured;
  if (typeof flag === 'boolean') return flag;
  if (!overview) return undefined;
  return overview.profiles.length > 0;
}
