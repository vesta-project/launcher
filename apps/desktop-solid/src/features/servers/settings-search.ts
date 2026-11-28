// The settings nav search: every server settings section, not just server.properties. Each
// entry names a row or panel title in a section and, when it has one, the row's description.
// Section names are not entries: the sidebar already lists them, so a hit would only repeat it. server.properties rows come from the property schema; the rest are listed here
// next to the copy they show, so the index stays in step with the pages.
import type { MessageId } from '../../localization/messages';
import { matchesSearch, propertySearchText, settingsSearchIndex as propertyIndex } from './properties-model';
import { settingsSections, type SettingsSectionId } from './shell-model';

export interface SettingsSearchEntry {
  /** Unique within the index. A server.properties key for property rows. */
  id: string;
  section: SettingsSectionId;
  label: MessageId;
  help?: MessageId;
  /** server.properties key: the property sections handle the jump and show the key. */
  propertyKey?: string;
  /** Extra words that find this row, such as the server.properties key a panel edits. */
  keywords?: string;
}

type Row = [label: MessageId, help?: MessageId, keywords?: string];

/** Rows and panel titles per section, in page order. */
const rows: Partial<Record<SettingsSectionId, Row[]>> = {
  general: [
    ['servers.profile.title'],
    ['servers.eula.title', 'servers.eula.setting-description'],
    ['servers.profile.icon', 'servers.profile.icon-description'],
    ['servers.profile.name'],
    ['servers.profile.description', 'servers.profile.description-help'],
    ['servers.presence.status', 'servers.presence.status-help', 'motd'],
    ['servers.presence.version-label', 'servers.presence.version-help'],
    ['servers.presence.max-players', 'servers.presence.max-players-help'],
    ['servers.presence.login-message', 'servers.presence.login-message-help'],
  ],
  world: [
    ['server-world.dimensions'],
    ['server-hosting.seed'],
    ['server-world.datapacks'],
  ],
  software: [
    ['server-hosting.software-label'],
    ['server-hosting.version-label'],
    ['server-java.title'],
    ['server-java.runtime'],
    ['server-java.custom-label', 'server-java.custom-help'],
  ],
  startup: [
    ['servers.startup.title'],
    ['servers.startup.action'],
    ['servers.startup.delay', 'servers.startup.delay-help'],
    ['servers.startup.last'],
    ['servers.presence.sleep'],
    ['servers.presence.sleep-enabled', 'servers.presence.sleep-enabled-help'],
    ['servers.presence.idle', 'servers.presence.idle-help'],
    ['servers.presence.warning', 'servers.presence.warning-help'],
    ['servers.presence.offline-status', 'servers.presence.offline-status-help'],
    ['servers.presence.wake'],
    ['servers.presence.cooldown', 'servers.presence.cooldown-help'],
    ['servers.presence.agent-start'],
  ],
  schedules: [
    ['server-automation.workflows'],
    ['server-automation.new'],
    ['server-automation.recent-runs'],
  ],
  backups: [
    ['servers.backups.profiles'],
    ['servers.backup-setup.title'],
    ['servers.backup-setup.name'],
    ['servers.backup-setup.mode'],
    ['servers.backup-setup.scope'],
    ['servers.backup-setup.exclude'],
    ['servers.backup-setup.retention'],
    ['servers.backup-setup.size-limits'],
  ],
  access: [
    ['servers.access.people'],
    ['servers.access.devices'],
    ['server-roles.tab'],
    ['servers.access.invitations'],
    ['servers.access.bulk-invite'],
    ['servers.access.rules'],
    ['servers.access.default-title'],
    ['servers.access.default-role', 'servers.access.default-role-help'],
    ['servers.access.default-public', 'servers.access.default-public-help'],
    ['servers.access.auto-whitelist', 'servers.access.auto-whitelist-help'],
    ['servers.access.rule-whitelist-sync', 'servers.access.rule-whitelist-sync-help'],
    ['servers.access.rule-anonymous', 'servers.access.rule-anonymous-help'],
    ['servers.access.rule-new-user', 'servers.access.rule-new-user-help'],
    ['servers.access.rule-whitelist', 'servers.access.rule-whitelist-help'],
    ['servers.access.rule-password', 'servers.access.rule-password-help'],
  ],
  connection: [
    ['servers.connection.name', 'servers.connection.name-description'],
    ['servers.pin', 'servers.connection.pin-description'],
    ['servers.address.label', 'servers.connection.address-description'],
    ['servers.connection.status'],
    ['servers.connection.sign-in'],
    ['servers.connection.invitation'],
    ['vesta-server.connection.runs-on'],
    ['servers.connection.storage'],
    ['servers.server-id'],
    ['servers.forget', 'servers.connection.remove-description'],
  ],
};

