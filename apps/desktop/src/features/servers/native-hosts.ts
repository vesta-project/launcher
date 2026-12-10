import { invokeServerRead } from './native-read';
// Native host-v1 IPC. Tokens and private keys stay native; revisions/cursors are strings.
import { Channel, invoke } from '@tauri-apps/api/core';
import type { Lifecycle } from "./native";
import type { HostStreamHealth } from './host-stream-health';
/** What the machine's events stream delivers. Cursors stay native. */
export type HostStreamMessage =
  | { type: 'event'; kind: string; data: Record<string, unknown> | null }
  | { type: 'health'; health: HostStreamHealth };
import type { OnAgentStart } from './native-presence';
import type { RoleCapabilityInfo, RoleSummary } from './native-manage';
export interface ServerRef { hostId: string; serverId: string }
export const hostConnectionId = (ref: ServerRef) => `${ref.hostId}:${ref.serverId}`;
export interface VestaHost { id: string; name: string; fingerprint: string; endpoints: string[]; deviceId: string; keyReference: string; accountId: string; authRevision: string }
export interface HostDiscovery { hostId: string; name: string | null; fingerprint: string; address: string; state: 'claimed' | 'unclaimed' | null }
/** `newDeviceSignIn` is only sent to owners: `account` lets a new device sign in with its Minecraft account, `approval` needs a link code. */
/** `newDeviceSignIn` and `removedServerRetentionDays` are only sent to owners (the second by newer machines). */
export interface HostInfo { hostId: string; name: string; fingerprint: string; endpoints: unknown[]; authGeneration: string; capabilities: string[]; role: string; revision: string; newDeviceSignIn?: NewDeviceSignIn; removedServerRetentionDays?: number; defaultOnAgentStart?: OnAgentStart;
  /** The caller's own Host abilities (owners have all of them). Absent on older machines. */
  hostCapabilities?: string[] }
export type NewDeviceSignIn = 'account' | 'approval';
/** `name` is the last Minecraft name the machine verified for that account, or null. */
export interface HostOwner { accountId: string; role: 'primary_owner' | 'owner'; name: string | null }
export interface HostUpdate { name?: string; newDeviceSignIn?: NewDeviceSignIn; removedServerRetentionDays?: number; defaultOnAgentStart?: OnAgentStart }
export interface HostUpdateOutcome extends HostUpdate { hostId: string; name: string; newDeviceSignIn: NewDeviceSignIn; revision: string }
/** `software`, `minecraftVersion` and `iconEtag` are absent on older machines; null means unknown or no icon. */
export interface HostServer { serverId: string; name: string; gamePort: number; state: string; role: string; software?: { kind: string; version: string | null } | null; minecraftVersion?: string | null; iconEtag?: string | null;
  /** False for a server that is turned off; its card then reads `state: "disabled"`. Absent on older machines. */
  enabled?: boolean; lifecycle?: Lifecycle | null; players?: { online: number | null; max: number | null } }
