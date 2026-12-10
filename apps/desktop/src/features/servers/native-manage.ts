import { invokeServerRead } from './native-read';
// Contract for server management beyond lifecycle: backups, access (users, roles,
// devices, invitations, access sources) and the hosted modpack. Same rules as
// `native.ts`: camelCase DTOs, opaque ids and cursors stay strings, mutations take a
// UI `intentId`, rejections use the closed `ServerCommandError`.
import { invoke } from '@tauri-apps/api/core';
import type { ConnectionId } from './native';

const call = <T>(command: string, args?: Record<string, unknown>) => invoke<T>(command, args);

// ------------------------------------------------------------------ backups

export interface BackupProfile {
  name: string;
  mode: 'online' | 'stopped';
  keepTotal?: number | null;
  keepHourly?: number | null;
  keepLast: number;
  keepDaily: number;
  keepWeekly: number;
  keepMonthly: number;
  onMutation: 'warn' | 'fail-world' | 'fail-any';
  warnSeconds: number;
  maxSnapshots: number | null;
  maxSnapshotBytes?: number | null;
  maxCollectionBytes?: number | null;
}

export type BackupJobKind = 'backup' | 'verify' | 'restore' | 'restore_in_place';
export type BackupJobState = 'awaiting_confirmation' | 'queued' | 'running' | 'succeeded' | 'failed' | 'uncertain' | 'recovery_required';

export interface BackupJob {
  id: string;
  profile: string;
  kind: BackupJobKind;
  state: BackupJobState;
  /** Display name of who asked, when the agent can resolve it. */
  requestedBy: string | null;
  snapshotId: string | null;
  /** Fixed safe code, e.g. `backup_disk_space_low`. */
  errorCode: string | null;
  createdAtMs: number;
  startedAtMs: number | null;
  finishedAtMs: number | null;
  result: {
    filesNew?: number; filesChanged?: number; filesUnmodified?: number;
    dataAdded?: number; totalBytesProcessed?: number;
    consistency?: 'world_save_consistent' | 'stopped';
    worldChanged?: boolean; verified?: boolean;
    filesWritten?: number; filesRemoved?: number; safetySnapshotId?: string | null;
  } | null;
}

export interface BackupSnapshot { id: string; time: string; safety: boolean }

export interface BackupOverview {
  profiles: BackupProfile[];
  jobs: BackupJob[];
  nextBefore: string | null;
  /** A failed in-place restore blocks starts until resolved. */
  recoveryRequired: boolean;
}

export interface BackupProfileStorage {
  name: string;
  collectionBytes: number;
  maxSnapshotBytes: number | null;
  maxCollectionBytes: number | null;
}

export interface BackupStorage {
  repositoryBytes: number;
  restorePoints: number;
  safetySnapshots: number;
  freeBytes: number | null;
  limits: { maxSnapshots: number | null; maxRepositoryBytes: number | null; minFreeBytes: number };
  stopped: 'backup_snapshot_limit_reached' | 'backup_storage_limit_reached' | 'backup_disk_space_low' | null;
  profiles: BackupProfileStorage[];
}

// ------------------------------------------------------------------ access

/**
 * `editable` is false for Owner and Administrator, which mark reserved authority. `modified`
 * marks a built-in this server has changed (Reset to default undoes it). Both are absent on
 * older servers.
 */
export interface RoleSummary { id: string; name: string; rank: number; builtin: boolean; editable?: boolean | null; modified?: boolean | null; capabilities: { capability: string; scope: string }[] }
export interface RolesView { version: string; roles: RoleSummary[] }
/** `layer` says whether an ability covers the whole Host or one server; absent on older servers. */
export interface RoleCapabilityInfo { id: string; label: string; description: string; group: string; layer?: 'host' | 'server' | null; delegable: boolean }
/** Whether the server is on, and whether this person may switch it. */
export interface ServerEnabled { version: string; enabled: boolean; canManage: boolean }
export interface ServerEnabledOutcome { version: string; enabled: boolean }
export interface RoleDraft { name: string; rank: number; capabilities: { capability: string; scope: '*' }[] }
export type RolePatch = Partial<RoleDraft>;
export interface RoleWriteOutcome { version: string; role: RoleSummary }
export interface RoleDeleteOutcome { version: string; id: string }
export interface RoleOverride { capability: string; effect: 'allow' | 'deny' }

export interface ServerUser {
  id: string;
  displayName: string;
  minecraftAccounts: { uuid: string; name: string | null }[];
  roles: { role: RoleSummary; expiresAtMs: number | null }[];
  overrides: RoleOverride[];
  rank: number;
  deviceCount: number;
  /** An owner of the Vesta Server this server runs on; absent or null elsewhere. Changed only on the machine page. */
  machineOwner?: boolean | null;
  /** Opaque optimistic-concurrency token for role changes. */
  version: string;
}

