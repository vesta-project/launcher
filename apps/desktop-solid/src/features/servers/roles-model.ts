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
