import type { DefaultAccess, DefaultAccessSettings } from './native-manage';

export const NO_DEFAULT_ROLE = '~none';
export const SUGGESTED_DEFAULT_ROLE = 'pack-user';

export const canClearDefaultRole = (current: DefaultAccess) =>
  current.visibility === 'private' || current.canManageVisibility;

export function defaultAccessChange(current: DefaultAccess, change: Partial<DefaultAccessSettings>): DefaultAccessSettings | null {
  const defaultRoleId = change.defaultRoleId === undefined ? current.defaultRoleId : change.defaultRoleId;
  if (defaultRoleId !== null && !current.eligibleRoles.some((role) => role.id === defaultRoleId)) return null;
  const visibility = change.visibility ?? (defaultRoleId === null ? 'private' : current.visibility);
  if (visibility === 'public' && defaultRoleId === null) return null;
  if (visibility !== current.visibility && !current.canManageVisibility) return null;
  if (defaultRoleId === current.defaultRoleId && visibility === current.visibility) return null;
  return { defaultRoleId, visibility };
}
