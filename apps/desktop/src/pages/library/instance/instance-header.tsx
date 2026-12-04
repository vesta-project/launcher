import { Button, IconButton, Menu, MenuItem } from "@vesta/ui";
import { invoke } from '@tauri-apps/api/core';
import { Show, For, createSignal, createEffect, onCleanup } from "solid-js";
import { Icon } from "../../../components/icon";
import { formatPlaytime, statsFor, worldsFor } from "../../../features/instances/details";
import {
  playInstance,
  retryInstance,
  type InstanceEntry,
} from "../../../features/instances/catalog";
import { route } from "../../../app/router";
import {
  instancePending, nativeInstances, nativeRecord, launchNativeTarget, type LaunchTarget,
} from "../../../features/instances/native-service";
import { t } from "../../../localization";
import { activities } from "../../../features/activity/activity-store";
import { taskFailureMessage } from "../../../features/servers/errors";
import { activeOperationLabel, operationLabel } from "../../../features/instances/operation-label";
import { PageHeader } from "../../../components/page-header";
import { InstanceActionItems } from "../../../features/instances/action-menu";

const loaderLogos: Record<string, string> = {
  fabric: "branding/modloaders/fabric-logo",
  forge: "branding/modloaders/forge-logo",
  neoforge: "branding/modloaders/neoforge-logo",
  quilt: "branding/modloaders/quilt-logo",
};

/** What the main button does in each state, mirroring the old launcher's header. */
function primaryAction(entry: InstanceEntry) {
  const state = entry.state;
  switch (state.kind) {
    case "running":
      return {
        label: t("instance.stop"),
        icon: "icons/actions/stop",
        // Stopping the game is routine, like stopping a server: red stays for force kill and delete.
        tone: "neutral" as const,
        disabled: false,
        run: () => playInstance(entry.instance.id),
      };
    case "warming":
      return {
        label: t("common.starting"),
        icon: "icons/actions/play",
        tone: "accent" as const,
        disabled: true,
        run: () => {},
      };
    case "installing":
      return {
        label: `${activeOperationLabel(state.label)}…`,
        icon: "icons/actions/play",
        tone: "accent" as const,
        disabled: true,
        run: () => {},
      };
    case "failed":
      return {
        label: t("instance.retry-installation"),
        icon: "icons/actions/play",
        tone: "accent" as const,
        disabled: !!state.retrying,
        run: () => retryInstance(entry.instance.id, "Installing"),
      };
    case "interrupted":
      return {
        label: state.initial
          ? t("management.install")
          : state.recovery
            ? t("instance.resume-recovery")
            : t("instance.resume"),
        icon: "icons/actions/play",
        tone: "accent" as const,
        disabled: !!state.resuming,
        run: () => retryInstance(entry.instance.id, "Resuming"),
      };
    default:
      return {
        label: t("instance.play"),
        icon: "icons/actions/play",
        tone: "accent" as const,
        disabled: false,
        run: () => playInstance(entry.instance.id),
      };
  }
}

/** Why this instance's work last stopped, as the activity panel shows it, if it failed. */
function lastFailure(instanceId: string): string | undefined {
  const failed = activities()
    .filter((activity) => activity.state === "failed" && activity.target?.instanceId === instanceId && activity.error)
    .sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0))[0]?.error;
  if (!failed) return undefined;
  const message = taskFailureMessage(failed);
  return message ? t(message) : failed;
}

/** A problem worth interrupting the page for: crashed, failed install, interrupted work. */
function notice(entry: InstanceEntry) {
  const state = entry.state;
  switch (state.kind) {
    case "crashed":
      return {
        tone: "danger",
        title: t("instance.crashed-title"),
        text: state.summary,
        action: t("instance.view-details"),
      };
    case "failed":
      return {
        tone: "danger",
        title: t("instance.installation-failed"),
        text: state.reason,
        action: undefined,
      };
    case "interrupted": {
      // Say what went wrong when the work failed, not only that it stopped, even on a first install.
      const failure = lastFailure(String(entry.instance.id));
      if (state.initial && !failure) return undefined;
      return {
        tone: "warning",
        title: state.recovery
          ? t("instance.recovery-incomplete")
          : t("instance.interrupted", { label: operationLabel(state.label) }),
        text: failure ? `${failure} ${t("instance.resume-to-finish")}` : t("instance.resume-to-finish"),
        action: undefined,
      };
    }
    default:
      return undefined;
  }
}

