import { createSignal, untrack } from 'solid-js';
import { invoke } from '@tauri-apps/api/core';
import { worldsFor } from '../../features/instances/details';
import type { NativeWorld } from '../../features/instances/native-details-model';
import { installResource } from '../../features/browse/browse-api';
import { loadVersions } from '../../features/browse/browse-projects';
import {
  hasDownloadableArtifact,
  selectInstallVersion,
  type InstallTarget,
  type ResourceProject,
  type ResourceType,
  type ResourceVersion,
} from '../../features/browse/browse-model';
import {
  gameVersion,
  installInto,
  loader,
  serverTarget,
  serverTargetId,
  serverDestinationHint,
  setNotice,
  type InstallOutcome,
} from '../../features/browse/browse-store';
import { installIntoNewInstance } from '../../features/browse/new-instance-install';
import { nativeInstances } from '../../features/instances/native-service';
import { t } from '../../localization';
import { openInstallSource } from '../create/install-navigation';
import { openExternal } from '../../features/links/external-links';
import { canTargetInstance } from '../../features/browse/install-targets';
import { clearModpackPick, offerModpack } from '../../features/servers/modpack-handoff';
import { modpackPath, serverModpackPath } from '../../features/servers/modpack-area-model';
import { visibleSections } from '../../features/servers/shell-model';
import { serverSnapshot, serversLoaded } from '../../features/servers/store';
import { navigate } from '../../app/router';

/** The project waiting for an instance choice; the picker dialog is open while this is set. */
const [pickerProject, setPickerProject] = createSignal<ResourceProject | undefined>(undefined, {
  name: 'browsePickerProject',
});
/** Set when the picker is installing one specific version (a version page) rather than the best match. */
const [pickerVersion, setPickerVersion] = createSignal<ResourceVersion | undefined>(undefined, {
  name: 'browsePickerVersion',
});
export { pickerProject, pickerVersion };
export function closePicker(): void {
  setPickerProject(undefined);
  setPickerVersion(undefined);
}
/** The picker for a server listing: instances that can join it, plus a new one. */
export function openServerPicker(project: ResourceProject): void {
  setPickerVersion(undefined);
  setPickerProject(project);
}

/** Opens a provider page in the system browser, after the shared "leaving the launcher" check. */
export { openExternal };

const rank = { release: 0, beta: 1, alpha: 2 } as const;

/** The pack release handed to the create flow: the newest match for the filters, else the newest release. */
function packRelease(versions: readonly ResourceVersion[], minecraft: string | null, packLoader: string | null) {
  const filtered = packLoader ? versions.filter((version) => version.loaders.some((id) => id.toLowerCase() === packLoader)) : versions;
  const match = minecraft
    ? selectInstallVersion(filtered, { minecraftVersion: minecraft, modloader: packLoader || 'vanilla' }, 'modpack')
        ?.version
    : undefined;
  if (match) return match;
  return [...(!minecraft && filtered.length ? filtered : versions)].sort(
    (a, b) =>
      rank[a.release_type] - rank[b.release_type] ||
      String(b.published_at ?? '').localeCompare(String(a.published_at ?? '')),
  )[0];
}

export function openLocalPackInstall(
  project: ResourceProject,
  pinned?: ResourceVersion,
  filters = { minecraft: gameVersion(), loader: loader() },
) {
  // Capture the choice now; later filter changes must not change the requested release.
  const { minecraft, loader: packLoader } = filters;
  openInstallSource(async () => {
    const release = pinned ?? packRelease(await loadVersions(project.source, project.id), minecraft, packLoader);
    const url = release
      ? hasDownloadableArtifact(release)
        ? release.download_url || release.files?.[0]?.url
        : undefined
      : undefined;
    if (!release || !url) throw new Error(t('install.release-unavailable'));
    // Preserve provider identity and exact release; no archive download before confirmation.
    return { kind: 'url', value: url, online: { project, release } };
  });
}

/**
 * A modpack chosen for a server target. The server's Modpack area takes it from here: use it as
 * the server's modpack (a provider pointer, nothing hosted) and/or install it on the server
 * through the reviewed `packInstallPlan`/`packInstallApply` flow.
 *
 * Server installs open Software. Client-pack installs open the Modpack tab.
 */
