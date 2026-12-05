import { invoke } from '@tauri-apps/api/core';
import { useNativeDropZone } from '../../../features/file-drop/zone';
import { importNativePaths } from '../../../features/instances/native-import-dialog';
import {
  Button,
  Checkbox,
  ContextMenu,
  ContextMenuItem,
  Dialog,
  IconButton,
  Menu,
  MenuItem,
  Select,
  TextField,
} from "@vesta/ui";
import { For, Show, createEffect, createMemo, createSignal, onCleanup, onSettled } from "solid-js";
import { worldPlayed, worldRouteId, worldTransferNeedsAcknowledgement } from "../../../features/instances/native-details-model";
import { nativeInstances, nativeRecord, instancePending, launchNativeTarget, type LaunchTarget } from "../../../features/instances/native-service";
import { importNativeWorld } from "../../../features/instances/native-import-dialog";
import { openNativeWorld } from "../../../features/instances/native-details";
import { navigate, route } from "../../../app/router";
import { goBack } from "../../../app/transition";
import { EmptyState } from "../../../components/empty-state";
import { Icon } from "../../../components/icon";
import {
  copyWorldFixture,
  deleteWorldFixture,
  importWorldFixture,
  worldsFor,
  type WorldInfo,
} from "../../../features/instances/details";
import {
  findInstance,
  instances,
  type InstanceEntry,
} from "../../../features/instances/catalog";
import { ResourcesTab } from "./resources-tab";
import { locale, t } from "../../../localization";
import "./worlds-tab.css";

