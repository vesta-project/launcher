import { useNativePack, versionStore } from '../../../features/instances/versions';
import { serverLinkOf } from '../../../features/browse/server-links';
import { Badge, Button, Tab, TabList, TabPanel, Tabs } from "@vesta/ui";
import {
  For,
  Show,
  createSignal,
  untrack,
  type Component,
} from "solid-js";
import { canGoBack, route } from "../../../app/router";
import { Board } from "../../../components/board";
import { EmptyState } from "../../../components/empty-state";
import { Icon } from "../../../components/icon";
import { SectionSwitcher, useSectionSidebar } from "../../../components/section-nav";
import { transitionTo } from "../../../app/transition";
import { resourcesFor, worldsFor } from "../../../features/instances/details";
import {
  findInstance,
  type InstanceEntry,
} from "../../../features/instances/catalog";
import {
  nativeInstances,
  instancesLoaded,
} from "../../../features/instances/native-service";
import { useNativeDetails } from "../../../features/instances/native-details";
import { ConsoleTab } from "./console-tab";
import { CrashTab } from "./crash-tab";
import { InstanceHeader } from "./instance-header";
import { OverviewTab } from "./overview-tab";
import { ResourcesTab } from "./resources-tab";
import { InstanceSettingsTab } from "./settings-tab";
import { WorldsTab } from "./worlds-tab";
import { VersionsTab } from "./versions-tab";
import { t, formatNumber } from "../../../localization";
import type { MessageId } from "../../../localization/messages";
import "./instance-page.css";

interface TabDef {
  id: string;
  label: MessageId;
  icon: string;
  view: Component<{ entry: InstanceEntry }>;
  flush?: boolean;
}
const baseTabs: TabDef[] = [
  {
    id: "overview",
    label: "instance.overview",
    icon: "icons/rail/library",
    view: OverviewTab,
  },
  {
    id: "resources",
    label: "instance.resources",
    icon: "icons/content/layers",
    view: ResourcesTab,
    flush: true,
  },
  {
    id: "worlds",
    label: "instance.worlds",
    icon: "icons/content/globe",
    view: WorldsTab,
    flush: true,
  },
  {
    id: "versions",
    label: "instance.versions",
    icon: "icons/content/history",
    view: VersionsTab,
  },
  {
    id: "console",
    label: "instance.console",
    icon: "icons/content/terminal",
    view: ConsoleTab,
    flush: true,
  },
];
const crashTab: TabDef = {
  id: "crash",
  label: "instance.crash",
  icon: "icons/status/error",
  view: CrashTab,
};

export function InstancePage(props: { id: string }) {
  return (
    <Show
      when={findInstance(props.id)?.instance.id}
      keyed
      fallback={
        <Board>
          <Show
            when={!nativeInstances || instancesLoaded()}
            fallback={<p role="status">{t("management.loading")}</p>}
          >
            <EmptyState
              icon="icons/rail/library"
              title={t("instance.not-found")}
            >
              <Button variant="outline" icon={<Icon name="icons/navigation/arrow-back" />} onClick={() => transitionTo("/library")}>
                {t("nav.back-to-library")}
              </Button>
            </EmptyState>
          </Show>
        </Board>
      }
    >
      {(id) => <InstanceContent id={id} />}
    </Show>
  );
}

/** Wide windows get a section sidebar; narrow ones a section switcher bar (see section-nav). */
function InstanceContent(props: { id: string }) {
  useNativeDetails(untrack(() => props.id));
  const sideNav = useSectionSidebar();
  const entry = () => findInstance(props.id)!;
  useNativePack(untrack(() => props.id));
  const linkedToServer = () => versionStore(props.id).state().pack?.source === "Server" || !!serverLinkOf(props.id);
  const [previousTab, setPreviousTab] = createSignal("overview");
  const tabs = () =>
    (entry().state.kind === "crashed" ? [...baseTabs, crashTab] : baseTabs).filter(tab => tab.id !== "versions" || !linkedToServer());
  const active = () =>
    tabs().some((tab) => tab.id === route().detail)
      ? route().detail!
      : route().detail === "settings"
        ? previousTab()
        : "overview";
  const updates = () =>
    resourcesFor(props.id).filter((item) => item.update).length;
  /** Counts shown beside a section; updates take over the resources count. */
  const count = (tab: string) => {
    if (tab === "resources") return resourcesFor(props.id).length;
    if (tab === "worlds") return worldsFor(props.id).length;
    return undefined;
  };
  const open = (tab: string) => {
    if (tab === "settings") setPreviousTab(active());
    else setPreviousTab(tab);
    // Every section is a real history entry. The instance owner remains mounted,
    // so changing tabs does not restart its header or native subscriptions.
    transitionTo(tab === "overview" ? `/library/${props.id}` : `/library/${props.id}/${tab}`);
  };
  const settings = () => route().detail === "settings";
  return (
    <Board fixed class="instance-board">
      <div data-vesta="instance-layout">
        <InstanceHeader
          entry={entry()}
          compact={settings()}
          onOpenCrash={() => open("crash")}
          onOpenSettings={() => open("settings")}
        />
        <Show
          when={settings()}
          fallback={
            <Tabs
              size="sm"
              orientation={sideNav() ? "vertical" : "horizontal"}
              value={active()}
              onChange={open}
              class="instance-tabs"
            >
              <Show
                when={sideNav()}
                fallback={
                  <SectionSwitcher
                    aria-label={t("nav.instance-sections")}
                    value={active()}
                    onChange={open}
                    options={tabs().map((tab) => ({
                      value: tab.id,
                      label: t(tab.label),
                      icon: tab.icon,
                      note: tab.id === "resources" && updates()
                        ? t("instance.updates-count", { count: updates() })
                        : undefined,
                    }))}
                    trailing={
                      <Show when={updates() > 0 && active() !== "resources"}>
                        <Button size="sm" variant="ghost" icon={<Icon name="icons/content/layers" />} onClick={() => open("resources")}>
                          {t("instance.updates-count", { count: updates() })}
                        </Button>
                      </Show>
                    }
                  />
                }
              >
              <TabList aria-label={t("nav.instance-sections")}>
                <For each={tabs()}>
                  {(tab) => (
                    <Tab
                      value={tab.id}
                      icon={<Icon name={tab.icon} />}
                      badge={
                        tab.id === "resources" && updates() ? (
                          <Badge size="sm" tone="accent">
                            {t("instance.updates-count", { count: updates() })}
                          </Badge>
                        ) : count(tab.id) !== undefined ? (
                          <span data-vesta="instance-tab-count">
                            {formatNumber(count(tab.id)!)}
                          </span>
                        ) : undefined
                      }
                    >
                      {t(tab.label)}
                    </Tab>
                  )}
                </For>
              </TabList>
              </Show>
              <For each={tabs()}>
                {(tab) => (
                  <Show when={active() === tab.id}>
                    <TabPanel
                      forceMount
                      value={tab.id}
                      class={
                        tab.flush
                          ? "instance-pane instance-pane-flush"
                          : "instance-pane"
                      }
                    >
                      <tab.view entry={entry()} />
                    </TabPanel>
                  </Show>
                )}
              </For>
            </Tabs>
          }
        >
          <InstanceSettingsTab
            entry={entry()}
            onBack={() => (canGoBack() ? history.back() : open(previousTab()))}
          />
        </Show>
      </div>
    </Board>
  );
}