export function installModpackOnServer(
  project: ResourceProject,
  server: { id: string; name: string },
  pinned?: ResourceVersion,
): void {
  if (project.source !== 'modrinth' && project.source !== 'curseforge') return;
  const target = untrack(serverTarget);
  const forClient = untrack(serverDestinationHint) === 'modpack';
  if (!target || target.id !== server.id || !(forClient ? target.canEditPack : target.canInstallModpack)) {
    setNotice({ tone: 'danger', text: t('server-pack.link-no-permission') });
    return;
  }
  // Avoid encoding the id: server routes match the store key as-is (same as serverModpackPath).
  const path = forClient ? modpackPath(server.id, 'overview') : serverModpackPath(server.id);
  const snapshot = untrack(() => serverSnapshot(server.id));
  if (untrack(serversLoaded) && !snapshot) {
    clearModpackPick(server.id);
    setNotice({ tone: 'danger', text: t('servers.not-found') });
    return;
  }
  // Older hosts may lack Settings → Software; do not keep a pick the UI cannot open.
  if (!forClient && snapshot && !visibleSections(snapshot).some((section) => section.id === 'software')) {
    clearModpackPick(server.id);
    setNotice({ tone: 'warning', text: t('servers.error.unsupported') });
    return;
  }
  if (!navigate(path)) return;
  offerModpack({
    destination: forClient ? 'modpack' : 'server',
    serverId: server.id,
    provider: project.source,
    projectId: project.id,
    versionId: pinned?.id ?? null,
    name: project.name,
    iconUrl: project.icon_url,
  });
}

export function reportOutcome(project: ResourceProject, instanceName: string, outcome: InstallOutcome) {
  switch (outcome.kind) {
    case 'started':
      setNotice({ tone: 'success', text: t('browse.install-started', { name: project.name, title: instanceName }) });
      break;
    case 'no-version':
      setNotice({ tone: 'warning', text: t('browse.no-version', { name: project.name, title: instanceName }) });
      break;
    case 'external':
      setNotice({ tone: 'neutral', text: t('browse.external-download', { name: project.name }) });
      void openExternal(project.web_url);
      break;
    default:
      setNotice({ tone: 'danger', text: t('browse.install-failed', { message: outcome.message }) });
  }
}

/**
 * The Install action dispatches to the target, picker, pack flow or World chooser. `pinned`
 * installs that exact version (a version page); otherwise the best match for the target is used.
 */
export async function runInstall(
  project: ResourceProject,
  kind: ResourceType,
  target: ({ id: string; name: string } & InstallTarget) | undefined,
  pinned?: ResourceVersion,
) {
  // A server listing's pack version is set by its owner: joining picks an instance instead.
  if (kind === 'server') return openServerPicker(project);
  if (kind === 'modpack') {
    const server = untrack(serverTargetId);
    if (!server) return openLocalPackInstall(project, pinned);
    return installModpackOnServer(project, { id: server, name: untrack(serverTarget)?.name ?? server }, pinned);
  }
  if (!target || !canTargetInstance({ ...project, resource_type: kind })) {
    setPickerVersion(pinned);
    // The picker checks targets for the type being installed, not the provider's first type.
    setPickerProject(project.resource_type === kind ? project : { ...project, resource_type: kind });
    return;
  }
  if (kind === 'datapack') return chooseWorld(project, target, pinned);
  reportOutcome(project, target.name, await installInto(project, target, kind, pinned));
}

/** Installs into an instance chosen in the picker. */
export async function installFromPicker(
  project: ResourceProject,
  kind: ResourceType,
  instance: { id: string; name: string } & InstallTarget,
) {
  if (!canTargetInstance({ ...project, resource_type: kind })) return;
  const pinned = untrack(pickerVersion);
  closePicker();
  if (kind === 'datapack') return chooseWorld(project, instance, pinned);
  reportOutcome(project, instance.name, await installInto(project, instance, kind, pinned));
}

/**
 * The picker's footer action: a new instance made for this project, seeded from the filters,
 * or from the pinned version's newest Minecraft version and first loader.
 */
export function installIntoNew(project: ResourceProject, kind: ResourceType) {
  if (!canTargetInstance({ ...project, resource_type: kind })) return;
  const pinned = untrack(pickerVersion);
  closePicker();
  return installIntoNewInstance(project, kind, pinned
    ? { version: pinned }
    : { minecraftVersion: gameVersion() ?? undefined, loader: loader() ?? undefined });
}

