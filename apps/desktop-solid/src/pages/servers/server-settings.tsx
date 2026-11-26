import { Button, IconButton } from '@vesta/ui';
import { For, Show, createMemo, createSignal, type Component } from 'solid-js';
import { Dynamic } from '@solidjs/web';
import { EmptyState } from '../../components/empty-state';
import { Icon } from '../../components/icon';
import { SectionTabs, useSectionSidebar } from '../../components/section-nav';
import { t } from '../../localization';
import { accessFact, connectionFact } from '../../features/servers/model';
import { matchesSearch, propertySearchText, settingsSearchIndex } from '../../features/servers/properties-model';
import { requestSettingFocus } from '../../features/servers/settings-focus';
import { paneState, settingsNavGroups, settingsSections, visibleSections, type SettingsSectionId } from '../../features/servers/shell-model';
import { serverRefreshing, useServersClock } from '../../features/servers/store';
import type { ServerSnapshot } from '../../features/servers/native';
import { refreshServerWithFeedback } from './refresh-button';
import { SettingsSearch } from './settings-parts';
import { AccessTab } from './tabs/access-tab';
import { AutomationTab } from './tabs/automation-tab';
import { BackupsSettings } from './tabs/backups-tab';
import { ConnectionTab } from './tabs/connection-tab';
import { StartupSection } from './tabs/startup-tab';
import { AdvancedSection, GameplaySection } from './tabs/properties-tab';
import { ServerProfilePanel } from './tabs/server-profile';
import { SoftwareSection } from './hosting/software-section';
import { WorldSection } from './hosting/world-section';
import { ServerHoldLock } from './install-hold';
import { useServerShell } from './shell-context';
import '../library/instance/settings-tab.css';
import '../settings/settings-page.css';
import './server-settings.css';

// `held`: writes server files, so it sits behind the install hold. World and Software hold
// themselves (Software stays open during its own change).
const views: Record<SettingsSectionId, { view: Component<{ snapshot: ServerSnapshot }>; flush: boolean; held?: boolean }> = {
  general: { view: ServerProfilePanel, flush: true, held: true },
  gameplay: { view: GameplaySection, flush: true, held: true },
  world: { view: WorldSection, flush: true },
  software: { view: SoftwareSection, flush: true },
  startup: { view: StartupSection, flush: true },
  schedules: { view: AutomationTab, flush: true },
  backups: { view: BackupsSettings, flush: true, held: true },
  advanced: { view: AdvancedSection, flush: true, held: true },
  access: { view: AccessTab, flush: true },
  connection: { view: ConnectionTab, flush: true },
};

const sectionLabel = (id: SettingsSectionId) => settingsSections.find((section) => section.id === id)?.label;

/**
 * Settings mode, opened from the header gear: the section list replaces the tabs
 * ("‹ Back" + grouped sections, like the instance and launcher settings), and the pane
 * shows one section at a time.
 */
