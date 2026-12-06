import { ResourceImage } from '../../../components/resource-image';
import { useNativeDropZone } from '../../../features/file-drop/zone';
import { importNativePaths } from '../../../features/instances/native-import-dialog';
import { resourceScope } from '../../../features/instances/native-details-model';
import {
  Button,
  Checkbox,
  Dialog,
  IconButton,
  Menu,
  MenuItem,
  MenuSeparator,
  SegmentedControl,
  Switch,
  TextField,
} from "@vesta/ui";
import { Show, createMemo, createSignal, untrack } from "solid-js";
import { loadNativeResources, nativeDetails, revealNativeResource, useNativeDetails } from "../../../features/instances/native-details";
import { instanceItem, type TransferMode } from "../../../features/instances/resource-transfer";
import {
  nativeInstances,
  instancePending,
} from "../../../features/instances/native-service";
import { navigate } from "../../../app/router";
import { projectPath } from "../../../features/browse/browse-model";
import { openProjectAs, prefetchProject } from "../../../features/browse/browse-projects";
import { createSearchQuery } from "../../../components/search-query";
import { EmptyState } from "../../../components/empty-state";
import { SelectionBar } from "../../../components/selection-bar";
import { VirtualList } from "../../../components/virtual-list";
import { Icon } from "../../../components/icon";
import {
  applyUpdates,
  formatSize,
  removeResources,
  resourcesFor,
  setResourcesEnabled,
  type InstalledResource,
  type ResourceKind,
  type WorldInfo,
} from "../../../features/instances/details";
import type { InstanceEntry } from "../../../features/instances/catalog";
import { selectVisible } from "../../../features/instances/interaction-utils";
import { packUpdateTarget, refreshNativePack, versionStore, type PackRelease } from "../../../features/instances/versions";
import { PackUpdateDialog } from "./pack-update-dialog";
import { TransferDialog } from "./transfer-dialog";
import { serverUpdateTarget, useModrinthServer } from "./server-link";
import { t } from "../../../localization";
import "./resources-tab.css";

type Filter = "all" | ResourceKind;
/** One collator: `localeCompare` resolves locale data on every call. */
const nameOrder = new Intl.Collator(undefined, { sensitivity: "base" });
const searchTexts = new WeakMap<InstalledResource, string>();
function searchText(item: InstalledResource) {
  let text = searchTexts.get(item);
  if (text === undefined) searchTexts.set(item, text = `${item.name} ${item.author || item.filename} ${item.filename}`.toLowerCase());
  return text;
}
const filterLabels = {
  mod: "resources.mods",
  resourcepack: "resources.resource-packs",
  shader: "resources.shaders",
  datapack: "resources.datapacks",
} as const satisfies Record<ResourceKind, string>;
const filterOrder = Object.keys(filterLabels) as ResourceKind[];
const kindLabel: Record<
  string,
  "resources.mod" | "resources.pack" | "resources.shader" | "resources.datapack"
> = {
  mod: "resources.mod",
  resourcepack: "resources.pack",
  shader: "resources.shader",
  datapack: "resources.datapack",
};

export function ResourcesTab(props: {
  entry: InstanceEntry;
  world?: WorldInfo;
}) {
  const scope = () =>
    props.world
      ? `${props.entry.instance.id}/world/${props.world.id}`
      : props.entry.instance.id;
  return (
    <Show when={scope()} keyed>
      {(id) => (
        <ResourceList entry={props.entry} scope={id} world={!!props.world} />
      )}
    </Show>
  );
}