export interface HostDevice { deviceId: string; name: string; accountId: string; revoked: boolean; createdAt: string }
export interface LinkResult { linkId: string; state: string; requestHash: string; deviceId?: string }
/** A code the machine accepted. Pass the id to claim or link so the same exchange is reused. */
export interface CodeVerified { verificationId: string; hostId: string; name: string | null }
/** `looksLikeServer` and `remediationCommand` are absent on older machines. */
export interface Folder { name: string; kind: 'directory'; folderToken: string | null; readable: boolean; looksLikeServer?: boolean; remediationCommand?: string | null }
export interface FolderRoot { rootId: string; label: string; displayPath: string; readable: boolean }
export type FolderCheckStatus = 'ok' | 'permission_needed' | 'not_found' | 'not_directory' | 'protected';
export interface FolderCheck { path: string; status: FolderCheckStatus; folderToken: string | null; remediationCommand: string | null }
export interface ImportPlan { folderToken: string; name: string; gamePort: number | null; memoryMiB: number | null; launchChoice: { kind: 'jar' | 'java_argfile'; relativePath: string } | null; minecraftVersion: string | null }
export interface ImportApply { planId: string; confirmation: string; acknowledgedWarnings: string[]; eulaAccepted: true; sourceStoppedConfirmed: true }
export type ImportState = 'planning' | 'review' | 'applying' | 'ready' | 'starting' | 'online' | 'blocked' | 'failed' | 'cancelled' | 'interrupted';
export interface ImportJob { jobId: string; state: ImportState; phase: string; error: string | null; progress: { filesDone: number; filesTotal: number; bytesDone: number; bytesTotal: number }; review: ImportReview | null; serverId: string | null }
export interface ImportReview { planId: string; confirmation: string | null; expiresAt: string; blockers: string[]; warnings: string[]; source: { displayPath: string; snapshot: string; files: number; bytes: number }; detected: unknown; runtime: unknown; destination: { serverId: string; displayPath: string; freeBytes: number }; resources: { gamePort: number; memoryMiB: number }; processes: unknown[]; ports: unknown[]; inspection: unknown }
export type HostAction = 'info' | 'update' | 'owners' | 'devices' | 'link_code' | 'link_status' | 'link_approve' | 'device_revoke' | 'owner_promote' | 'owner_demote' | 'ownership_transfer' | 'folder_roots' | 'folder_resolve' | 'folder_list' | 'folder_check' | 'import_candidates' | 'import_inspect' | 'import_resources' | 'import_plan' | 'import_apply' | 'import_job' | 'import_cancel' | 'import_resume' | 'import_start' | 'import_readiness'
  | 'catalogue_minecraft' | 'catalogue_software' | 'create_defaults' | 'create_restore_sources' | 'create_plan' | 'create_apply' | 'create_job' | 'create_cancel' | 'create_resume' | 'create_start' | 'server_remove'
  | 'servers_removed' | 'server_restore' | 'server_purge' | 'storage' | 'storage_measure'
  | 'server_remove_v1' | 'servers_removed_v1' | 'server_restore_v1' | 'server_purge_v1' | 'storage_plan' | 'storage_plan_apply'
  | 'update_status' | 'update_check' | 'update_apply' | 'update_cancel' | 'update_policy';

export type HostUpdateChannel = 'stable' | 'nightly';
export type HostUpdateMode = 'automatic' | 'stage_and_notify' | 'manual';
export interface HostUpdateWindow { startHour: number; endHour: number; timezone: string }
export interface SupervisorRestartPolicy { whenEmptyMinutes: number | null }
export interface HostUpdatePolicy {
  channel: HostUpdateChannel;
  mode: HostUpdateMode;
  autoStage: boolean;
  window?: HostUpdateWindow | null;
  supervisorRestartPolicy?: SupervisorRestartPolicy | null;
}
export interface HostUpdatePolicyPatch {
  channel?: HostUpdateChannel;
  mode?: HostUpdateMode;
  autoStage?: boolean;
  window?: HostUpdateWindow | null;
  supervisorRestartPolicy?: SupervisorRestartPolicy | null;
}
export interface ActiveWorkSummary {
  id: number;
  kind: string;
  serverId?: string;
  label: string;
  startedAtMs: number;
}
export type HostUpdatePhase =
  | { phase: 'idle' }
  | { phase: 'staging'; targetVersion: string; progressBytes: number; totalBytes?: number | null }
  | { phase: 'preparing'; targetVersion: string; startedAtMs: number; blockers: ActiveWorkSummary[] }
  | { phase: 'cutover'; targetVersion: string };
