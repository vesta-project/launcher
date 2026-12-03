// Fixture sleep policy and server-list presentation, with the agent's bounds, revisions
// and template validation.
import type { ConnectionId, ServerCommandError } from './native';
import { motdProblems, parseMotd, fillPlaceholders, MOTD_PLACEHOLDERS } from './motd-model';
import { PRESENCE_STATES, SLEEP_BOUNDS, type MotdDocument, type MotdPreview, type OnAgentStart, type PresenceState, type SleepPolicy, type SleepPolicyView, type SleepBlocker, type StartupPatch, type StartupSettings } from './native-presence';

interface PresenceHost {
  server(id: ConnectionId): { snapshot: { status: { state: string; playerCount: number | null; sleepAvailable?: boolean | null; onAgentStart?: OnAgentStart | null; sleepBlocker?: SleepBlocker | null } | null } };
  requireCapability(target: unknown, capability: string): void;
  wait(ms?: number): Promise<unknown>;
}

const fail = (code: ServerCommandError['code']): never => { throw { code, retryAfterMs: null } satisfies ServerCommandError; };
const clone = <T,>(value: T): T => structuredClone(value);

const defaultTemplates: Record<PresenceState, string> = {
  online: '§a{server_name}§r\n§7{online_players}/{max_players} online',
  offline: '§7{server_name} is offline',
  sleeping: '§b{server_name} is asleep\n§7Join to wake it up',
  waking: '§e{server_name} is waking up…\n§7Try again in a moment',
  starting: '§e{server_name} is starting',
  stopping: '§6{server_name} is stopping',
  maintenance: '§6Maintenance\n§7{maintenance_reason}',
  crash_loop: '§c{server_name} needs attention',
  recovery_required: '§cRecovery required',
};

function seedDocument(): MotdDocument {
  return {
    states: Object.fromEntries(PRESENCE_STATES.map((state) => [state, { template: defaultTemplates[state], versionName: null, maximumPlayers: null, iconPng: null }])) as MotdDocument['states'],
    normalIconPng: null,
    loginMessage: 'Server is starting; reconnect shortly.',
  };
}