/**
 * Some rows are reached through a view inside the section (Access has People, Roles,
 * Invitations and Join rules). The jump opens that view first: this names it.
 */
export const accessViewOf: Partial<Record<MessageId, 'people' | 'roles' | 'invitations' | 'rules'>> = {
  'servers.access.people': 'people',
  'servers.access.devices': 'people',
  'server-roles.tab': 'roles',
  'servers.access.invitations': 'invitations',
  'servers.access.bulk-invite': 'invitations',
  'servers.access.rules': 'rules',
  'servers.access.default-title': 'rules',
  'servers.access.default-role': 'rules',
  'servers.access.default-public': 'rules',
  'servers.access.auto-whitelist': 'rules',
  'servers.access.rule-whitelist-sync': 'rules',
  'servers.access.rule-anonymous': 'rules',
  'servers.access.rule-new-user': 'rules',
  'servers.access.rule-whitelist': 'rules',
  'servers.access.rule-password': 'rules',
};

/** Every searchable entry: each section's rows, then server.properties. */
export const settingsSearchIndex: readonly SettingsSearchEntry[] = [
  ...settingsSections.flatMap((section) => (rows[section.id] ?? []).map(([label, help, keywords]): SettingsSearchEntry => ({ id: `${section.id}:${label}`, section: section.id, label, help, keywords }))),
  ...propertyIndex.map((entry): SettingsSearchEntry => ({ id: entry.key, section: entry.section, label: entry.label, help: entry.help, propertyKey: entry.key })),
];

export interface SettingsSearchHit extends SettingsSearchEntry {
  labelText: string;
  helpText: string;
}

/**
 * Hits for `query` in the sections this person can open, grouped by section in nav order.
 * Labels and descriptions match; property rows also match their file key. Within a section, rows
 * whose label matched come first, then rows matched by description. A row titled exactly like its
 * section (a panel heading such as "Startup and sleep") is left out: it only repeats the sidebar.
 */
export function searchSettings(
  query: string,
  visible: readonly SettingsSectionId[],
  translate: (id: MessageId) => string,
): { section: SettingsSectionId; items: SettingsSearchHit[] }[] {
  const needle = query.trim();
  if (!needle) return [];
  const allowed = new Set(visible);
  // Seeded with each section's own name, so a panel heading that repeats it never shows.
  const seen = new Set(settingsSections.map((section) => `${section.id}:${translate(section.label).toLowerCase()}`));
  const hits: (SettingsSearchHit & { rank: number })[] = [];
  for (const entry of settingsSearchIndex) {
    if (!allowed.has(entry.section)) continue;
    const labelText = translate(entry.label);
    const helpText = entry.help ? translate(entry.help) : '';
    // One row per label in a section: a panel and its first row can share copy.
    const dedupe = `${entry.section}:${labelText.toLowerCase()}`;
    if (seen.has(dedupe)) continue;
    const text = entry.propertyKey ? propertySearchText({ key: entry.propertyKey }, labelText, helpText) : `${labelText} ${helpText} ${entry.keywords ?? ''}`.toLowerCase();
    if (!matchesSearch(text, needle)) continue;
    seen.add(dedupe);
    const rank = matchesSearch(labelText, needle) ? 0 : 1;
    hits.push({ ...entry, labelText, helpText, rank });
  }
  return visible.flatMap((section) => {
    const items = hits.filter((hit) => hit.section === section).sort((a, b) => a.rank - b.rank).map(({ rank: _rank, ...hit }) => hit);
    return items.length ? [{ section, items }] : [];
  });
}
