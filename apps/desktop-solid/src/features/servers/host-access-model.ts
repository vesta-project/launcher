// Host access rules as the Host page shows them. The machine checks every write; these only
// decide what to offer, disable or explain.
import type { MessageId } from '../../localization/messages';
import { errorMessage, toServerError } from './errors';
import type { HostPerson } from './native-hosts';
import type { RoleCapabilityInfo } from './native-manage';
import { roleFailure } from './roles-model';

const OWNER_ROLES: ReadonlySet<string> = new Set(['primary_owner', 'owner']);
export const isHostOwner = (person: Pick<HostPerson, 'role'> | { role?: string | null } | null | undefined) => OWNER_ROLES.has(person?.role ?? '');

/** Owners first (the first owner on top), then everyone else by name; unnamed accounts last. */
export function orderPeople(people: readonly HostPerson[]): HostPerson[] {
  const rank = (person: HostPerson) => (person.role === 'primary_owner' ? 0 : isHostOwner(person) ? 1 : 2);
  return [...people].sort((a, b) => rank(a) - rank(b) || (a.name ?? '￿').localeCompare(b.name ?? '￿'));
}

/**
 * Why a Host ability can't be given from here, or null. Owner-only abilities never move. A
 * delegated manager gives only what they hold themselves.
 */
export function hostAbilityBlock(item: Pick<RoleCapabilityInfo, 'id' | 'delegable'>, callerOwner: boolean, holds: (ability: string) => boolean): MessageId | null {
  if (!item.delegable) return 'host-access.not-delegable';
  return callerOwner || holds(item.id) ? null : 'host-access.not-yours';
}

/** Which Host pages the signed-in account may open: people, presets, or neither. */
export function hostAccessViews(owner: boolean, abilities: readonly string[]) {
  const has = (ability: string) => owner || abilities.includes(ability);
  return {
    people: has('host.access.manage') || has('host.memberships.manage'),
    abilities: has('host.access.manage'),
    memberships: has('host.memberships.manage'),
    presets: has('host.presets.manage'),
    defaults: owner,
  };
}

/** A failed Host access write, in words. */
export function hostAccessFailure(reason: unknown): MessageId {
  const error = toServerError(reason);
  const kind = roleFailure(error);
  return kind === 'changed' ? 'host-access.changed' : kind === 'too-high' ? 'host-access.too-high' : errorMessage(error);
}
