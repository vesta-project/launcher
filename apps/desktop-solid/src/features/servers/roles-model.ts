// Roles and per-person exceptions, as the Access tab shows them. The catalog (labels, groups,
// descriptions) always comes from the server; nothing here names a capability itself.
import type { RoleCapabilityInfo, RoleDraft, RoleOverride, RoleSummary, ServerUser } from './native-manage';

/** Custom ranks the server accepts. Built-ins sit at fixed ranks around them. */
export const CUSTOM_RANK: readonly [number, number] = [1, 79];
export const ROLE_NAME_MAX = 64;

export interface CapabilityGroup { name: string; items: RoleCapabilityInfo[] }

/** Catalog rows by group, in the order the server lists them. */
export function groupCatalog(catalog: readonly RoleCapabilityInfo[]): CapabilityGroup[] {
  const groups = new Map<string, RoleCapabilityInfo[]>();
  for (const item of catalog) groups.set(item.group, [...(groups.get(item.group) ?? []), item]);
  return [...groups].map(([name, items]) => ({ name, items }));
}

/**
 * Why a capability can't be granted from here, or null when it can. `not-delegable` is the
 * server's own rule; `not-yours` means the person editing doesn't hold it themselves.
 */
export type GrantBlock = 'not-delegable' | 'not-yours' | null;
export const grantBlock = (item: Pick<RoleCapabilityInfo, 'id' | 'delegable'>, holds: (capability: string) => boolean): GrantBlock =>
  !item.delegable ? 'not-delegable' : !holds(item.id) ? 'not-yours' : null;

export type GroupState = 'all' | 'some' | 'none';
export function groupState(items: readonly Pick<RoleCapabilityInfo, 'id'>[], selected: ReadonlySet<string>): GroupState {
  const count = items.filter((item) => selected.has(item.id)).length;
  return count === 0 ? 'none' : count === items.length ? 'all' : 'some';
}

/**
 * Select or clear a whole group. Only rows that can be changed move; a blocked row keeps
 * whatever it already had, so the server never sees a grant it would refuse.
 */
export function toggleGroup(items: readonly Pick<RoleCapabilityInfo, 'id'>[], selected: ReadonlySet<string>, on: boolean, editable: (id: string) => boolean): Set<string> {
  const next = new Set(selected);
  for (const item of items) {
    if (!editable(item.id)) continue;
    if (on) next.add(item.id); else next.delete(item.id);
  }
  return next;
}

/** The group checkbox turns on unless every changeable row is already on. */
export function groupToggleTarget(items: readonly Pick<RoleCapabilityInfo, 'id'>[], selected: ReadonlySet<string>, editable: (id: string) => boolean): boolean {
  const changeable = items.filter((item) => editable(item.id));
  return !changeable.every((item) => selected.has(item.id));
}

/** Highest rank first; equal ranks keep built-ins above custom ones, then by name. */
export const sortRoles = (roles: readonly RoleSummary[]) =>
  [...roles].sort((a, b) => b.rank - a.rank || Number(b.builtin) - Number(a.builtin) || a.name.localeCompare(b.name));

/** How many people hold the role. */
export const roleUsage = (users: readonly Pick<ServerUser, 'roles'>[], roleId: string) =>
  users.filter((user) => user.roles.some((entry) => entry.role.id === roleId)).length;

/**
 * Where a custom role can sit, as places between neighbouring roles instead of a number.
 * `ceiling` is the editor's own rank: a role must stay below it. Each choice carries the rank
 * to save, the role just above (null at the top) and the role just below (null at the bottom).
 */
export interface RankChoice { rank: number; above: string | null; below: string | null }
export function rankChoices(roles: readonly RoleSummary[], editingId: string | null, ceiling: number, current?: number): RankChoice[] {
  const top = Math.min(CUSTOM_RANK[1], ceiling - 1);
  if (top < CUSTOM_RANK[0]) return [];
  const others = sortRoles(roles.filter((role) => role.id !== editingId));
  // Places are the gaps between distinct ranks, from just under the ceiling down to rank 1.
  const ranks = [...new Set(others.map((role) => role.rank))];
  const bounds = [Number.POSITIVE_INFINITY, ...ranks, 0];
  const choices: RankChoice[] = [];
  for (let index = 0; index < bounds.length - 1; index++) {
    const high = Math.min(bounds[index]! - 1, top);
    const low = Math.max(bounds[index + 1]! + 1, CUSTOM_RANK[0]);
    if (high < low) continue;
    const above = others.find((role) => role.rank === bounds[index]);
    const below = others.find((role) => role.rank === bounds[index + 1]);
    // A role already in this place keeps its exact rank, so opening the editor changes nothing.
    const rank = current !== undefined && current >= low && current <= high ? current : Math.floor((high + low) / 2);
    choices.push({ rank, above: above?.name ?? null, below: below?.name ?? null });
  }
  return choices;
}