export interface PendingSupervisorUpdate {
  serverId: string;
  runningVersion: string | null;
  targetVersion: string;
  ipcCompatible: boolean;
}
export interface HostUpdateImpact {
  zeroDowntime: boolean;
  requiresGameRestart: boolean;
  pendingSupervisors: PendingSupervisorUpdate[];
  liveServerCount: number;
}
export interface AvailableUpdateView {
  version: string;
  channel: HostUpdateChannel;
  sequence: number;
  manifestSha256: string;
  staged: boolean;
  releaseNotes?: string | null;
  impact: HostUpdateImpact;
}
export interface HostUpdateStatusOutcome {
  state: 'idle' | 'completed' | 'rolled_back' | string;
  activeVersion: string;
  previousVersion?: string | null;
  failedVersion?: string | null;
  reason?: string | null;
  updatedAtMs: number;
}
export interface HostUpdateStatus {
  currentVersion: string;
  configured: boolean;
  policy: HostUpdatePolicy;
  phase: HostUpdatePhase;
  available?: AvailableUpdateView | null;
  pendingSupervisors: PendingSupervisorUpdate[];
  lastCheckedAtMs?: number | null;
  lastError?: string | null;
  lastOutcome?: HostUpdateStatusOutcome | null;
}
// Creating a server on the machine (create.md): new, from a modpack, or restored from a backup.
export interface CatalogueVersion { id: string; stable: boolean; experimental: boolean; recommended: boolean }
export interface MinecraftCatalogue { versions: CatalogueVersion[]; latestStable: string | null }
/** `id` is an opaque selection id; a plan sends `build` and `loaderVersion`. */
export interface CatalogueBuild { id: string; build: number | null; loaderVersion: string | null; stable: boolean; experimental: boolean; recommended: boolean }
export interface CatalogueKind { kind: string; label: string; stable: boolean; experimental: boolean; recommended: boolean; available: boolean; builds: CatalogueBuild[] }
export interface SoftwareCatalogue { minecraftVersion: string; kinds: CatalogueKind[] }
/** Nulls let the machine pick the recommended build. */
export interface CreateSoftware { kind: string; build: number | null; loaderVersion: string | null }
export interface CreateDefaults { name: string; minecraftVersion: string; software: CreateSoftware; gamePort: number; memoryMiB: number; java: 'automatic' }
export type CreateProvider = 'modrinth' | 'curseforge';
export type CreateSource = { kind: 'provider'; provider: CreateProvider; projectId: string; versionId: string } | { kind: 'snapshot'; sourceId: string } | { kind: 'upload'; uploadId: string };
interface CreateResources { name: string; gamePort: number | null; memoryMiB: number | null; eulaAccepted: false }
export type CreatePlan =
  | (CreateResources & { kind: 'new'; minecraftVersion: string; software: CreateSoftware })
  | (CreateResources & { kind: 'modpack'; source: CreateSource })
  | (CreateResources & { kind: 'restore'; source: CreateSource });