export interface ServerDevice {
  id: string;
  name: string;
  revoked: boolean;
  /** The device this launcher is using. */
  current: boolean;
  userId: string | null;
  userName: string | null;
  lastSeenAtMs: number | null;
}

export interface Invitation {
  id: string | null;
  role: RoleSummary | { id: string; name: string; rank: number };
  createdAtMs: number | null;
  expiresAtMs: number;
  createdBy: string | null;
}

/** Shown once, when the invitation is created. */
export interface IssuedInvitation { id: string | null; code: string; pairingLink: string | null; role: string; expiresAtMs: number }

export interface AccessSources {
  /** Role ids for each automatic source. */
  anonymous: string;
  newUser: string;
  whitelist: string;
  whitelistEnabled: boolean;
  /** @deprecated Use autoWhitelistRoles. */
  syncWhitelist?: boolean;
  /** Role IDs whose members are whitelisted automatically. A single '*' selects all roles. */
  autoWhitelistRoles?: string[];
  password: string;
  version: string;
}

export interface DefaultAccessSettings {
  defaultRoleId: string | null;
  visibility: 'private' | 'public';
}

export interface DefaultAccess extends DefaultAccessSettings {
  version: string;
  canManageVisibility: boolean;
  eligibleRoles: { id: string; name: string }[];
}

// ------------------------------------------------------------------ pack

export interface PackOutcome { hostedRevision: string; minimumRevision: string }

// ------------------------------------------------------------------ commands