export function WorldsTab(props: { entry: InstanceEntry }) {
  const busy = () => nativeInstances && (instancePending(props.entry.instance.id) || ["running", "warming", "installing"].includes(props.entry.state.kind));
  const id = () => props.entry.instance.id;
  // Relative world times ("2 hours ago") keep moving while the page is open.
  const [now, setNow] = createSignal(Date.now(), { name: "worlds:clock" });
  onSettled(() => { const timer = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(timer); });
  const [destinations, setDestinations] = createSignal<{ instanceId: string; supported: boolean; servers: { name: string; address: string; icon: string | null; target: LaunchTarget | null }[] }>({ instanceId: "", supported: false, servers: [] }, { name: "worlds.destinations" });
  /** Servers saved in this instance (servers.dat), for the list under the worlds. */
  const servers = () => (destinations().instanceId === id() ? destinations().servers : []);
  createEffect(() => [id(), props.entry.instance.minecraftVersion, props.entry.instance.modloader, nativeRecord(id())?.modloaderVersion, props.entry.state.kind] as const, ([instanceId]) => {
    if (!nativeInstances) return;
    let stale = false;
    setDestinations(current => ({
      instanceId,
      supported: false,
      servers: current.instanceId === instanceId ? current.servers : [],
    }));
    onCleanup(() => { stale = true; });
    void Promise.all([
      invoke<boolean>('instance_direct_launch_support', { instanceId: Number(instanceId) }),
      invoke<ReturnType<typeof destinations>['servers']>('list_instance_saved_servers', { instanceId: Number(instanceId) }),
    ]).then(([supported, servers]) => { if (!stale) setDestinations({ instanceId, supported, servers }); }).catch(() => { if (!stale) setDestinations({ instanceId, supported: false, servers: [] }); });
  }, { name: "worlds.loadDestinations" });
  let dropElement: HTMLDivElement | undefined;
  useNativeDropZone({ element: () => dropElement, disabled: busy, drop: (paths) => { void importNativePaths(id(), paths); } });
  const [query, setQuery] = createSignal("");
  const [sort, setSort] = createSignal("recency");
  const [deleting, setDeleting] = createSignal<WorldInfo>();
  const [transfer, setTransfer] = createSignal<{
    world: WorldInfo;
    move: boolean;
    duplicate?: boolean;
  }>();
  const [destination, setDestination] = createSignal("");
  const [acknowledged, setAcknowledged] = createSignal(false);
  let importer: HTMLInputElement | undefined;
  const worlds = createMemo(() => {
    const list = worldsFor(id()).filter((world) =>
      world.name.toLowerCase().includes(query().toLowerCase()),
    );
    return sort() === "name"
      ? list.toSorted((a, b) => a.name.localeCompare(b.name))
      : sort() === "size"
        ? list.toSorted((a, b) => b.sizeMb - a.sizeMb)
        : list;
  });
  const chosen = () =>
    worldsFor(id()).find((world) => world.id === worldRouteId(route().item));
  const manage = (world?: WorldInfo) =>
    navigate(`/library/${id()}/worlds${world ? `/${encodeURIComponent(world.id)}` : ""}`);
  const target = () => findInstance(destination());
  const mismatch = () => {
    const destinationRecord = nativeRecord(destination()), sourceRecord = nativeRecord(id());
    if (nativeInstances && sourceRecord && destinationRecord) return worldTransferNeedsAcknowledgement(sourceRecord, destinationRecord, transfer()?.world.gameVersion);
    return !!target() && target()!.instance.minecraftVersion !== props.entry.instance.minecraftVersion;
  };
  const startTransfer = (world: WorldInfo, move: boolean, duplicate = false) => {
    setAcknowledged(false);
    setDestination(duplicate ? id() : "");
    setTransfer({ world, move, duplicate });
  };
  const actions = (world: WorldInfo, context = false) => {
    const Item = context ? ContextMenuItem : MenuItem;
    return (
      <>
        <Item onSelect={() => manage(world)}>{t("worlds.manage")}</Item>
        <Item disabled={!nativeInstances} onSelect={() => void openNativeWorld(id(), world.id)}>{t("worlds.open-folder")}</Item>
        <Item disabled={busy() || world.running} onSelect={() => startTransfer(world, false)}>{t("worlds.copy-to-instance")}</Item>
        <Item disabled={busy() || world.running} onSelect={() => startTransfer(world, true)}>{t("worlds.move-to-instance")}</Item>
        <Item disabled={busy() || world.running} onSelect={() => nativeInstances ? startTransfer(world, false, true) : copyWorldFixture(id(), id(), world.id)}>{t("worlds.duplicate")}</Item>
        <Item disabled={busy() || world.running} tone="danger" onSelect={() => setDeleting(world)}>{t("worlds.delete")}</Item>
      </>
    );
  };
  return (
    <div ref={(element) => { dropElement = element; }} data-vesta="worlds">
      <Show
        when={chosen()}
        fallback={
          <>
            <header data-vesta="pane-toolbar">
              <TextField
                size="sm"
                aria-label={t("worlds.search")}
                placeholder={t("worlds.search")}
                value={query()}
                onChange={setQuery}
                class="world-search"
              />
              <Select
                size="sm"
                aria-label={t("worlds.sort")}
                value={sort()}
                onChange={setSort}
                options={[
                  { value: "recency", label: t("worlds.sort-recency") },
                  { value: "name", label: t("worlds.sort-name") },
                  { value: "size", label: t("worlds.sort-size") },
                ]}
              />
              <Button
                size="sm"
                variant="outline"
                disabled={busy()}
                onClick={() => nativeInstances ? void importNativeWorld(id()) : importer?.click()}
              >
                {t("worlds.import")}
              </Button>
              <input
                ref={(el) => {
                  importer = el;
                }}
                type="file"
                accept=".zip,.mcworld"
                hidden
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  if (file)
                    importWorldFixture(
                      id(),
                      file.name.replace(/\.(zip|mcworld)$/i, ""),
                    );
                  event.currentTarget.value = "";
                }}
              />
            </header>
            <section data-vesta="world-section" aria-labelledby="world-section-worlds">
              <header data-vesta="world-section-head">
                <h3 id="world-section-worlds">{t("worlds.title")}</h3>
                <Show when={worlds().length}><span>{worlds().length}</span></Show>
              </header>
            <Show
              when={worlds().length}
              fallback={
                <EmptyState
                  variant="inline"
                  icon="icons/content/globe"
                  title={t(query() ? "worlds.no-matches" : "worlds.no-worlds")}
                  description={
                    query()
                      ? t("worlds.try-search")
                      : t("worlds.create-or-import")
                  }
                >
                  <Show when={query()}>
                    <Button size="sm" variant="outline" onClick={() => setQuery("")}>
                      {t("common.clear-search")}
                    </Button>
                  </Show>
                </EmptyState>
              }
            >
              <ul data-vesta="world-list">
                <For each={worlds()}>
                  {(world) => (
                    <ContextMenu
                      trigger={(contextProps) => (
                        <li {...contextProps} data-vesta="world-row">
                          <button
                            type="button"
                            data-vesta="world-open"
                            onClick={() => manage(world)}
                            aria-label={t("worlds.manage-world", { name: world.name })}
                          >
                            <img
                              data-vesta="world-thumb"
                              src={world.image}
                              alt=""
                              loading="lazy"
                            />
                            <span data-vesta="world-copy">
                              <strong>{world.name}</strong>
                              <span>
                                <Show when={world.mode !== "Unknown"}>
                                  <span
                                    data-vesta="mode-tag"
                                    data-mode={world.mode.toLowerCase()}
                                  >
                                    {world.mode}
                                  </span>
                                </Show>
                                <Show when={world.days !== undefined}>{t("worlds.day-count", { count: world.days ?? 0 })}</Show>
                              </span>
                            </span>
                          </button>
                          <span data-vesta="world-meta">
                            {worldPlayed(world, now(), locale())}
                            <span>{world.sizeMb} MB</span>
                          </span>
                          <Show when={destinations().instanceId === id() && destinations().supported && world.directLaunchable}>
                            <Button size="sm" variant="outline" disabled={busy() || world.running} aria-label={t("worlds.play-target", { name: world.name })} onClick={() => void launchNativeTarget(id(), { kind: 'world', folder: world.id })}>{t("worlds.play")}</Button>
                          </Show>
                          <Menu
                            placement="bottom-end"
                            trigger={(menuProps) => (
                              <IconButton
                                {...menuProps}
                                variant="ghost"
                                size="sm"
                                tooltip={false}
                                label={t("common.actions-for", { name: world.name })}
                                icon={<Icon name="icons/content/ellipsis-v" />}
                              />
                            )}
                          >
                            {actions(world)}
                          </Menu>
                        </li>
                      )}
                    >
                      {actions(world, true)}
                    </ContextMenu>
                  )}
                </For>
              </ul>
            </Show>
            </section>
            {/* Servers saved in this instance read exactly like worlds: same row, same Play. */}
            <section data-vesta="world-section" aria-labelledby="world-section-servers">
              <header data-vesta="world-section-head">
                <h3 id="world-section-servers">{t("worlds.saved-servers")}</h3>
                <Show when={servers().length}><span>{servers().length}</span></Show>
              </header>
              <Show when={servers().length} fallback={
                <EmptyState variant="inline" icon="icons/rail/servers" title={t("worlds.no-saved-servers")} description={t("worlds.saved-servers-hint")} />
              }>
                <ul data-vesta="world-list">
                  <For each={servers()}>{(server) => (
                    <li data-vesta="world-row" data-kind="server">
                      <span data-vesta="world-open">
                        <Show when={server.icon} fallback={<span data-vesta="world-thumb" data-placeholder=""><Icon name="icons/rail/servers" size={18} /></span>}>
                          <img data-vesta="world-thumb" src={server.icon ?? ''} alt="" loading="lazy" />
                        </Show>
                        <span data-vesta="world-copy">
                          <strong>{server.name}</strong>
                          <span><span data-vesta="world-address">{server.address}</span></span>
                        </span>
                      </span>
                      <span data-vesta="world-meta" />
                      <Show when={destinations().supported && server.target}>
                        <Button size="sm" variant="outline" disabled={busy()} aria-label={t("worlds.play-target", { name: server.name })} onClick={() => { const target = server.target; if (target) void launchNativeTarget(id(), target); }}>{t("worlds.play")}</Button>
                      </Show>
                    </li>
                  )}</For>
                </ul>
              </Show>
            </section>
          </>
        }
      >
        {(world) => (
          <div data-vesta="world-detail">
            <header data-vesta="world-detail-header">
              <IconButton
                size="sm"
                variant="ghost"
                label={t("worlds.all")}
                icon={<Icon name="icons/navigation/arrow-back" />}
                onClick={() => goBack(`/library/${id()}/worlds`)}
              />
              <img src={world().image} alt="" draggable="false" />
              <div data-vesta="world-detail-copy">
                <h2>{world().name}</h2>
                <span>
                  <Show when={world().mode !== "Unknown"}>
                    <span
                      data-vesta="mode-tag"
                      data-mode={world().mode.toLowerCase()}
                    >
                      {world().mode}
                    </span>
                  </Show>
                  <Show when={world().days !== undefined}><span>{t("worlds.day-count", { count: world().days ?? 0 })}</span></Show><span>{worldPlayed(world(), now(), locale())}</span><span>{t("worlds.megabytes", { size: world().sizeMb })}</span>
                </span>
              </div>
              <span data-vesta="world-detail-section">
                <Icon name="icons/content/layers" size={14} />
                {t("worlds.datapacks")}
              </span>
            </header>
            <ResourcesTab entry={props.entry} world={world()} />
          </div>
        )}
      </Show>
      <Dialog
        closeLabel={t('nav.close')}
        title={t("worlds.delete-title", { name: deleting()?.name ?? "" })}
        description={t("worlds.delete-description")}
        size="sm"
        open={!!deleting()}
        onOpenChange={(open) => {
          if (!open) setDeleting(undefined);
        }}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleting(undefined)}>
              {t("common.cancel")}
            </Button>
            <Button
              tone="danger"
              onClick={() => {
                const world = deleting();
                if (world) {
                  deleteWorldFixture(id(), world.id);
                  // The deleted world's page must not stay in history for back to land on.
                  if (worldRouteId(route().item) === world.id)
                    navigate(`/library/${id()}/worlds`, { replace: true });
                }
                setDeleting(undefined);
              }}
            >
              {t("worlds.delete-confirm")}
            </Button>
          </>
        }
      />
      <Dialog
        closeLabel={t('nav.close')}
        title={t(transfer()?.duplicate ? "worlds.duplicate" : transfer()?.move ? "worlds.move-title" : "worlds.copy-title", { name: transfer()?.world.name ?? "" })}
        open={!!transfer()}
        onOpenChange={(open) => {
          if (!open) setTransfer(undefined);
        }}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setTransfer(undefined)}>
              {t("common.cancel")}
            </Button>
            <Button
              tone="accent"
              disabled={busy() || !target() || (nativeInstances && !!target() && ["running", "warming", "installing"].includes(target()!.state.kind)) || (mismatch() && !acknowledged())}
              onClick={() => {
                const pending = transfer();
                if (pending && target())
                  copyWorldFixture(
                    id(),
                    destination(),
                    pending.world.id,
                    pending.move,
                    acknowledged(),
                  );
                setTransfer(undefined);
              }}
            >
              {t(transfer()?.duplicate ? "worlds.duplicate" : transfer()?.move ? "worlds.move-world" : "worlds.copy-world")}
            </Button>
          </>
        }
      >
        <Show when={!transfer()?.duplicate}><Select
          label={t("worlds.destination")}
          value={destination()}
          onChange={(value) => {
            setDestination(value);
            setAcknowledged(false);
          }}
          options={instances()
            .filter((entry) => entry.instance.id !== id())
            .map((entry) => ({
              value: entry.instance.id,
              label: entry.instance.name,
              description: entry.instance.minecraftVersion,
            }))}
        /></Show>
        <Show when={mismatch()}>
          <p data-vesta="world-transfer-warning">
            {t(nativeInstances ? "management.world-transfer-warning" : "worlds.version-warning", { version: target()?.instance.minecraftVersion ?? "" })}
          </p>
          <Checkbox
            label={t("worlds.backup-acknowledgement")}
            checked={acknowledged()}
            onChange={setAcknowledged}
          />
        </Show>
      </Dialog>
    </div>
  );
}
