import { createSignal } from 'solid-js';
import { RequestCache } from '../../platform/cache/request-cache';
import { fetchPeerProject, fetchProject, fetchProjects, fetchVersionDetails, fetchVersions } from './browse-api';
import {
  projectKey,
  type ResourceProject,
  type ResourceType,
  type ResourceVersion,
  type ResourceVersionDetails,
  type SourceId,
} from './browse-model';

/**
 * Module caches for project details and version lists, shared with the project page.
 * Search hits seed the project cache (stale, so a real load still replaces them) which gives
 * the details page a name and icon before anything arrives.
 */

const minute = 60_000;
const completeProjects = new Set<string>();
const projectCache = new RequestCache<ResourceProject>({
  onEvict: key => { cells.delete(key); completeProjects.delete(key); },
  maxEntries: 200,
  staleTimeMs: 10 * minute,
  retentionMs: 60 * minute,
});
const versionsCache = new RequestCache<ResourceVersion[]>({
  onEvict: key => { cells.delete(`versions:${key}`); },
  maxEntries: 120,
  staleTimeMs: 10 * minute,
  retentionMs: 60 * minute,
});

const detailsCache = new RequestCache<ResourceVersionDetails>({
  maxEntries: 200,
  staleTimeMs: 30 * minute,
  retentionMs: 120 * minute,
});
const peerCache = new RequestCache<ResourceProject | null>({
  maxEntries: 60,
  staleTimeMs: 60 * minute,
  retentionMs: 120 * minute,
});

const versionKey = (platform: string, projectId: string, versionId: string) =>
  `${projectKey(platform, projectId)}:${versionId}`;

// Notify only readers of the entry that changed, and never on a cache hit.
const cells = new Map<string, { read: () => unknown; write: (value: unknown) => void; value: unknown }>();
function cell(key: string) {
  let found = cells.get(key);
  if (!found) {
    const [read, write] = createSignal<unknown>(undefined, { name: `browseProject:${key}` });
    found = { read, write: value => write(() => value), value: undefined };
    cells.set(key, found);
  }
  return found;
}
function landed<T>(key: string, value: T): T {
  const current = cell(key);
  if (current.value !== value) { current.value = value; current.write(value); }
  return value;
}
export const loadProject = (platform: SourceId, id: string) => {
  const key = projectKey(platform, id);
  return projectCache.read(key, () => fetchProject(platform, id)).then(value => { completeProjects.add(key); return landed(key, value); });
};
export const loadVersions = (platform: SourceId, id: string) => {
  const key = projectKey(platform, id);
  return versionsCache.read(key, () => fetchVersions(platform, id)).then(value => landed(`versions:${key}`, value));
};
export const hasCompleteProject = (platform: string, id: string) => completeProjects.has(projectKey(platform, id));
export const peekProject = (platform: string, id: string): ResourceProject | undefined => {
  const key = projectKey(platform, id); cell(key).read();
  return projectCache.peek(key)?.data;
};
export const peekVersions = (platform: string, id: string): ResourceVersion[] | undefined => {
  const key = projectKey(platform, id); cell(`versions:${key}`).read();
  return versionsCache.peek(key)?.data;
};

/** An explicit installed-content update scan. Keep slow connections usable: only two
 * catalogues at a time, deduplicated, and stop admitting work when the view leaves. */
export async function loadVersionLists(projects: readonly { provider: SourceId; projectId: string }[], current: () => boolean = () => true) {
  const pending = [...new Map(projects.map(project => [projectKey(project.provider, project.projectId), project])).values()];
  let cursor = 0, failed = 0;
  const worker = async () => {
    while (current() && cursor < pending.length) {
      const project = pending[cursor++];
      try { await loadVersions(project.provider, project.projectId); }
      catch { failed++; }
    }
  };
  await Promise.all([worker(), worker()]);
  return { failed };
}
/** Subscribes to a project entry; returns the unsubscribe. */
export const watchProject = (platform: string, id: string, listener: (project: ResourceProject | undefined) => void) =>
  projectCache.subscribe(projectKey(platform, id), (snapshot) => listener(snapshot.data));

/** Changelog and full metadata of one version; host-cached too, so a re-read is cheap. */
export const loadVersionDetails = (platform: SourceId, projectId: string, versionId: string, refresh = false) => {
  const key = versionKey(platform, projectId, versionId);
  if (refresh) detailsCache.invalidate(key);
  return detailsCache.read(key, () => fetchVersionDetails(platform, projectId, versionId, refresh));
};
export const peekVersionDetails = (platform: string, projectId: string, versionId: string) =>
  detailsCache.peek(versionKey(platform, projectId, versionId))?.data;

/** Details-page only: never call from results, seeding or hover prefetch.
 * Joins concurrent requests and caches both matches and misses in memory for one hour.
 * Host accepts persisted identity, explicit IDs or shared file SHA-1, never a name alone.
 * Errors reject (and can be retried); null means no peer was proven within the lookup budget.
 */