export interface CreateApply { planId: string; confirmation: string; acknowledgedWarnings: string[]; eulaAccepted: true }
export interface RestoreSource { sourceId: string; label: string; createdAt: string; minecraftVersion: string | null; software: { kind: string; version: string | null } | null; bytes: number }
export interface PackIssue { code: string; message: string; blocking: boolean }
export interface CreateSummary {
  kind: 'new' | 'modpack' | 'restore';
  name: string;
  minecraftVersion: string | null;
  software: { kind: string; version: string | null; build: number | null; loaderVersion: string | null } | null;
  resources: { gamePort: number; memoryMiB: number };
  runtime: { requiredMajor: number | null; downloadRequired: boolean; automatic: true } | null;
  destination: { serverId: string; displayPath: string; freeBytes: number };
  pack: { name: string; provider: string | null; projectId: string | null; versionId: string | null; minecraftVersion: string | null; loader: string | null; issues: PackIssue[] } | null;
  restore: { sourceId: string; label: string; createdAt: string } | null;
}
export interface CreateReview { planId: string; confirmation: string | null; expiresAt: string; summary: CreateSummary; blockers: string[]; warnings: string[] }
/** Same envelope and states as an import job; phases are `resolving`, `downloading_java`, `downloading_software`, `installing`, `registering`, `starting`. */
export interface CreateJob { jobId: string; state: ImportState; phase: string; error: string | null; progress: ImportJob['progress']; review: CreateReview | null; serverId: string | null }
/** The machine's receipt for a removed server; `restoreUntil` is when it can no longer be brought back. */
export interface ServerRemoved { serverId: string; removedAt: string; restoreUntil: string }
/** Deleting for good has started; `bytes` is what it frees, null until the machine has measured. */
export interface ServerPurging { serverId: string; purgeStartedAt: string; bytes: number | null }
/** A server waiting in the machine's retention window. */
export interface RemovedServer {
  serverId: string;
  name: string;
  removedAt: string;
  restoreUntil: string;
  removedBy: string | null;
  state: 'restorable' | 'restoring' | 'purging';
  bytes: number | null;
  minecraftVersion: string | null;
  software: { kind: string; version: string | null } | null;
  /** `removed-servers-v1`: which removal this row is. Deleting it for good sends it back as `If-Match`. */
  revision?: string;
}
/** `removed-servers-v1`: removing is always soft. `purgeAfter` is when it can no longer be restored. */
export interface ServerRemovedV1 { removalId: string; serverId: string; revision: string; removedAt: string; purgeAfter: string }
/** One thing a storage cleanup plan may clean. `serverId` is a server or `all`. */
export type StoragePlanTarget =
  | { kind: 'removed' | 'trash'; serverId: string }
  | { kind: 'logs'; serverId: string; olderThanDays: number }
  | { kind: 'cache'; cache: 'java' | 'softwareDownloads' | 'catalogue' | 'packStaging' | 'temp' };