/**
 * Instance header: the shared page header with Play as its primary action. Navigation
 * captures the whole header so its identity stays with the art.
 */
export function InstanceHeader(props: {
  entry: InstanceEntry;
  onOpenCrash: () => void;
  onOpenSettings: () => void;
  compact: boolean;
}) {
  const instance = () => props.entry.instance;
  const action = () => primaryAction(props.entry);
  const [destinations, setDestinations] = createSignal<{ supported: boolean; servers: { name: string; target: LaunchTarget | null }[] }>({ supported: false, servers: [] });
  createEffect(() => [instance().id, instance().minecraftVersion, instance().modloader, nativeRecord(instance().id)?.modloaderVersion, props.entry.state.kind] as const, ([id]) => {
    setDestinations({ supported: false, servers: [] });
    if (!nativeInstances) return;
    let stale = false;
    onCleanup(() => { stale = true; });
    void Promise.all([
      invoke<boolean>('instance_direct_launch_support', { instanceId: Number(id) }),
      invoke<{ name: string; target: LaunchTarget | null }[]>('list_instance_saved_servers', { instanceId: Number(id) }),
    ]).then(([supported, servers]) => { if (!stale) setDestinations({ supported, servers }); }).catch(() => {});
  }, { name: 'instanceHeader.destinations' });
  const problem = () =>
    route().detail === "crash" && props.entry.state.kind === "crashed"
      ? undefined
      : notice(props.entry);
  const loaderLogo = () => loaderLogos[instance().modloader];

  return (
    <PageHeader
      attributes={{ "data-instance-id": instance().id, "data-morph-id": instance().id }}
      art={instance().image}
      icon={instance().image}
      title={instance().name}
      compact={props.compact}
      settingsLabel={t("instance.settings")}
      onOpenSettings={props.onOpenSettings}
      menuLabel={t("instance.actions")}
      menu={<InstanceActionItems instance={instance()} state={props.entry.state} pending={instancePending(instance().id)} />}
      meta={
        <>
          <span>{instance().minecraftVersion}</span>
          <span data-vesta="instance-header-loader">
            <Show when={loaderLogo()}>
              <Icon name={loaderLogo()} size={12} />
            </Show>
            {instance().modloader}
          </span>
          <span data-vesta="instance-header-playtime">
            {t("instance.played-time", {
              time: formatPlaytime(statsFor(instance().id).playtimeMinutes),
            })}
          </span>
        </>
      }
      primary={
        <>
          <Button
            tone={action().tone}
            disabled={action().disabled || instancePending(instance().id)}
            icon={<Icon name={action().icon} />}
            onClick={action().run}
          >
            {action().label}
          </Button>
          {/* Joined to Play inside its slot. */}
          <Show when={props.entry.state.kind === 'idle' && destinations().supported && (worldsFor(instance().id).some(world => world.directLaunchable) || destinations().servers.some(server => server.target))}>
            <Menu trigger={(triggerProps) => <IconButton {...triggerProps} data-split label={t('overview.continue-playing')} icon={<Icon name="icons/controls/chevron-down" />} disabled={instancePending(instance().id)} />}>
              <For each={worldsFor(instance().id).filter(world => world.directLaunchable)}>{world => <MenuItem icon={<Icon name="icons/content/globe" />} disabled={world.running} onSelect={() => void launchNativeTarget(instance().id, { kind: 'world', folder: world.id })}>{world.name}</MenuItem>}</For>
              <For each={destinations().servers.filter(server => server.target)}>{server => <MenuItem icon={<Icon name="icons/content/globe" />} onSelect={() => { if (server.target) void launchNativeTarget(instance().id, server.target); }}>{server.name}</MenuItem>}</For>
            </Menu>
          </Show>
        </>
      }
      notices={
        <Show when={problem()}>
          {(current) => (
            <div
              data-vesta="instance-notice"
              data-tone={current().tone}
              role="alert"
            >
              <Icon name="icons/status/error" size={14} />
              <p>
                <strong>{current().title}</strong>
                <Show when={current().text}>
                  <span>{current().text}</span>
                </Show>
              </p>
              <Show when={current().action}>
                <Button
                  size="sm"
                  variant="outline"
                  tone="danger"
                  onClick={props.onOpenCrash}
                >
                  {current().action}
                </Button>
              </Show>
            </div>
          )}
        </Show>
      }
    />
  );
}