export const serversManageNative = {
  /** GET backups (+ optional `before` cursor). */
  backups: (connectionId: ConnectionId, before: string | null) => call<BackupOverview>('server_backups', { connectionId, before }),
  /** GET backups/snapshots and backups/safety-snapshots for one profile, newest first. */
  backupSnapshots: (connectionId: ConnectionId, profile: string) => call<BackupSnapshot[]>('server_backup_snapshots', { connectionId, profile }),
  backupStorage: (connectionId: ConnectionId, refresh = false) => call<BackupStorage>('server_backup_storage', { connectionId, refresh }),
  /** POST backups/run → the accepted job. */
  backupRun: (connectionId: ConnectionId, profile: string, intentId: string) => call<BackupJob>('server_backup_run', { connectionId, profile, intentId }),
  backupVerify: (connectionId: ConnectionId, profile: string, intentId: string) => call<BackupJob>('server_backup_verify', { connectionId, profile, intentId }),
  /** POST backups/restore: inspection-only copy into the restore folder; never touches the live server. */
  backupRestoreCopy: (connectionId: ConnectionId, profile: string, snapshot: string, paths: string[], intentId: string) =>
    call<BackupJob>('server_backup_restore_copy', { connectionId, profile, snapshot, paths, intentId }),
  /**
   * POST backups/restore-in-place: prepares and returns the job awaiting confirmation;
   * native keeps the token. The game must be stopped. Never retried automatically.
   */
  backupRestorePrepare: (connectionId: ConnectionId, profile: string, snapshot: string, paths: string[], skipSafetySnapshot: boolean, intentId: string) =>
    call<{ job: BackupJob; expiresAtMs: number }>('server_backup_restore_prepare', { connectionId, profile, snapshot, paths, skipSafetySnapshot, intentId }),
  /** POST backups/jobs/{id}/confirm with the token native kept. */
  backupRestoreConfirm: (connectionId: ConnectionId, jobId: string) => call<BackupJob>('server_backup_restore_confirm', { connectionId, jobId }),
  /** POST backups/jobs/{id}/resolve-recovery: accept the current files as they are. */
  backupResolveRecovery: (connectionId: ConnectionId, jobId: string) => call<BackupJob>('server_backup_resolve_recovery', { connectionId, jobId }),
  /**
   * POST backups/{id}/restore `{mode:"inPlace"}`: one request, `server-backups-v1` Hosts only.
   * The Host takes a safety snapshot first; the finished job's `result.safetySnapshotId` is the Undo.
   */
  backupRestoreNow: (connectionId: ConnectionId, snapshot: string, paths: string[], intentId: string) =>
    call<BackupJob>('server_backup_restore_now', { connectionId, snapshot, paths, intentId }),
  /** DELETE backups/{id}: gone for good. `server-backups-v1` Hosts only. */
  backupDelete: (connectionId: ConnectionId, snapshot: string, intentId: string) => call<void>('server_backup_delete', { connectionId, snapshot, intentId }),

  /** GET users (offset paging). */
  users: (connectionId: ConnectionId, offset: number, signal?: AbortSignal) => invokeServerRead<{ users: ServerUser[]; nextOffset: number | null }>('server_users', { connectionId, offset }, signal),
  roles: (connectionId: ConnectionId) => call<RoleSummary[]>('server_roles', { connectionId }),
  rolesView: (connectionId: ConnectionId, signal?: AbortSignal) => invokeServerRead<RolesView>('server_roles_view', { connectionId }, signal),
  roleCapabilities: (connectionId: ConnectionId, signal?: AbortSignal) => invokeServerRead<RoleCapabilityInfo[]>('server_role_capabilities', { connectionId }, signal),
  roleCreate: (connectionId: ConnectionId, draft: RoleDraft, expectedVersion: string, intentId: string) =>
    call<RoleWriteOutcome>('server_role_create', { connectionId, draft, expectedVersion, intentId }),
  roleUpdate: (connectionId: ConnectionId, roleId: string, patch: RolePatch, expectedVersion: string, intentId: string) =>
    call<RoleWriteOutcome>('server_role_update', { connectionId, roleId, patch, expectedVersion, intentId }),
  roleDelete: (connectionId: ConnectionId, roleId: string, expectedVersion: string, intentId: string) =>
    call<RoleDeleteOutcome>('server_role_delete', { connectionId, roleId, expectedVersion, intentId }),
  /** POST roles/{id}/reset: back to the shipped definition of an edited built-in. */
  roleReset: (connectionId: ConnectionId, roleId: string, expectedVersion: string, intentId: string) =>
    call<RoleWriteOutcome>('server_role_reset', { connectionId, roleId, expectedVersion, intentId }),
  /** GET enabled (servers with on and off). Readable while the server is off. */
  serverEnabled: (connectionId: ConnectionId) => call<ServerEnabled>('server_enabled', { connectionId }),
  /** PATCH enabled. Turning off stops a running game; files, backups and people stay. */
  setServerEnabled: (connectionId: ConnectionId, enabled: boolean, expectedVersion: string, intentId: string) =>
    call<ServerEnabledOutcome>('server_set_enabled', { connectionId, enabled, expectedVersion, intentId }),
  userOverrides: (connectionId: ConnectionId, userId: string, overrides: RoleOverride[], expectedVersion: string, intentId: string) =>
    call<ServerUser>('server_user_overrides', { connectionId, userId, overrides, expectedVersion, intentId }),
  /** PUT users/{id}/roles. */
  userRoles: (connectionId: ConnectionId, userId: string, add: string[], remove: string[], expectedVersion: string, intentId: string) =>
    call<ServerUser>('server_user_roles', { connectionId, userId, add, remove, expectedVersion, intentId }),
  /** GET devices (or users/{id}/devices on older agents). */
  devices: (connectionId: ConnectionId) => call<ServerDevice[]>('server_devices', { connectionId }),
  /** DELETE devices/{id}. */
  revokeDevice: (connectionId: ConnectionId, deviceId: string, intentId: string) => call<void>('server_device_revoke', { connectionId, deviceId, intentId }),
  /** GET invitations (agents without the route return `unsupported`). */
  invitations: (connectionId: ConnectionId) => call<Invitation[]>('server_invitations', { connectionId }),
  /** POST invitations: the code is returned once and never stored by the launcher. */
  createInvitation: (connectionId: ConnectionId, roleId: string, expiresMinutes: number, intentId: string, multiUse = false, maxUses: number | null = null) =>
    call<IssuedInvitation>('server_invitation_create', { connectionId, roleId, expiresMinutes, intentId, multiUse, maxUses }),
  revokeInvitation: (connectionId: ConnectionId, invitationId: string, intentId: string) =>
    call<void>('server_invitation_revoke', { connectionId, invitationId, intentId }),
  accessSources: (connectionId: ConnectionId) => call<AccessSources>('server_access_sources', { connectionId }),
  /** PATCH access-sources; only the fields given change. */
  updateAccessSources: (connectionId: ConnectionId, patch: Partial<Omit<AccessSources, 'version'>>, expectedVersion: string, intentId: string) =>
    call<AccessSources>('server_access_sources_update', { connectionId, patch, expectedVersion, intentId }),
  /** Replaces the roles whose members are whitelisted automatically. */
  updateAutoWhitelistRoles: (connectionId: ConnectionId, roles: string[], expectedVersion: string, intentId: string) =>
    call<AccessSources>('server_auto_whitelist_roles_update', { connectionId, roles, expectedVersion, intentId }),
  defaultAccess: (connectionId: ConnectionId, signal?: AbortSignal) =>
    invokeServerRead<DefaultAccess>('server_default_access', { connectionId }, signal),
  setDefaultAccess: (connectionId: ConnectionId, settings: DefaultAccessSettings, expectedVersion: string, intentId: string) =>
    call<DefaultAccess>('server_set_default_access', { connectionId, settings, expectedVersion, intentId }),

  /** POST pack/publish with the expected hosted revision ("0" when unpublished). */
  packPublish: (connectionId: ConnectionId, expectedRevision: string, intentId: string) => call<PackOutcome>('server_pack_publish', { connectionId, expectedRevision, intentId }),
  /** POST pack/minimum: raise the minimum required revision (never lowers). */
  packMinimum: (connectionId: ConnectionId, expectedRevision: string, minimumRevision: string, intentId: string) =>
    call<PackOutcome>('server_pack_minimum', { connectionId, expectedRevision, minimumRevision, intentId }),
};