export function ServerSettings(props: {
  snapshot: ServerSnapshot;
  section: SettingsSectionId;
  onSection: (section: SettingsSectionId) => void;
  onBack: () => void;
}) {
  const [query, setQuery] = createSignal('', { name: 'server-settings:search' });
  const sections = () => visibleSections(props.snapshot);
  const groups = () => settingsNavGroups(sections());
  const active = () => (sections().some((section) => section.id === props.section) ? props.section : sections()[0]?.id ?? 'connection');
  const current = () => sections().find((section) => section.id === active())!;
  const sideNav = useSectionSidebar();
  const shell = useServerShell();
  const visibleIds = () => new Set(sections().map((section) => section.id));

  const results = createMemo(() => {
    const needle = query().trim();
    if (!needle) return [];
    const allowed = visibleIds();
    const hits = settingsSearchIndex
      .filter((entry) => allowed.has(entry.section))
      .map((entry) => {
        const label = t(entry.label);
        const help = t(entry.help);
        return { ...entry, label, help, text: propertySearchText(entry, label, help) };
      })
      .filter((entry) => matchesSearch(entry.text, needle));
    const order = sections().map((section) => section.id);
    const bySection = new Map<SettingsSectionId, typeof hits>();
    for (const hit of hits) {
      const list = bySection.get(hit.section) ?? [];
      list.push(hit);
      bySection.set(hit.section, list);
    }
    return order.flatMap((section) => {
      const items = bySection.get(section);
      return items?.length ? [{ section, items }] : [];
    });
  }, { name: 'server-settings:results' });

  const openHit = (section: SettingsSectionId, key: string) => {
    setQuery('');
    requestSettingFocus(key);
    props.onSection(section);
  };

  const searchField = () => (
    <SettingsSearch value={query()} onChange={setQuery} placeholder={t('server-settings.search')} size="sm" />
  );

  return (
    <div data-vesta="instance-settings" data-server-settings>
      <nav data-vesta="instance-settings-nav" aria-label={t('servers.settings.sections')}>
        <Button size="sm" variant="ghost" icon={<Icon name="icons/navigation/arrow-back" />} onClick={props.onBack}>
          {t('instance-settings.back')}
        </Button>
        {searchField()}
        <Show
          when={query().trim()}
          fallback={
            <For each={groups()}>
              {(group) => (
                <div data-vesta="prefs-nav-group" role="group" aria-label={t(group.label)}>
                  <span data-vesta="prefs-nav-heading">{t(group.label)}</span>
                  <For each={group.items}>
                    {(section) => (
                      <button
                        type="button"
                        data-vesta="instance-settings-link"
                        data-server-prefetch={section.id}
                        data-offline={paneState(props.snapshot, section) === 'offline' ? '' : undefined}
                        aria-current={active() === section.id ? 'true' : undefined}
                        onClick={() => props.onSection(section.id)}
                      >
                        <Icon name={section.icon} size={16} />
                        {t(section.label)}
                      </button>
                    )}
                  </For>
                </div>
              )}
            </For>
          }
        >
          <div data-vesta="server-settings-results" role="listbox" aria-label={t('server-settings.search')}>
            <Show when={results().length} fallback={<p data-vesta="server-muted">{t('server-settings.no-results')}</p>}>
              <For each={results()}>
                {(group) => (
                  <div data-vesta="prefs-nav-group" role="group" aria-label={t(sectionLabel(group.section)!)}>
                    <span data-vesta="prefs-nav-heading">{t(sectionLabel(group.section)!)}</span>
                    <For each={group.items}>
                      {(hit) => (
                        <button type="button" data-vesta="instance-settings-link" data-server-settings-hit onClick={() => openHit(hit.section, hit.key)}>
                          <span data-vesta="server-settings-hit-copy">
                            <span>{hit.label}</span>
                            <small>{hit.key}</small>
                          </span>
                        </button>
                      )}
                    </For>
                  </div>
                )}
              </For>
            </Show>
          </div>
        </Show>
      </nav>

      <div data-vesta="settings-content">
        {/* Narrow: the same switcher bar as the server's main sections, with Back first. */}
        <Show when={!sideNav()}>
          <div data-vesta="server-settings-narrow-search">{searchField()}</div>
          <SectionTabs
            aria-label={t('servers.settings.sections')}
            value={active()}
            onChange={(value) => props.onSection(value as SettingsSectionId)}
            options={sections().map((section) => ({ value: section.id, label: t(section.label), icon: section.icon }))}
            leading={<IconButton size="sm" variant="ghost" label={t('instance-settings.back')} icon={<Icon name="icons/navigation/arrow-back" />} onClick={props.onBack} />}
          />
          <Show when={query().trim()}>
            <div data-vesta="server-settings-results" data-narrow role="listbox" aria-label={t('server-settings.search')}>
              <Show when={results().length} fallback={<p data-vesta="server-muted">{t('server-settings.no-results')}</p>}>
                <For each={results()}>
                  {(group) => (
                    <div data-vesta="prefs-nav-group" role="group" aria-label={t(sectionLabel(group.section)!)}>
                      <span data-vesta="prefs-nav-heading">{t(sectionLabel(group.section)!)}</span>
                      <For each={group.items}>
                        {(hit) => (
                          <button type="button" data-vesta="instance-settings-link" data-server-settings-hit onClick={() => openHit(hit.section, hit.key)}>
                            <span data-vesta="server-settings-hit-copy">
                              <span>{hit.label}</span>
                              <small>{hit.key}</small>
                            </span>
                          </button>
                        )}
                      </For>
                    </div>
                  )}
                </For>
              </Show>
            </div>
          </Show>
        </Show>
        <Show when={!query().trim() || sideNav()}>
          <Show when={active()} keyed>
            {(section) => (
              <div class={views[section].flush ? 'instance-pane instance-pane-flush' : 'instance-pane'}>
                <Show when={paneState(props.snapshot, current()) === 'ready'} fallback={<ServerOfflinePane snapshot={props.snapshot} />}>
                  <Show when={views[section].held} fallback={<Dynamic component={views[section].view} snapshot={props.snapshot} />}>
                    <ServerHoldLock snapshot={props.snapshot} hold={shell?.hold?.() ?? null}>
                      <Dynamic component={views[section].view} snapshot={props.snapshot} />
                    </ServerHoldLock>
                  </Show>
                </Show>
              </div>
            )}
          </Show>
        </Show>
      </div>
    </div>
  );
}

/**
 * The one calm placeholder a pane shows while the agent can't be reached. Overview keeps
 * the last known state; every pane that reads from the agent shows this instead of failing.
 */
export function ServerOfflinePane(props: { snapshot: ServerSnapshot }) {
  const now = useServersClock();
  const id = () => props.snapshot.connection.id;
  const name = () => props.snapshot.connection.name;
  const online = () => props.snapshot.state.phase === 'online';
  const title = () => {
    if (online()) { const fact = accessFact(props.snapshot); return t(fact.message, fact.args); }
    return props.snapshot.state.phase === 'connecting' ? t('servers.offline.connecting-title', { name: name() }) : t('servers.offline.title', { name: name() });
  };
  const description = () => {
    if (online()) return undefined;
    const fact = connectionFact(props.snapshot, now());
    return fact.message === 'servers.connection.retrying'
      ? t('servers.offline.retrying', { count: fact.args?.count ?? 0 })
      : t('servers.offline.waiting');
  };
  return (
    <div data-vesta="server-offline-pane">
      <EmptyState icon="icons/status/connection-lost" title={title()} description={description()}>
        <Show when={!online()}>
          <Button size="sm" variant="outline" disabled={serverRefreshing(id())} onClick={() => void refreshServerWithFeedback(id())}>
            {t('servers.offline.retry')}
          </Button>
        </Show>
      </EmptyState>
    </div>
  );
}
