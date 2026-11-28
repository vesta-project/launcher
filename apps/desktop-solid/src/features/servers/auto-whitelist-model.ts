// Auto whitelist by role: which roles can be picked and how the choice reads on its button.
import type { RoleSummary } from './native-manage';
import { roleLabel } from './model';

/** Public covers everyone, so whitelisting it would open the whitelist to anyone. */
const NOT_OFFERED = new Set(['public']);

/** Roles to offer, highest rank first. A saved role missing from the list stays visible so it can be cleared. */
export function autoWhitelistChoices(roles: readonly RoleSummary[], saved: readonly string[]): { id: string; name: string }[] {
  const offered = [...roles]
    .filter((role) => !NOT_OFFERED.has(role.id))
    .sort((a, b) => b.rank - a.rank || a.name.localeCompare(b.name))
    .map((role) => ({ id: role.id, name: role.name }));
  if (!roles.length) return offered;
  const known = new Set(offered.map((role) => role.id));
  return [...offered, ...saved.filter((id) => !known.has(id)).map((id) => ({ id, name: id === '*' ? 'All roles' : roleLabel(id) }))];
}

/** "Owner", "Owner, Administrator", or "Owner, Administrator +2" for longer lists; null when none. */
export function autoWhitelistSummary(names: readonly string[]): string | null {
  if (!names.length) return null;
  if (names.length <= 2) return names.join(', ');
  return `${names.slice(0, 2).join(', ')} +${names.length - 2}`;
}

export const sameRoleSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((role) => b.includes(role));