export function createPresenceFixtures(host: PresenceHost) {
  const startup = new Map<ConnectionId, StartupSettings>();
  const startupOf = (id: ConnectionId): StartupSettings =>
    startup.get(id) ?? { version: '1', onAgentStart: 'restore_previous', startDelaySeconds: 0,
      // A believable last start for previews: Minecraft came back up after a restart a while ago.
      lastStartup: { atMs: Date.now() - 3 * 3_600_000, appliedAction: 'start', outcome: 'applied', errorCode: null } };
  const sleep = new Map<ConnectionId, SleepPolicyView>();
  const motd = new Map<ConnectionId, { document: MotdDocument; revision: string | null }>();
  const sleepOf = (id: ConnectionId) => {
    host.server(id);
    let value = sleep.get(id);
    if (!value) { value = { policy: { onAgentStart: null, enabled: false, offlineStatus: false, wakeOnJoin: false, idleSeconds: 600, warningSeconds: 30, startCooldownSeconds: 30 }, revision: 0, sleepBlocker: { reason: 'disabled' } }; sleep.set(id, value); }
    const status = host.server(id).snapshot.status;
    value.sleepBlocker = !value.policy.enabled ? { reason: 'disabled' }
      : !status || status.state !== 'running' ? { reason: 'not_ready' }
      : status.playerCount === null ? { reason: 'player_count_unknown' }
      : status.playerCount > 0 ? { reason: 'players_online' }
      : { reason: 'counting_down', remainingSeconds: value.policy.idleSeconds };
    if (status) { status.sleepBlocker = clone(value.sleepBlocker); status.sleepAvailable = value.policy.offlineStatus; status.onAgentStart = startup.get(id)?.onAgentStart ?? value.policy.onAgentStart ?? 'stay_stopped'; }
    return value;
  };
  const motdOf = (id: ConnectionId) => {
    host.server(id);
    let value = motd.get(id);
    if (!value) { value = { document: seedDocument(), revision: null }; motd.set(id, value); }
    return value;
  };
  const validate = (document: MotdDocument) => {
    for (const state of PRESENCE_STATES) {
      const presentation = document.states[state];
      if (!presentation || motdProblems(presentation.template).length) fail('invalid_input');
    }
  };
  return {
    async startup(connectionId: ConnectionId) {
      await host.wait();
      host.requireCapability(host.server(connectionId), 'status.view');
      return clone(startupOf(connectionId));
    },
    async updateStartup(connectionId: ConnectionId, patch: StartupPatch, expectedVersion: string, _intentId: string) {
      await host.wait();
      const target = host.server(connectionId);
      host.requireCapability(target, 'config.edit');
      const current = startupOf(connectionId);
      if (current.version !== expectedVersion) fail('stale_target');
      if (patch.onAgentStart === undefined && patch.startDelaySeconds === undefined) fail('invalid_input');
      const onAgentStart = patch.onAgentStart ?? current.onAgentStart;
      const startDelaySeconds = patch.startDelaySeconds ?? current.startDelaySeconds;
      if (!['restore_previous', 'stay_stopped', 'sleep', 'start'].includes(onAgentStart)
        || !Number.isInteger(startDelaySeconds) || startDelaySeconds < 0 || startDelaySeconds > 3600) fail('invalid_input');
      host.requireCapability(target, onAgentStart === 'stay_stopped' || onAgentStart === 'sleep' ? 'lifecycle.stop' : 'lifecycle.start');
      const updated = { ...current, onAgentStart, startDelaySeconds, version: String(Number(current.version) + 1) };
      startup.set(connectionId, updated);
      if (target.snapshot.status) target.snapshot.status.onAgentStart = onAgentStart;
      return clone(updated);
    },
    async sleepPolicy(connectionId: ConnectionId) {
      await host.wait();
      host.requireCapability(host.server(connectionId), 'config.view');
      return clone(sleepOf(connectionId));
    },
    async updateSleepPolicy(connectionId: ConnectionId, policy: SleepPolicy, expectedRevision: number, _intentId: string) {
      await host.wait();
      host.requireCapability(host.server(connectionId), 'config.edit');
      const current = sleepOf(connectionId);
      if (current.revision !== expectedRevision) fail('stale_target');
      for (const [key, [min, max]] of Object.entries(SLEEP_BOUNDS)) {
        const value = policy[key as keyof typeof SLEEP_BOUNDS];
        if (!Number.isInteger(value) || value < min || value > max) fail('invalid_input');
      }
      // Sleeping stops Minecraft and waking starts it, so both need lifecycle authority.
      if (policy.onAgentStart != null && !['stay_stopped', 'sleep', 'start'].includes(policy.onAgentStart)) fail('invalid_input');
      if (policy.onAgentStart === 'sleep' && !policy.offlineStatus) fail('invalid_input');
      if (policy.enabled || policy.onAgentStart === 'sleep') host.requireCapability(host.server(connectionId), 'lifecycle.stop');
      if (policy.wakeOnJoin || policy.onAgentStart === 'start') host.requireCapability(host.server(connectionId), 'lifecycle.start');
      sleep.set(connectionId, { policy: clone(policy), revision: current.revision + 1, sleepBlocker: null });
      return clone(sleepOf(connectionId));
    },
    async motdPolicy(connectionId: ConnectionId) {
      await host.wait();
      host.requireCapability(host.server(connectionId), 'config.view');
      return clone(motdOf(connectionId));
    },
    async updateMotdPolicy(connectionId: ConnectionId, document: MotdDocument, expectedRevision: string | null, _intentId: string) {
      await host.wait();
      host.requireCapability(host.server(connectionId), 'config.edit');
      const current = motdOf(connectionId);
      if (current.revision !== expectedRevision) fail('stale_target');
      validate(document);
      const revision = String(Number(current.revision ?? 0) + 1);
      motd.set(connectionId, { document: clone(document), revision });
      return { document: clone(document), revision };
    },
    async motdPreview(connectionId: ConnectionId, state: PresenceState, document: MotdDocument): Promise<MotdPreview> {
      await host.wait(150);
      host.requireCapability(host.server(connectionId), 'config.view');
      const presentation = document.states[state] ?? fail('invalid_input');
      if (motdProblems(presentation.template).length) fail('invalid_input');
      const text = fillPlaceholders(presentation.template, { server_name: 'Riverside SMP', online_players: '0', max_players: String(presentation.maximumPlayers ?? 20), state, maintenance_reason: 'Updating mods' });
      const segments = parseMotd(text);
      const lines = [0, 1].map((line) => segments.filter((segment) => segment.line === line).map((segment) => segment.text).join('')) as [string, string];
      return { lines, segments, iconPng: presentation.iconPng ?? document.normalIconPng, placeholders: [...MOTD_PLACEHOLDERS] };
    },
  };
}