/** The choice that matches a rank, or the nearest place below it. */
export function rankChoiceFor(choices: readonly RankChoice[], rank: number): RankChoice | undefined {
  return choices.find((choice) => choice.rank === rank)
    ?? choices.find((choice) => choice.rank < rank)
    ?? choices.at(-1);
}

export type RoleProblem = 'name-empty' | 'name-long' | 'name-taken' | 'no-place';
export function roleProblems(draft: Pick<RoleDraft, 'name' | 'rank'>, roles: readonly RoleSummary[], editingId: string | null): RoleProblem[] {
  const problems: RoleProblem[] = [];
  const name = draft.name.trim();
  if (!name) problems.push('name-empty');
  else if ([...name].length > ROLE_NAME_MAX) problems.push('name-long');
  else if (roles.some((role) => role.id !== editingId && role.name.trim().toLowerCase() === name.toLowerCase())) problems.push('name-taken');
  if (!Number.isInteger(draft.rank) || draft.rank < CUSTOM_RANK[0] || draft.rank > CUSTOM_RANK[1]) problems.push('no-place');
  return problems;
}

/** "Moderator copy", then "Moderator copy 2" and so on, never taking a name in use. */
export function copyName(source: string, roles: readonly Pick<RoleSummary, 'name'>[], word = 'copy'): string {
  const taken = new Set(roles.map((role) => role.name.trim().toLowerCase()));
  const base = `${source} ${word}`.slice(0, ROLE_NAME_MAX);
  if (!taken.has(base.toLowerCase())) return base;
  for (let count = 2; ; count++) {
    const name = `${base} ${count}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

/**
 * A new custom role started from another one: its grants that can be given from here, placed
 * just below the source (or as high as the editor may go).
 */
export function duplicateDraft(source: RoleSummary, roles: readonly RoleSummary[], ceiling: number, grantable: (id: string) => boolean, word?: string): RoleDraft {
  const choices = rankChoices(roles, null, ceiling);
  const place = choices.find((choice) => choice.rank < source.rank) ?? choices.at(-1);
  return {
    name: copyName(source.name, roles, word),
    rank: place?.rank ?? CUSTOM_RANK[0],
    capabilities: source.capabilities.filter((grant) => grantable(grant.capability)).map((grant) => ({ capability: grant.capability, scope: '*' })),
  };
}

export const grantSet = (role: Pick<RoleSummary, 'capabilities'> | null | undefined) => new Set(role?.capabilities.map((grant) => grant.capability) ?? []);
export const draftGrants = (selected: ReadonlySet<string>, catalog: readonly RoleCapabilityInfo[]): RoleDraft['capabilities'] => {
  const order = new Map(catalog.map((item, index) => [item.id, index]));
  return [...selected].sort((a, b) => (order.get(a) ?? 1e6) - (order.get(b) ?? 1e6) || a.localeCompare(b)).map((capability) => ({ capability, scope: '*' }));
};

/** What the edit would send, or null when nothing changed. */
export function rolePatch(role: RoleSummary, draft: RoleDraft): Partial<RoleDraft> | null {
  const patch: Partial<RoleDraft> = {};
  if (draft.name.trim() !== role.name) patch.name = draft.name.trim();
  if (draft.rank !== role.rank) patch.rank = draft.rank;
  const before = [...grantSet(role)].sort().join();
  const after = draft.capabilities.map((grant) => grant.capability).sort().join();
  if (before !== after) patch.capabilities = draft.capabilities;
  return Object.keys(patch).length ? patch : null;
}

/** Count names and individual abilities that differ from the saved role. */
export function roleEditCount(role: RoleSummary, draft: RoleDraft): number {
  const saved = grantSet(role);
  const next = new Set(draft.capabilities.map((grant) => grant.capability));
  return Number(draft.name.trim() !== role.name)
    + [...saved].filter((ability) => !next.has(ability)).length
    + [...next].filter((ability) => !saved.has(ability)).length;
}

// --------------------------------------------------------------- exceptions

export type Effect = RoleOverride['effect'];

/** Set, change or (with null) remove one exception, keeping the others in catalog order. */
export function setOverride(overrides: readonly RoleOverride[], capability: string, effect: Effect | null): RoleOverride[] {
  const rest = overrides.filter((entry) => entry.capability !== capability);
  return effect ? [...rest, { capability, effect }] : rest;
}

export const overrideFor = (overrides: readonly RoleOverride[], capability: string): Effect | null =>
  overrides.find((entry) => entry.capability === capability)?.effect ?? null;

export const sameOverrides = (a: readonly RoleOverride[], b: readonly RoleOverride[]) => {
  const key = (list: readonly RoleOverride[]) => list.map((entry) => `${entry.capability}=${entry.effect}`).sort().join();
  return key(a) === key(b);
};

/**
 * Whether the person ends up with a capability: an exception that denies always wins, an
 * allow adds it, otherwise their role decides.
 */
export function effectiveGrant(role: Pick<RoleSummary, 'capabilities'> | null | undefined, overrides: readonly RoleOverride[], capability: string): boolean {
  const effect = overrideFor(overrides, capability);
  if (effect === 'deny') return false;
  if (effect === 'allow') return true;
  return grantSet(role).has(capability);
}

/** Exceptions grouped like the role editor, only the groups that hold one. */
export function exceptionGroups(catalog: readonly RoleCapabilityInfo[], overrides: readonly RoleOverride[]): CapabilityGroup[] {
  const used = new Set(overrides.map((entry) => entry.capability));
  const known = groupCatalog(catalog.filter((item) => used.has(item.id)));
  // An exception for a capability this launcher's catalog doesn't list still shows, by its id.
  const unknown = overrides.filter((entry) => !catalog.some((item) => item.id === entry.capability))
    .map((entry): RoleCapabilityInfo => ({ id: entry.capability, label: entry.capability, description: '', group: '', delegable: true }));
  return unknown.length ? [...known, { name: '', items: unknown }] : known;
}

// ------------------------------------------------------------------- errors

/** The server's fixed reasons for role writes, as what the screen should do about them. */
export type RoleFailure = 'changed' | 'in-use' | 'too-high' | 'other';
export function roleFailure(error: { code?: string; reason?: string | null } | null | undefined): RoleFailure {
  if (!error) return 'other';
  if (error.code === 'stale_target' || error.reason === 'precondition_failed') return 'changed';
  if (error.reason === 'role_in_use') return 'in-use';
  if (error.reason === 'management_forbidden' || error.code === 'forbidden') return 'too-high';
  return 'other';
}

// ------------------------------------------------------------- server layer

/**
 * Abilities a server role can hold. The catalog is shared with the Host; Host-wide abilities
 * live on the Host page. Older servers don't say a layer, and all of theirs are server ones.
 */
export const serverCatalog = (catalog: readonly RoleCapabilityInfo[]) => catalog.filter((item) => (item.layer ?? 'server') === 'server');
export const hostCatalog = (catalog: readonly RoleCapabilityInfo[]) => catalog.filter((item) => item.layer === 'host');

/** Owner and Administrator always sit on top and never move or change. */
export const PINNED_ROLES: ReadonlySet<string> = new Set(['owner', 'administrator']);
/**
 * Whether the server lets anyone change this role. Older servers don't say, and there only
 * custom roles can change.
 */
export const roleEditable = (role: Pick<RoleSummary, 'id' | 'builtin' | 'editable'>) =>
  !PINNED_ROLES.has(role.id) && (role.editable ?? !role.builtin);

/** Pinned roles first, then everything else by rank, like the server orders them. */
export const orderRoles = (roles: readonly RoleSummary[]) => {
  const sorted = sortRoles(roles);
  return [...sorted.filter((role) => PINNED_ROLES.has(role.id)), ...sorted.filter((role) => !PINNED_ROLES.has(role.id))];
};

// ------------------------------------------------------------------ ranking

export type PlaceRefusal = 'locked' | 'too-high' | 'pinned' | 'no-room';
export type RoleRankChange = { id: string; rank: number };

export function applyRoleRanks(roles: readonly RoleSummary[], changes: readonly RoleRankChange[]): RoleSummary[] {
  const ranks = new Map(changes.map(({ id, rank }) => [id, rank]));
  return roles.map((role) => {
    const rank = ranks.get(role.id);
    return rank === undefined || rank === role.rank ? role : { ...role, rank };
  });
}

/** Returning to the saved order clears the draft even if the proposed ranks differ. */
export function pendingRoleOrder(saved: readonly RoleSummary[], proposed: readonly RoleSummary[]): RoleRankChange[] {
  const previous = orderRoles(saved);
  const next = orderRoles(proposed);
  if (next.every((role, index) => role.id === previous[index]?.id)) return [];
  const ranks = new Map(saved.map(({ id, rank }) => [id, rank]));
  return next.filter(({ id, rank }) => ranks.get(id) !== rank).map(({ id, rank }) => ({ id, rank }));
}

export type Placement = { ok: true; changes: RoleRankChange[] } | { ok: false; reason: PlaceRefusal };

/**
 * Moving one role to a place in the list. `index` is where it lands among the other roles,
 * top first. Roles you can't change keep their rank; roles you can change may be spaced out
 * when there's no free rank in between, so the list order is always what you dropped.
 * `ceiling` is your own rank: everything you move stays below it.
 */
export function placeRole(roles: readonly RoleSummary[], id: string, index: number, ceiling: number): Placement {
  const moving = roles.find((role) => role.id === id);
  if (!moving || !roleEditable(moving) || moving.rank >= ceiling) return { ok: false, reason: 'locked' };
  const original = orderRoles(roles);
  if (original[index]?.id === id) return { ok: true, changes: [] };
  const others = original.filter((role) => role.id !== id);
  const pinned = others.filter((role) => PINNED_ROLES.has(role.id)).length;
  if (index < pinned) return { ok: false, reason: 'pinned' };
  const order = [...others.slice(0, index), moving, ...others.slice(index)];
  const top = Math.min(CUSTOM_RANK[1], ceiling - 1);
  const movable = (role: RoleSummary) => roleEditable(role) && role.rank < ceiling;
  // A role at or above your own rank can't end up below the one you move.
  if (order.slice(index + 1).some((role) => role.rank >= ceiling && !PINNED_ROLES.has(role.id))) return { ok: false, reason: 'too-high' };
  const above = order[index - 1];
  const upper = Math.min(top + 1, above ? above.rank : Number.POSITIVE_INFINITY);
  const below = order[index + 1];
  const lower = Math.max(CUSTOM_RANK[0] - 1, below ? below.rank : 0);
  // Is it already in place?
  if (moving.rank < upper && moving.rank > lower) return { ok: true, changes: [] };
  if (upper - lower > 1) return { ok: true, changes: [{ id, rank: Math.floor((upper + lower) / 2) }] };
  // No free rank: space out the fewest movable neighbours that make room, between fixed ones.
  let start = index, end = index;
  const bounds = () => ({
    high: Math.min(top + 1, start > 0 ? order[start - 1]!.rank : Number.POSITIVE_INFINITY),
    low: Math.max(CUSTOM_RANK[0] - 1, end < order.length - 1 ? order[end + 1]!.rank : 0),
  });
  for (let step = 0; ; step++) {
    const { high, low } = bounds();
    if (high - low - 1 >= end - start + 1) break;
    const down = end < order.length - 1 && movable(order[end + 1]!);
    const up = start > pinned && movable(order[start - 1]!);
    if (!down && !up) return { ok: false, reason: 'no-room' };
    if (down && (step % 2 === 0 || !up)) end++; else start--;
  }
  const { high, low } = bounds();
  const run = order.slice(start, end + 1);
  const changes = run.map((role, position) => ({ id: role.id, rank: high - Math.round(((position + 1) * (high - low)) / (run.length + 1)) }))
    .filter((change) => roles.find((role) => role.id === change.id)!.rank !== change.rank);
  return { ok: true, changes };
}

/** One step up or down the list, for the keyboard. */
export function nudgeRole(roles: readonly RoleSummary[], id: string, delta: -1 | 1, ceiling: number): Placement {
  const others = orderRoles(roles.filter((role) => role.id !== id));
  const current = orderRoles(roles).findIndex((role) => role.id === id);
  if (current < 0) return { ok: false, reason: 'locked' };
  const target = current + delta;
  if (target < 0 || target > others.length) return { ok: false, reason: delta < 0 ? 'too-high' : 'no-room' };
  return placeRole(roles, id, target, ceiling);
}