export const loadPeerProject = (project: ResourceProject): Promise<ResourceProject | null> => {
  if (project.source !== 'modrinth' && project.source !== 'curseforge') return Promise.resolve(null);
  return peerCache.read(projectKey(project.source, project.id), async () => {
    const peer = await fetchPeerProject(project);
    if (!peer || peer.source === project.source || !['modrinth', 'curseforge'].includes(peer.source)) return null;
    // Returning from the other listing should reuse this identity without another lookup.
    const reverseKey = projectKey(peer.source, peer.id);
    const reverse = peerCache.peek(reverseKey);
    // Do not retire an opposite-direction lookup that another details view already owns.
    if (!reverse?.hasData && !reverse?.refreshing) peerCache.seed(reverseKey, project);
    return peer;
  });
};

/** Minimal navigation identity, sharing exactly the same cache as loadPeerProject.
 * The caller must discard a late answer if the active source/id changed while awaiting it.
 */
export async function loadPeerProjectId(project: ResourceProject): Promise<Pick<ResourceProject, 'source' | 'id'> | null> {
  const peer = await loadPeerProject(project);
  return peer ? { source: peer.source, id: peer.id } : null;
}

/**
 * Projects for a dependency list: cached ones are used as they are, the rest arrive in one
 * batch request and join the cache. Ids the host could not resolve are simply absent.
 */
export async function loadProjects(platform: SourceId, ids: readonly string[]): Promise<Map<string, ResourceProject>> {
  const found = new Map<string, ResourceProject>();
  const missing: string[] = [];
  for (const id of new Set(ids)) {
    const snapshot = projectCache.peek(projectKey(platform, id));
    if (snapshot?.hasData) found.set(id, snapshot.data!);
    else missing.push(id);
  }
  if (missing.length) {
    for (const project of await fetchProjects(platform, missing)) {
      // Batch responses can be summaries. Never replace a full entry or retire its in-flight load.
      const key = projectKey(platform, project.id);
      const cached = projectCache.peek(key);
      if (!cached?.hasData && !cached?.refreshing) projectCache.seed(key, project, false);
      landed(key, projectCache.peek(key)?.data);
      found.set(project.id, project);
      // Slug lookups answer with the canonical id; keep the requested key too.
      const asked = missing.find((id) => id.toLowerCase() === project.id.toLowerCase());
      if (asked) found.set(asked, project);
    }

  }
  return found;
}

/* ---- Which build a page is for ---- */

const typeHints = new Map<string, ResourceType>();
/**
 * Remembers which type a project is being opened as: the Browse tab of its card, or the kind of
 * an installed row. A project with several builds (a mod that also ships a datapack) shows and
 * installs as that type; without a hint the provider's own type stands.
 */
export function openProjectAs(platform: string, id: string, type: ResourceType) {
  typeHints.set(projectKey(platform, id), type);
}
export const projectTypeHint = (platform: string, id: string) => typeHints.get(projectKey(platform, id));

/** Hits are partial (no description), so seed them as stale: details still load in full. */
export function seedProjects(hits: readonly ResourceProject[]) {
  for (const hit of hits) {
    const key = projectKey(hit.source, hit.id);
    const snapshot = projectCache.peek(key);
    if (!snapshot?.hasData && !snapshot?.refreshing) { projectCache.seed(key, hit, false); landed(key, projectCache.peek(key)?.data); }
  }

}

/* ---- Hover prefetch: at most 2 in flight, at most 6 waiting (the oldest is dropped) ---- */

const maxInFlight = 2;
const maxQueued = 6;
let inFlight = 0;
const prefetching = new Set<string>();
const queue: { platform: SourceId; id: string }[] = [];

function pump() {
  while (inFlight < maxInFlight && queue.length) {
    const next = queue.shift()!;
    const key = projectKey(next.platform, next.id);
    if (projectCache.isFresh(key) && versionsCache.isFresh(key)) continue;
    prefetching.add(key);
    inFlight++;
    void Promise.allSettled([loadProject(next.platform, next.id), loadVersions(next.platform, next.id)]).then(() => {
      inFlight--;
      prefetching.delete(key);
      pump();
    });
  }
}

export function prefetchProject(platform: SourceId, id: string) {
  const key = projectKey(platform, id);
  if (prefetching.has(key) || (projectCache.isFresh(key) && versionsCache.isFresh(key))
    || queue.some((item) => projectKey(item.platform, item.id) === key)) return;
  queue.push({ platform, id });
  while (queue.length > maxQueued) queue.shift();
  pump();
}

/* ---- Version details prefetch (hovered rows): the same small queue ---- */

const detailQueue: { platform: SourceId; projectId: string; versionId: string }[] = [];
let detailsInFlight = 0;

function pumpDetails() {
  while (detailsInFlight < maxInFlight && detailQueue.length) {
    const next = detailQueue.shift()!;
    if (detailsCache.peek(versionKey(next.platform, next.projectId, next.versionId))?.hasData) continue;
    detailsInFlight++;
    void loadVersionDetails(next.platform, next.projectId, next.versionId)
      .catch(() => undefined)
      .finally(() => {
        detailsInFlight--;
        pumpDetails();
      });
  }
}

export function prefetchVersionDetails(platform: SourceId, projectId: string, versionId: string) {
  const key = versionKey(platform, projectId, versionId);
  if (detailsCache.peek(key)?.hasData) return;
  if (detailQueue.some((item) => versionKey(item.platform, item.projectId, item.versionId) === key)) return;
  detailQueue.push({ platform, projectId, versionId });
  while (detailQueue.length > maxQueued) detailQueue.shift();
  pumpDetails();
}