function ResourceList(props: {
  entry: InstanceEntry;
  scope: string;
  world: boolean;
}) {
  if (untrack(() => props.world))
    useNativeDetails(
      untrack(() => props.scope),
      true,
    );
  const busy = () =>
    nativeInstances &&
    (instancePending(props.entry.instance.id) ||
      ["running", "warming", "installing"].includes(props.entry.state.kind));
  let dropElement: HTMLDivElement | undefined;
  useNativeDropZone({ element: () => dropElement, disabled: busy, drop: (paths) => {
    const scope = resourceScope(props.scope);
    void importNativePaths(props.entry.instance.id, paths, scope.world);
  } });
  const [filter, setFilter] = createSignal<Filter>("all", {
    name: "resources:filter",
  });
  const search = createSearchQuery("resources:query");
  const query = search.applied;
  const setQuery = search.set;
  const [selected, setSelected] = createSignal<string[]>([], {
    name: "resources:selection",
  });
  const [expanded, setExpanded] = createSignal(true, {
    name: "resources:expanded",
  });
  const [deleting, setDeleting] = createSignal<string[]>([], {
    name: "resources:deleting",
  });

  const [viewport, setViewport] = createSignal<HTMLDivElement | undefined>(
    undefined,
    { name: "resources:viewport" },
  );
  const [menuId, setMenuId] = createSignal<string | null>(null, {
    name: "resources:menu",
  });

  const all = () => resourcesFor(props.scope);
  // A provider pack with a newer release shows it on its own row, opening the Versions dialog.
  const listing = useModrinthServer(untrack(() => props.entry.instance.id));
  const packTarget = () => {
    const value = pack();
    if (!value || value.source === "Server") return undefined;
    return listing.identity() ? serverUpdateTarget(value, listing.status()) : packUpdateTarget(value);
  };
  const [reviewing, setReviewing] = createSignal<PackRelease | undefined>(undefined, { name: "resources:pack-review" });
  const [checking, setChecking] = createSignal(false, { name: "resources:checking" });
  const checkUpdates = async () => {
    if (checking()) return;
    setChecking(true);
    // The pack's own releases are checked too, so a new pack version shows on its row.
    try { await Promise.all([loadNativeResources(props.scope, true), props.world ? undefined : refreshNativePack(props.entry.instance.id)]); }
    finally { setChecking(false); }
  };
  // Same filter as the server resources tab: only types that are actually here, hidden for one type.
  const kinds = createMemo(() => {
    const present = new Set(all().map((item) => item.kind));
    return filterOrder.filter((kind) => present.has(kind));
  }, { name: "resources:kinds" });
  const activeFilter = (): Filter => (filter() === "all" || kinds().includes(filter() as ResourceKind) ? filter() : "all");
  const filterOptions = createMemo(() => [
    { value: "all", label: t("resources.filter-all") },
    ...kinds().map((kind) => ({ value: kind, label: t(filterLabels[kind]) })),
  ], { name: "resources:filters" });
  const pack = () =>
    props.world
      ? undefined
      : versionStore(props.entry.instance.id).state().pack;
  // Sorted once per list change; typing and the kind filter only narrow this.
  const sorted = createMemo(() => all().toSorted((a, b) => nameOrder.compare(a.name, b.name)),
    { name: "resources:sorted" });
  const visible = createMemo(
    () => {
      const needle = query().trim().toLowerCase();
      const kind = activeFilter();
      return sorted().filter((item) => (kind === "all" || item.kind === kind) && (!needle || searchText(item).includes(needle)));
    },
    { name: "resources:visible" },
  );

  const ids = () =>
    visible()
      .filter((item) => !item.readOnly)
      .map((item) => item.id);
  const selectedSet = createMemo(
    () => {
      const available = new Set(
        all()
          .filter((item) => !item.readOnly)
          .map((item) => item.id),
      );
      return new Set(selected().filter((id) => available.has(id)));
    },
    { name: "resources:selected" },
  );
  const count = () => selectedSet().size;
  const [transferring, setTransferring] = createSignal<{ items: InstalledResource[]; mode: TransferMode } | undefined>(undefined, { name: "resources:transferring" });
  const allSelected = () =>
    ids().length > 0 && ids().every((id) => selectedSet().has(id));
  const someSelected = () =>
    !allSelected() && ids().some((id) => selectedSet().has(id));
  const updates = () =>
    all()
      .filter((item) => item.update)
      .map((item) => item.id);
  const selectedItems = () =>
    all().filter((item) => selectedSet().has(item.id));
  const selectedUpdates = () =>
    selectedItems()
      .filter((item) => item.update)
      .map((item) => item.id);
  const removableIds = createMemo(() => new Set(all().filter((item) => !item.bundled && !item.readOnly).map((item) => item.id)),
    { name: "resources:removable" });
  const canRemove = (ids: readonly string[]) => ids.length > 0 && ids.every((id) => removableIds().has(id));
  /** One toggle for the selection: disable if anything is on, otherwise enable. */
  const anyEnabled = () => selectedItems().some((item) => item.enabled);
  const clear = () => setSelected([]);
  const toggle = (id: string, on: boolean) =>
    setSelected((list) => selectVisible(list, [id], on));
  const showKind = () => !props.world && activeFilter() === "all";

  type ResourceRow = { id: string; kind: "resource"; item: InstalledResource };
  type ListRow = ResourceRow | { id: string; kind: "pack" | "own" };
  const resourceRows = new WeakMap<InstalledResource, ResourceRow>();
  const groups = createMemo(
    () => {
      const items = visible();
      return pack()
        ? {
            bundled: items.filter((item) => item.bundled),
            own: items.filter((item) => !item.bundled),
          }
        : { bundled: [], own: items };
    },
    { name: "resources:groups" },
  );
  const rows = createMemo<ListRow[]>(
    () => {
      const { bundled, own } = groups();
      const result: ListRow[] = [];
      // Wrappers are reused per resource object, so a search or regroup keeps unchanged rows'
      // identity and the virtual list does not re-render them.
      const add = (items: InstalledResource[]) =>
        result.push(...items.map((item) => {
          let row = resourceRows.get(item);
          if (!row) resourceRows.set(item, row = { id: `resource:${item.id}`, kind: "resource" as const, item });
          return row;
        }));
      // A linked pack always gets its row (and its update button), even with no bundled files yet.
      if (bundled.length || (pack() && !props.world && !query() && activeFilter() === "all")) {
        result.push({ id: "group:pack", kind: "pack" });
        if (expanded() || query()) add(bundled);
        if (own.length) result.push({ id: "group:own", kind: "own" });
      }
      add(own);
      return result;
    },
    { name: "resources:rows" },
  );
  const row = (item: () => InstalledResource) => (
    <div
      data-vesta="table-row"
      role="presentation"
      onPointerEnter={() => {
        const project = item().project;
        if (project) prefetchProject(project.source, project.id);
      }}
      onClick={(event) => {
        const project = item().project;
        if (!project || event.defaultPrevented || event.button !== 0
          || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const target = event.target;
        // Solid portal events can bubble through their logical owner even when
        // the menu is mounted outside the row in the DOM.
        if (!(target instanceof Node) || !event.currentTarget.contains(target)) return;
        // The name stays a keyboard-accessible link. All other row space opens
        // details, while embedded controls keep their own actions.
        if (target instanceof Element && target.closest(
          'a, button, input, select, textarea, label, [role="button"], [role="checkbox"], [role="switch"], [data-vesta="checkbox"], [data-vesta="switch"]',
        )) return;
        const selection = window.getSelection();
        if (selection && !selection.isCollapsed && event.currentTarget.contains(selection.anchorNode)) return;
        openProjectAs(project.source, project.id, item().kind);
        navigate(projectPath(project.source, project.id));
      }}
      class={{
        "resource-row": true,
        "row-selected": selectedSet().has(item().id),
        "row-disabled": !item().enabled,
        "row-bundled": !!item().bundled && !!pack(),
      }}
    >
      <div data-vesta="table-cell" role="cell" class="col-check">
        <Checkbox
          size="sm"
          aria-label={t("resources.select-resource", { name: item().name })}
          disabled={busy() || item().readOnly}
          checked={selectedSet().has(item().id)}
          onChange={(on) => toggle(item().id, on)}
        />
      </div>
      <div data-vesta="table-cell" role="cell" class="col-name">
        <a data-vesta="resource-identity"
          href={item().project ? `#${projectPath(item().project!.source, item().project!.id)}` : undefined}
          onFocus={() => { const project = item().project; if (project) prefetchProject(project.source, project.id); }}
          onClick={(event) => {
            const project = item().project;
            if (!project || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            openProjectAs(project.source, project.id, item().kind);
            navigate(projectPath(project.source, project.id));
          }}
        >
          <ResourceImage
            src={item().icon}
            alt=""
            loading="lazy"
            decoding="async"
            width={28}
            height={28}
            draggable="false"
          />
          <span data-vesta="resource-copy">
            <span data-vesta="resource-title">{item().name}</span>
            <span data-vesta="resource-sub">
              <Show when={showKind()}>
                <span data-vesta="resource-kind" data-kind={item().kind}>
                  {t(kindLabel[item().kind])}
                </span>
              </Show>
              <span data-vesta="resource-file" data-tip={item().filename}>
                {item().author || item().filename}
              </span>
            </span>
          </span>
        </a>
      </div>
      <div data-vesta="table-cell" role="cell" class="col-version">
        <span data-vesta="resource-version">
          <span data-tip-overflow="">{item().version}</span>
          <Show when={item().update}>
            <IconButton
              size="sm"
              variant="ghost"
              class="resource-update"
              label={t("common.update-to", { version: item().update! })}
              icon={<Icon name="icons/actions/download" />}
              disabled={busy()}
              onClick={() => applyUpdates(props.scope, [item().id])}
            />
          </Show>
        </span>
      </div>
      <div data-vesta="table-cell" role="cell" class="col-size" data-numeric="">
        {formatSize(item().sizeKb)}
      </div>
      <div data-vesta="table-cell" role="cell" class="col-enabled">
        <Switch
          size="sm"
          aria-label={t("resources.enable-resource", { name: item().name })}
          disabled={busy() || item().readOnly}
          checked={item().enabled}
          onChange={(on) => setResourcesEnabled(props.scope, [item().id], on)}
        />
      </div>
      <div data-vesta="table-cell" role="cell" class="col-menu">
        <Show
          when={menuId() === item().id}
          fallback={
            <IconButton
              variant="ghost"
              size="sm"
              tooltip={false}
              label={t("resources.actions", { name: item().name })}
              icon={<Icon name="icons/content/ellipsis-v" />}
              aria-haspopup="menu"
              onClick={() => setMenuId(item().id)}
            />
          }
        >
          <Menu
            defaultOpen
            onOpenChange={(open) => {
              if (!open) {
                // Let Kobalte restore focus before replacing its trigger.
                requestAnimationFrame(() => {
                  const cell = document.activeElement?.closest(
                    '[data-vesta="table-cell"]',
                  );
                  setMenuId(null);
                  queueMicrotask(() =>
                    cell
                      ?.querySelector("button")
                      ?.focus({ preventScroll: true }),
                  );
                });
              }
            }}
            placement="bottom-end"
            trigger={(menuProps) => (
              <IconButton
                {...menuProps}
                variant="ghost"
                size="sm"
                tooltip={false}
                label={t("resources.actions", { name: item().name })}
                icon={<Icon name="icons/content/ellipsis-v" />}
              />
            )}
          >
            <Show when={item().update}>
              <MenuItem
                disabled={busy() || item().readOnly}
                icon={<Icon name="icons/actions/download" />}
                onSelect={() => applyUpdates(props.scope, [item().id])}
              >
                {t("common.update-to", { version: item().update! })}
              </MenuItem>
            </Show>
            <MenuItem icon={<Icon name="icons/content/folder" />} disabled={!nativeInstances}
              onSelect={() => void revealNativeResource(props.scope, item().id)}>
              {t("resources.show-in-folder")}
            </MenuItem>
            <MenuItem icon={<Icon name="icons/actions/copy" />} onSelect={() => setTransferring({ items: [item()], mode: "copy" })}>
              {t("resources.copy-to")}
            </MenuItem>
            {/* Modpack resources stay with their pack: copy only. */}
            <Show when={canRemove([item().id])}>
              <MenuItem icon={<Icon name="icons/actions/move" />} disabled={busy()} onSelect={() => setTransferring({ items: [item()], mode: "move" })}>
                {t("resources.move-to")}
              </MenuItem>
            </Show>
            <MenuSeparator />
            <MenuItem
              disabled={busy() || !canRemove([item().id])}
              tone="danger"
              icon={<Icon name="icons/actions/delete" />}
              onSelect={() => { if (canRemove([item().id])) setDeleting([item().id]); }}
            >
              {t("resources.remove")}
            </MenuItem>
          </Menu>
        </Show>
      </div>
    </div>
  );

  return (
    <div ref={(element) => { dropElement = element; }} data-vesta="resources">
      <div
        data-vesta="resources-toolbar"
        data-selecting={count() ? "" : undefined}
      >
        <Show
          when={count()}
          fallback={
            <div data-vesta="resources-tools" class="resources-bar">
              <Show when={!props.world && kinds().length > 1}>
                <SegmentedControl
                  size="sm"
                  aria-label={t("resources.resource-type")}
                  value={activeFilter()}
                  onChange={(value) => setFilter(value as Filter)}
                  options={filterOptions()}
                />
              </Show>
              <TextField
                size="sm"
                class="resources-search"
                icon={<Icon name="icons/content/search" size={14} />}
                aria-label={t("resources.search")}
                placeholder={t(
                  props.world
                    ? "resources.search-datapacks"
                    : "resources.search-resources",
                )}
                value={search.text()}
                onChange={setQuery}
              />
              <Show when={updates().length} fallback={
                <Show when={nativeInstances}>
                  <Button size="sm" variant="outline" disabled={checking()} onClick={() => void checkUpdates()}>
                    {t(checking() ? "resources.checking-updates" : "resources.check-updates")}
                  </Button>
                </Show>
              }>
                <Button
                  size="sm"
                  variant="outline"
                  icon={<Icon name="icons/actions/download" />}
                  disabled={busy()}
                  onClick={() => applyUpdates(props.scope, updates())}
                >
                  {t("resources.update-all-count", { count: updates().length })}
                </Button>
              </Show>
              <Button
                size="sm"
                tone="accent"
                icon={<Icon name="icons/actions/add" />}
                data-preload-browse={props.entry.instance.id}
                onClick={() => navigate(`/browse/for/${props.entry.instance.id}`)}
              >
                {t("resources.add")}
              </Button>
            </div>
          }
        >
          <SelectionBar label={t("resources.selected", { count: count() })} clearLabel={t("resources.clear-selection")} onClear={clear}>
              <Show when={selectedUpdates().length}>
                <Button
                  size="sm"
                  variant="outline"
                  icon={<Icon name="icons/actions/download" />}
                  disabled={busy()}
                  onClick={() => applyUpdates(props.scope, selectedUpdates())}
                >
                  {t("resources.update-count", {
                    count: selectedUpdates().length,
                  })}
                </Button>
              </Show>
              <Button
                size="sm"
                variant="outline"
                disabled={busy()}
                onClick={() =>
                  setResourcesEnabled(
                    props.scope,
                    [...selectedSet()],
                    !anyEnabled(),
                  )
                }
              >
                {t(anyEnabled() ? "common.disable" : "common.enable")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                icon={<Icon name="icons/actions/copy" />}
                onClick={() => setTransferring({ items: all().filter((item) => selectedSet().has(item.id)), mode: "copy" })}
              >
                {t("resources.copy-to")}
              </Button>
              <Show when={[...selectedSet()].some((id) => removableIds().has(id))}>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy()}
                  icon={<Icon name="icons/actions/move" />}
                  onClick={() => setTransferring({ items: all().filter((item) => selectedSet().has(item.id)), mode: "move" })}
                >
                  {t("resources.move-to")}
                </Button>
              </Show>
              <Button
                size="sm"
                disabled={busy() || !canRemove([...selectedSet()])}
                tone="danger"
                icon={<Icon name="icons/actions/delete" />}
                onClick={() => { const ids = [...selectedSet()]; if (canRemove(ids)) setDeleting(ids); }}
              >
                {t("resources.remove-selected")}
              </Button>
          </SelectionBar>
        </Show>
      </div>

      <div data-vesta="resources-list" tabindex={0} ref={setViewport}>
        <Show
          when={rows().length}
          fallback={
            <EmptyState
              variant="inline"
              icon="icons/content/layers"
              title={t(
                query() ? "resources.no-matches" : "resources.none-installed",
              )}
              description={
                query()
                  ? t("resources.try-another-search")
                  : t("resources.add-resources-hint")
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
          <div data-vesta="table-scroll" class="resource-table">
            <div
              data-vesta="table"
              role="table"
              aria-label={t("resources.search-resources")}
              aria-colcount={6}
              aria-rowcount={rows().length + 1}
            >
              <VirtualList stagger
                items={rows()}
                key={(row) => row.id}
                rowHeight={44}
                    overscan={4}
                getHeight={(index) =>
                  rows()[index].kind === "pack"
                    ? 52
                    : rows()[index].kind === "own"
                      ? 36
                      : 44
                }
                scrollElement={viewport()}
                pinnedKey={menuId() ? `resource:${menuId()}` : null}
                rowRole="row"
                headerHeight={32}
                headerHook="table-header"
                bodyHook="table-body"
                header={
                  <div data-vesta="table-row" role="row" aria-rowindex={1}>
                    <div
                      data-vesta="table-head"
                      role="columnheader"
                      class="col-check"
                    >
                      <Checkbox
                        size="sm"
                        aria-label={t("resources.select-all")}
                        checked={allSelected()}
                        indeterminate={someSelected()}
                        onChange={(on) =>
                          setSelected((list) => selectVisible(list, ids(), on))
                        }
                      />
                    </div>
                    <div
                      data-vesta="table-head"
                      role="columnheader"
                      class="col-name"
                    >
                      {t("resources.name-column")}
                    </div>
                    <div
                      data-vesta="table-head"
                      role="columnheader"
                      class="col-version"
                    >
                      {t("resources.version-column")}
                    </div>
                    <div
                      data-vesta="table-head"
                      role="columnheader"
                      class="col-size"
                      data-numeric=""
                    >
                      {t("resources.size-column")}
                    </div>
                    <div
                      data-vesta="table-head"
                      role="columnheader"
                      class="col-enabled"
                    >
                      {t("resources.enabled-column")}
                    </div>
                    <div
                      data-vesta="table-head"
                      role="columnheader"
                      class="col-menu"
                    >
                      <span data-vesta="sr-only">
                        {t("resources.actions-column")}
                      </span>
                    </div>
                  </div>
                }
              >
                {(entry) => (
                  <Show
                    when={entry().kind === "resource"}
                    fallback={
                      <div
                        data-vesta="table-row"
                        role="presentation"
                        class={{
                          "resource-group-row": true,
                          "resource-pack-row": entry().kind === "pack",
                        }}
                      >
                        <div
                          data-vesta="table-cell"
                          role="cell"
                          aria-colspan={6}
                        >
                          <Show
                            when={entry().kind === "pack"}
                            fallback={
                              <div data-vesta="resource-group">
                                <Icon name="icons/content/layers" size={14} />
                                <strong>{t("resources.added-by-you")}</strong>
                                <span data-vesta="resource-group-count">
                                  {groups().own.length}
                                </span>
                              </div>
                            }
                          >
                            <div data-vesta="resource-pack-head">
                            <button
                              type="button"
                              data-vesta="resource-group"
                              aria-expanded={expanded() ? "true" : "false"}
                              onClick={() => setExpanded(!expanded())}
                            >
                              <Icon
                                name="icons/controls/chevron-down"
                                size={12}
                                class="resource-group-chevron"
                              />
                              <ResourceImage
                                src={props.entry.instance.image}
                                alt=""
                                loading="lazy"
                                decoding="async"
                                width={32}
                                height={32}
                              />
                              <strong>{pack()?.name}</strong>
                              <span data-vesta="resource-group-meta">
                                {t("resources.modpack-group", {
                                  version:
                                    pack()?.installedLabel ??
                                    pack()?.installed ??
                                    "",
                                })}
                              </span>
                              <span data-vesta="resource-group-count">
                                {groups().bundled.length}
                              </span>
                            </button>
                            <Show when={packTarget()}>
                              {(target) => (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  tone="accent"
                                  class="resource-pack-update"
                                  icon={<Icon name="icons/actions/download" size={14} />}
                                  disabled={busy()}
                                  onClick={() => setReviewing(target())}
                                >
                                  {t("versions.update-to", { version: target().label })}
                                </Button>
                              )}
                            </Show>
                            </div>
                          </Show>
                        </div>
                      </div>
                    }
                  >
                    {row(
                      () =>
                        (entry() as Extract<ListRow, { kind: "resource" }>)
                          .item,
                    )}
                  </Show>
                )}
              </VirtualList>
            </div>
          </div>
        </Show>
      </div>

      <Show when={transferring()}>
        {(transfer) => (
          <TransferDialog
            mode={transfer().mode}
            from={{ instanceId: props.entry.instance.id }}
            items={transfer().items.map((resource) => instanceItem(props.entry.instance.id, resource,
              nativeDetails(props.scope).rows.find((row) => String(row.id) === resource.id)?.remote_version_id || undefined))}
            onRemove={(moved) => removeResources(props.scope, moved.map((item) => item.ref))}
            onClose={(done) => { setTransferring(undefined); if (done) clear(); }} />
        )}
      </Show>
      <Show when={reviewing()}>
        {(release) => (
          <PackUpdateDialog instanceId={props.entry.instance.id} release={release()} busy={busy()} onClose={() => setReviewing(undefined)} />
        )}
      </Show>
      <Dialog
        closeLabel={t('nav.close')}
        title={t(
          deleting().length === 1
            ? "resources.remove-title-one"
            : "resources.remove-title-other",
          { count: deleting().length },
        )}
        size="sm"
        description={t("resources.remove-description")}
        open={deleting().length > 0}
        onOpenChange={(open) => {
          if (!open) setDeleting([]);
        }}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleting([])}>
              {t("common.cancel")}
            </Button>
            <Button
              tone="danger"
              disabled={busy() || !canRemove(deleting())}
              onClick={() => {
                if (!canRemove(deleting())) return;
                removeResources(props.scope, deleting());
                setSelected((list) =>
                  list.filter((id) => !deleting().includes(id)),
                );
                setDeleting([]);
              }}
            >
              {t("resources.remove-selected")}
            </Button>
          </>
        }
      />
    </div>
  );
}