export type WorldOption = { id: string; name: string; icon?: string; detail?: string };
type WorldChoice = {
  project: ResourceProject;
  instance: { id: string; name: string };
  /** A specific version to install instead of the best match for the world. */
  version?: ResourceVersion;
  worlds?: WorldOption[];
  confirmation?: { world: WorldOption; version: ResourceVersion };
  error?: string;
};
const [worldChoice, setWorldChoice] = createSignal<WorldChoice | undefined>(undefined, { name: 'browseWorldChoice' });
export { worldChoice };
let worldRequest = 0;
let worldTarget: ({ id: string; name: string } & InstallTarget) | undefined;
let worldVersions = new Map<string, string | undefined>();
let installingWorld = false;
export function closeWorldChoice(): void {
  worldRequest++;
  worldTarget = undefined;
  worldVersions = new Map();
  setWorldChoice(undefined);
}

async function chooseWorld(
  project: ResourceProject,
  instance: { id: string; name: string } & InstallTarget,
  version?: ResourceVersion,
): Promise<void> {
  const request = ++worldRequest;
  worldTarget = instance;
  worldVersions = new Map();
  const base = { project, instance: { id: instance.id, name: instance.name }, ...(version ? { version } : {}) };
  setWorldChoice(base);
  try {
    let worlds: WorldOption[];
    const versions = new Map<string, string | undefined>();
    if (nativeInstances) {
      const rows = await invoke<NativeWorld[]>('list_instance_worlds', { instanceId: Number(instance.id), forceRefresh: true });
      worlds = rows.filter((row) => !row.running).map((row) => {
        versions.set(row.ref.directoryName, row.gameVersion ?? undefined);
        return { id: row.ref.directoryName, name: row.displayName, icon: row.iconDataUrl ?? undefined, detail: row.gameVersion ?? undefined };
      });
    } else {
      worlds = worldsFor(instance.id).filter((world) => !world.running).map((world) => {
        versions.set(world.id, world.gameVersion);
        return { id: world.id, name: world.name, icon: world.image, detail: world.gameVersion };
      });
    }
    if (request !== worldRequest) return;
    worldVersions = versions;
    setWorldChoice({ ...base, worlds });
  } catch (reason) {
    if (request !== worldRequest) return;
    setWorldChoice({ ...base, error: t('browse.world-load-failed', { message: String(reason) }) });
  }
}

/** Only accept a world from the current choice, including its opaque directory identity. */
export async function installIntoWorld(world: WorldOption): Promise<void> {
  await installWorldVersion(world);
}

export function cancelWorldCompatibility(): void {
  setWorldChoice((choice) => choice && { ...choice, confirmation: undefined });
}

export async function confirmWorldCompatibility(): Promise<void> {
  const confirmation = untrack(worldChoice)?.confirmation;
  if (confirmation) await installWorldVersion(confirmation.world, confirmation.version);
}

async function installWorldVersion(world: WorldOption, acknowledgedVersion?: ResourceVersion): Promise<void> {
  const choice = untrack(worldChoice);
  const target = worldTarget;
  if (installingWorld || !choice || !target || !choice.worlds?.some((option) => option.id === world.id)) return;
  const request = worldRequest;
  const game = worldVersions.get(world.id);
  let needsConfirmation = false;
  installingWorld = true;
  try {
    const pinned = acknowledgedVersion ?? choice.version;
    const selected = pinned
      ? { version: pinned }
      : selectInstallVersion(
          await loadVersions(choice.project.source, choice.project.id),
          { ...target, minecraftVersion: game || target.minecraftVersion },
          'datapack',
          choice.project.source,
        );
    if (request !== worldRequest) return;
    if (!selected) reportOutcome(choice.project, world.name, { kind: 'no-version' });
    else if (!hasDownloadableArtifact(selected.version)) reportOutcome(choice.project, world.name, { kind: 'external' });
    else {
      const normalize = (version: string) => version.trim().replace(/\.0$/, '');
      const exactMatch = !!game && selected.version.game_versions.some((version) => normalize(version) === normalize(game));
      if (!exactMatch && !acknowledgedVersion) {
        needsConfirmation = true;
        setWorldChoice({ ...choice, confirmation: { world, version: selected.version } });
        return;
      }
      await installResource({ instanceId: target.id, project: choice.project, version: selected.version, type: 'datapack',
        world: { instanceId: Number(target.id), directoryName: world.id }, compatibilityAcknowledged: !!acknowledgedVersion });
      reportOutcome(choice.project, world.name, { kind: 'started' });
    }
  } catch (reason) {
    setNotice({ tone: 'danger', text: t('browse.install-failed', { message: String(reason) }) });
  } finally {
    installingWorld = false;
    if (!needsConfirmation && request === worldRequest) closeWorldChoice();
  }
}