/** A planned change: what it frees, or why it is skipped. `name` is the server's, when it is one. */
export interface StoragePlanChange { target: StoragePlanTarget; name?: string | null; bytes: number; skipped?: 'inUse' | 'notFound' | 'busy' }
/** `storage-cleanup-v1`: the reviewed plan. Applying it sends `planId` and `digest`; `expiresAt` is in ms. */
export interface StoragePlan { planId: string; digest: string; expiresAt: number; changes: StoragePlanChange[]; bytes: number }
export interface StorageCleaned { planId: string; changes: StoragePlanChange[]; bytes: number }
/** The name and port a restored server came back with (both may differ from before). */
export interface ServerRestored { serverId: string; name: string; gamePort: number; restoredAt: string }
export interface StorageParts { worlds: number; backups: number; content: number; logs: number; software: number; trash: number; other: number }
export interface StorageVolume { volumeId: string; label: string; displayPath: string; totalBytes: number; freeBytes: number; holds: Array<'servers' | 'backups' | 'caches' | 'state'>; lowAt: number }
export interface ServerStorage { serverId: string; name: string; volumeId: string; bytes: number; parts: StorageParts }
export interface StorageCache { kind: 'java' | 'software_downloads' | 'catalogue' | 'pack_staging' | 'temp'; bytes: number; removable: boolean }
/** The machine's disk use, from its last background measurement. */
export interface HostStorage {
  measuredAt: string | null;
  measuring: boolean;
  volumes: StorageVolume[];
  servers: ServerStorage[];
  removed: { count: number; bytes: number };
  backups: { bytes: number; outsideServers: number };
  caches: StorageCache[];
  other: number;
}
// Host access (management.md "Host access" and "Host role presets"). Versions are decimal strings.
/** `role` is `primary_owner` or `owner` for Host owners; `capabilities` are the explicit Host grants. */
export interface HostPerson { accountId: string; name: string | null; role: 'primary_owner' | 'owner' | null; capabilities: string[] }
export interface HostPeople { version: string; people: HostPerson[] }
/** `inherited` is an owner's automatic Owner membership, which can't be changed. */
export interface HostMembership { serverId: string; name: string; roleId: string | null; inherited: boolean }
export interface HostMemberships { version: string; memberships: HostMembership[] }
/** `applicable` is false while the preset's rank or abilities only fit a reserved role. */
export interface RolePreset { id: string; name: string; rank: number; capabilities: { capability: string; scope: string }[]; defaultForNewServers: boolean; applicable: boolean }
export interface RolePresets { version: string; presets: RolePreset[] }
export interface RolePresetPatch { name?: string; rank?: number; capabilities?: { capability: string; scope: '*' }[]; defaultForNewServers?: boolean }
export interface HostRequestOptions { id?: string; body?: unknown; revision?: string; idempotencyKey?: string }
const request = <T>(hostId: string, action: HostAction, options: HostRequestOptions = {}) => invoke<T>('host_request', { hostId, action, ...options });
export const hostsNative = {
  discover: () => invoke<HostDiscovery[]>('host_discover'),
  probe: (address: string) => invoke<HostDiscovery>('host_probe', { address }),
  list: () => invoke<VestaHost[]>('hosts_list'),
  remove: (hostId: string) => invoke<void>('host_remove', { hostId }),
  /** Runs the PAKE exchange for a complete code right away; the proven connection waits for claim or link. */
  verifyCode: (address: string, code: string, purpose: 'claim' | 'link') => invoke<CodeVerified>('host_verify_code', { address, code, purpose }),
  claim: (address: string, code: string, accountUuid: string, deviceName: string, verificationId: string | null = null) => invoke<VestaHost>('host_claim', { address, code, accountUuid, deviceName, verificationId }),
  signIn: (hostId: string) => invoke<HostInfo>('host_sign_in', { hostId }),
  /**
   * No code: signs this device in to a machine someone already set up, as this Minecraft account.
   * `hostId` is the machine that was picked. `deviceName` is a fallback; native sends the computer's name.
   */
  signInWithAccount: (address: string, hostId: string | null, accountUuid: string, deviceName: string) => invoke<VestaHost>('host_sign_in_with_account', { address, hostId, accountUuid, deviceName }),
  linkStart: (address: string, code: string, accountUuid: string, deviceName: string, verificationId: string | null = null) => invoke<LinkResult>('host_link_start', { address, code, accountUuid, deviceName, verificationId }),
  linkPoll: (linkId: string) => invoke<LinkResult>('host_link_poll', { linkId }),
  /** Listen to the machine's events stream. Every window shares one stream per machine; the returned function stops listening. */
  events: async (hostId: string, onMessage: (message: HostStreamMessage) => void): Promise<() => void> => {
    const channel = new Channel<HostStreamMessage>();
    channel.onmessage = onMessage;
    const handle = await invoke<string>('host_events_subscribe', { hostId, channel });
    return () => { void invoke('host_events_unsubscribe', { handle }).catch(() => undefined); };
  },
  servers: (hostId: string, background = false) => invoke<{ servers: HostServer[]; nextCursor: string | null; legacy?: boolean }>('host_servers', { hostId, background }),
  info: (hostId: string) => request<HostInfo>(hostId, 'info'),
  /** Owners only: rename the machine or change how new devices get in. */
  update: (hostId: string, body: HostUpdate) => request<HostUpdateOutcome>(hostId, 'update', { body }),
  owners: (hostId: string) => request<{ items: HostOwner[]; next: string | null }>(hostId, 'owners'),
  devices: (hostId: string) => request<{ items: HostDevice[]; next: string | null }>(hostId, 'devices'),
  linkCode: (hostId: string, targetAccountId: string) => request<{ linkId: string; code: string; expiresAt: string }>(hostId, 'link_code', { body: { targetAccountId } }),
  linkStatus: (hostId: string, id: string) => request<LinkResult>(hostId, 'link_status', { id }),
  linkApprove: (hostId: string, id: string, requestHash: string) => request<void>(hostId, 'link_approve', { id, body: { requestHash } }),
  deviceRevoke: (hostId: string, id: string) => request<void>(hostId, 'device_revoke', { id }),
  ownerChange: (hostId: string, action: 'owner_promote' | 'owner_demote' | 'ownership_transfer', accountId: string, revision: string) => request<{ authGeneration: string; revision: string }>(hostId, action, { id: accountId, revision }),
  folderRoots: (hostId: string) => request<{ roots: FolderRoot[]; revision: string }>(hostId, 'folder_roots'),
  folderResolve: (hostId: string, rootId: string, relativePath: string) => request<{ folderToken: string; displayPath: string; expiresAt: string }>(hostId, 'folder_resolve', { body: { rootId, relativePath } }),
  folderList: (hostId: string, folderToken: string, cursor: string | null = null) => request<{ displayPath: string; entries: Folder[]; nextCursor: string | null }>(hostId, 'folder_list', { body: { folderToken, cursor } }),
  /** An absolute path typed on this device, checked on the machine. */
  folderCheck: (hostId: string, path: string) => request<FolderCheck>(hostId, 'folder_check', { body: { path } }),
  importCandidates: (hostId: string) => request<{ candidates: unknown[]; warnings: unknown[] }>(hostId, 'import_candidates'),
  importInspect: (hostId: string, folderToken: string, gamePort: number | null = null) => request<unknown>(hostId, 'import_inspect', { body: { folderToken, gamePort } }),
  importResources: (hostId: string, gamePort: number | null, memoryMiB: number | null) => request<unknown>(hostId, 'import_resources', { body: { gamePort, memoryMiB } }),
  importPlan: (hostId: string, body: ImportPlan, idempotencyKey: string) => request<{ jobId: string; state: ImportState }>(hostId, 'import_plan', { body, idempotencyKey }),
  /** `jobId` names the operation on `server-create-v1` Hosts; older ones find it by `planId`. */
  importApply: (hostId: string, body: ImportApply, idempotencyKey: string, jobId?: string) => request<{ jobId: string; serverId: string }>(hostId, 'import_apply', { id: jobId, body, idempotencyKey }),
  importJob: (hostId: string, id: string) => request<ImportJob>(hostId, 'import_job', { id }),
  importCancel: (hostId: string, id: string, idempotencyKey: string) => request<{ state: ImportState }>(hostId, 'import_cancel', { id, body: {}, idempotencyKey }),
  importResume: (hostId: string, id: string, idempotencyKey: string) => request<ImportJob>(hostId, 'import_resume', { id, body: {}, idempotencyKey }),
  importStart: (hostId: string, id: string, idempotencyKey: string) => request<ImportJob>(hostId, 'import_start', { id, body: {}, idempotencyKey }),
  importReadiness: (hostId: string, id: string) => request<ImportJob>(hostId, 'import_readiness', { id }),
  catalogueMinecraft: (hostId: string) => request<MinecraftCatalogue>(hostId, 'catalogue_minecraft'),
  catalogueSoftware: (hostId: string, minecraftVersion: string) => request<SoftwareCatalogue>(hostId, 'catalogue_software', { body: { minecraftVersion } }),
  /** Suggestions for a new server: the first free name and port, memory the machine can spare. */
  createDefaults: (hostId: string) => request<CreateDefaults>(hostId, 'create_defaults'),
  createRestoreSources: (hostId: string) => request<{ sources: RestoreSource[] }>(hostId, 'create_restore_sources'),
  createPlan: (hostId: string, body: CreatePlan, idempotencyKey: string) => request<{ jobId: string; state: ImportState }>(hostId, 'create_plan', { body, idempotencyKey }),
  createApply: (hostId: string, body: CreateApply, idempotencyKey: string, jobId?: string) => request<{ jobId: string; serverId: string }>(hostId, 'create_apply', { id: jobId, body, idempotencyKey }),
  createJob: (hostId: string, id: string) => request<CreateJob>(hostId, 'create_job', { id }),
  createCancel: (hostId: string, id: string, idempotencyKey: string) => request<{ state: ImportState }>(hostId, 'create_cancel', { id, body: {}, idempotencyKey }),
  createResume: (hostId: string, id: string, idempotencyKey: string) => request<CreateJob>(hostId, 'create_resume', { id, body: {}, idempotencyKey }),
  createStart: (hostId: string, id: string, idempotencyKey: string) => request<CreateJob>(hostId, 'create_start', { id, body: {}, idempotencyKey }),
  /**
   * Owners only: stop a server and remove it from the machine, recoverable there for 7 days.
   * `confirmName` is the server's current name exactly as typed; one key per attempt.
   */
  removeServer: (hostId: string, serverId: string, confirmName: string, idempotencyKey: string) =>
    request<ServerRemoved>(hostId, 'server_remove', { id: serverId, body: { confirmName }, idempotencyKey }),
  /** Owners only, `server-purge`: stop a server and delete it now, skipping the removed list. */
  purgeServer: (hostId: string, serverId: string, confirmName: string, keepBackups: boolean, idempotencyKey: string) =>
    request<ServerPurging>(hostId, 'server_remove', { id: serverId, body: { confirmName, permanently: true, keepBackups }, idempotencyKey }),
  /** Owners only, `removed-servers`: servers that can still be brought back, newest first. */
  removedServers: (hostId: string, cursor: string | null = null) =>
    request<{ servers: RemovedServer[]; nextCursor: string | null }>(hostId, 'servers_removed', cursor ? { body: { cursor } } : {}),
  /** Brings a removed server back, stopped. The machine picks a free name and port if its old ones are taken. */
  restoreServer: (hostId: string, serverId: string, idempotencyKey: string) =>
    request<ServerRestored>(hostId, 'server_restore', { id: serverId, body: {}, idempotencyKey }),
  /** Owners only, `server-purge`: delete a removed server for good now. */
  purgeRemovedServer: (hostId: string, serverId: string, confirmName: string, keepBackups: boolean, idempotencyKey: string) =>
    request<ServerPurging>(hostId, 'server_purge', { id: serverId, body: { confirmName, keepBackups }, idempotencyKey }),
  /** `removed-servers-v1`: remove at once, no typed name. Undo is `restoreServerV1` with the returned revision. */
  removeServerV1: (hostId: string, serverId: string, idempotencyKey: string) =>
    request<ServerRemovedV1>(hostId, 'server_remove_v1', { id: serverId, idempotencyKey }),
  /** `removed-servers-v1`: the same list, with each row's revision. */
  removedServersV1: (hostId: string, cursor: string | null = null) =>
    request<{ items: (Omit<RemovedServer, 'restoreUntil'> & { purgeAfter: string })[]; next: string | null }>(hostId, 'servers_removed_v1', cursor ? { body: { cursor } } : {})
      .then(({ items, next }) => ({ servers: items.map(({ purgeAfter, ...item }) => ({ ...item, restoreUntil: purgeAfter }) as RemovedServer), nextCursor: next })),
  /** `removed-servers-v1`: Host owners. `revision`, when given, must still be the removal's. */
  restoreServerV1: (hostId: string, serverId: string, revision: string | null, idempotencyKey: string) =>
    request<ServerRestored>(hostId, 'server_restore_v1', { id: serverId, body: {}, idempotencyKey, ...(revision ? { revision } : {}) }),
  /** `removed-servers-v1`, `host.servers.purge`: delete one removal for good. A stale revision is `stale_target`. */
  purgeRemovedServerV1: (hostId: string, serverId: string, revision: string, keepBackups: boolean, idempotencyKey: string) =>
    request<ServerPurging>(hostId, 'server_purge_v1', { id: serverId, revision, body: { keepBackups }, idempotencyKey }),
  /** `storage-cleanup-v1`: what cleaning `targets` would free now. Nothing changes. */
  storagePlan: (hostId: string, targets: StoragePlanTarget[], idempotencyKey: string) =>
    request<StoragePlan>(hostId, 'storage_plan', { body: { targets }, idempotencyKey }),
  /** `storage-cleanup-v1`: cleans exactly the reviewed plan. Anything changed since is `stale_target`. */
  applyStoragePlan: (hostId: string, planId: string, digest: string, idempotencyKey: string) =>
    request<StorageCleaned>(hostId, 'storage_plan_apply', { id: planId, revision: digest, idempotencyKey }),
  /** Owners only, `storage`: answered from the last measurement, so it is quick. */
  storage: (hostId: string) => request<HostStorage>(hostId, 'storage'),
  /** `host.view`: every ability, Host and server, with labels the machine words. */
  capabilityCatalog: (hostId: string, signal?: AbortSignal) => invokeServerRead<RoleCapabilityInfo[]>('host_capability_catalog', { hostId }, signal),
  /** `host.access.manage` or `host.memberships.manage`. */
  people: (hostId: string, signal?: AbortSignal) => invokeServerRead<HostPeople>('host_people', { hostId }, signal),
  /** Replaces every explicit Host grant the person has. */
  setPersonCapabilities: (hostId: string, accountId: string, capabilities: string[], expectedVersion: string, intentId: string) =>
    invoke<{ version: string; person: HostPerson }>('host_person_capabilities', { hostId, accountId, capabilities, expectedVersion, intentId }),
  personMemberships: (hostId: string, accountId: string, signal?: AbortSignal) => invokeServerRead<HostMemberships>('host_person_memberships', { hostId, accountId }, signal),
  /** A role id sets the person's role on that server; null clears it. */
  setPersonMembership: (hostId: string, accountId: string, serverId: string, roleId: string | null, expectedVersion: string, intentId: string) =>
    invoke<{ version: string; serverId: string; roleId: string | null }>('host_person_membership', { hostId, accountId, serverId, roleId, expectedVersion, intentId }),
  /** `host.presets.manage`. */
  rolePresets: (hostId: string, signal?: AbortSignal) => invokeServerRead<RolePresets>('host_role_presets', { hostId }, signal),
  /** Saves a copy of one server role as a preset. */
  createRolePreset: (hostId: string, serverId: string, roleId: string, defaultForNewServers: boolean | null, expectedVersion: string, intentId: string) =>
    invoke<{ version: string; preset: RolePreset }>('host_role_preset_create', { hostId, serverId, roleId, defaultForNewServers, expectedVersion, intentId }),
  updateRolePreset: (hostId: string, presetId: string, patch: RolePresetPatch, expectedVersion: string, intentId: string) =>
    invoke<{ version: string; preset: RolePreset }>('host_role_preset_update', { hostId, presetId, patch, expectedVersion, intentId }),
  /** Copies already on servers stay there. */
  deleteRolePreset: (hostId: string, presetId: string, expectedVersion: string, intentId: string) =>
    invoke<{ version: string; id: string }>('host_role_preset_delete', { hostId, presetId, expectedVersion, intentId }),
  /** Creates the preset as a role on the server, or updates the copy already there. */
  applyRolePreset: (hostId: string, presetId: string, serverId: string, expectedVersion: string, intentId: string) =>
    invoke<{ version: string; role: RoleSummary }>('host_role_preset_apply', { hostId, presetId, serverId, expectedVersion, intentId }),
  /** Asks for a fresh measurement; poll `storage` while `measuring` is true. */
  measureStorage: (hostId: string) => request<{ measuring: boolean }>(hostId, 'storage_measure', { body: {} }),
  /** Host updates (`host-updates` capability): read status, check, apply, cancel, and configure policy. */
  updateStatus: (hostId: string) => request<HostUpdateStatus>(hostId, 'update_status'),
  updateCheck: (hostId: string) => request<HostUpdateStatus>(hostId, 'update_check', { body: {} }),
  updateApply: (hostId: string) => request<HostUpdateStatus>(hostId, 'update_apply', { body: {} }),
  updateCancel: (hostId: string) => request<HostUpdateStatus>(hostId, 'update_cancel', { body: {} }),
  updatePolicy: (hostId: string, body: HostUpdatePolicyPatch) => request<HostUpdatePolicy>(hostId, 'update_policy', { body }),
};
