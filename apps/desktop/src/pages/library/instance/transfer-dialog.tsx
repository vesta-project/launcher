import { Button, Dialog, Select, TextField, toast } from "@vesta/ui";
import { For, Show, createEffect, createMemo, createSignal, onCleanup, untrack } from "solid-js";
import { EmptyLine } from "../../../components/empty-state";
import { Icon } from "../../../components/icon";
import { Metadata } from "../../../components/metadata";
import { buildTargetOptions } from "../../../features/browse/browse-targets";
import { cachedServerSoftware, serverSoftware } from "../../../features/browse/server-install";
import { instances } from "../../../features/instances/catalog";
import { formatSize } from "../../../features/instances/details";
import {
  checkItem, compareConflict, conflictChoices, runTransfer, targetSummary, transferConflict, type ConflictPolicy, type ConflictSide, type InfoMap, type TransferItem,
  type TransferMode, type TransferResult, type TransferTarget,
} from "../../../features/instances/resource-transfer";
import { loadItemInfo, loadTargetState, transferPorts } from "../../../features/instances/transfer-native";
import { invalidateServerResources } from "../../../features/servers/resources";
import { CONTENT_RESOURCES } from "../../../features/servers/server-resources";
import { serverSnapshots, useServerTopics } from "../../../features/servers/store";
import { t } from "../../../localization";
import type { MessageId } from "../../../localization/messages";
import { connectionLabels, serverImage, softwareText } from "../../browse/server-target-steps";

type RowStatus = { kind: "checking" | "ready" | "warning" | "incompatible"; text: string };
interface Row { value: string; target: TransferTarget; image?: string; meta: (string | undefined)[] }

/**
 * Copy or move resources to another instance or server; the menu already chose which. Pick a
 * place, like installing from Browse, and it goes. Each place says up front what can't go
 * there and why, with Browse's checks. It only stops to ask when something is already there,
 * some items can't go, or modpack resources would be copied instead of moved.
 */
export function TransferDialog(props: {
  items: TransferItem[];
  mode: TransferMode;
  /** The source, left out of the destinations. */
  from: { instanceId?: string; connectionId?: string };
  onRemove: (items: TransferItem[]) => Promise<unknown> | unknown;
  onClose: (done: boolean) => void;
}) {
  const [filter, setFilter] = createSignal("", { name: "transfer:filter" });
  const [picking, setPicking] = createSignal<string | undefined>(undefined, { name: "transfer:picking" });
  const [state, setState] = createSignal<TransferTarget | undefined>(undefined, { name: "transfer:target-state" });
  /** What to do about each conflict, by item key; skip unless the user picks otherwise. */
  const [choices, setChoices] = createSignal<Record<string, ConflictPolicy>>({}, { name: "transfer:choices" });
  const [running, setRunning] = createSignal(false, { name: "transfer:running" });
  const [result, setResult] = createSignal<TransferResult | undefined>(undefined, { name: "transfer:result" });
  const [info, setInfo] = createSignal<InfoMap | undefined>(undefined, { name: "transfer:info" });
  const [software, setSoftware] = createSignal<Record<string, string | null>>({}, { name: "transfer:software" });

  // Read once per opening, as Browse does: each project's details and versions, and each
  // reachable server's software (it decides whether mods or plugins can go there).
  let open = true;
  onCleanup(() => { open = false; });
  void loadItemInfo(untrack(() => props.items)).then((loaded) => { if (open) setInfo(loaded); });
  const options = createMemo(() => {
    const known = software();
    return buildTargetOptions({
      instances: instances().map((entry) => entry.instance).filter((entry) => entry.id !== props.from.instanceId),
      snapshots: serverSnapshots().filter((snapshot) => snapshot.connection.id !== props.from.connectionId),
      software: (id) => (id in known ? known[id] : cachedServerSoftware(id)),
      kind: "mod",
    });
  }, { name: "transfer:options" });
  // Servers connect only while something wants their status; listing them here is such a want.
  useServerTopics(() => options().servers.filter((option) => option.canInstall).map((option) => option.id), "status");
  const asked = new Set<string>();
  createEffect(() => serverSnapshots().filter((snapshot) => snapshot.state.phase === "online").map((snapshot) => snapshot.connection.id), (online) => {
    for (const id of online) {
      if (asked.has(id) || id === props.from.connectionId || cachedServerSoftware(id) !== undefined) continue;
      asked.add(id);
      void serverSoftware(id).then((value) => { if (open) setSoftware((current) => ({ ...current, [id]: value })); });
    }
  }, { name: "transfer:software-load" });

  const matches = (name: string) => name.toLowerCase().includes(filter().trim().toLowerCase());
  const instanceRows = createMemo((): Row[] => options().instances.filter((option) => matches(option.name)).map((option) => ({
    value: option.value, image: option.image, meta: [option.minecraftVersion, option.modloader],
    target: { kind: "instance", id: option.id, name: option.name, minecraftVersion: option.minecraftVersion, modloader: option.modloader },
  })), { name: "transfer:instance-rows" });
  const serverRows = createMemo((): Row[] => options().servers.filter((option) => option.canInstall && matches(option.name)).map((option) => ({
    value: option.value, image: serverImage(option),
    meta: [option.minecraftVersion ?? undefined, option.connection === "online" || option.software !== undefined ? softwareText(option.software) : undefined],
    target: { kind: "server", id: option.id, name: option.name, server: option },
  })), { name: "transfer:server-rows" });

  /** A reason for a place; server reasons name its software ("Paper can't run mods"). */
  const reasonText = (reason: MessageId, target: TransferTarget | undefined) =>
    t(reason, target?.kind === "server" ? { title: softwareText(target.server.software) } : {});
  const one = () => props.items.length === 1;
  const tracked = () => props.items.some((item) => item.project);
  const status = (row: Row): RowStatus => {
    if (picking() === row.value || (tracked() && !info())) return { kind: "checking", text: t("browse.status-checking") };
    const summary = targetSummary(props.items, row.target, info() ?? new Map());
    if (summary.blocked && summary.reason && (one() || summary.blocked === props.items.length))
      return { kind: "incompatible", text: reasonText(summary.reason, row.target) };
    if (summary.blocked) return { kind: "warning", text: t("transfer.some-blocked", { count: summary.blocked, total: props.items.length }) };
    return { kind: "ready", text: t("browse.status-ready") };
  };

  /** Items that can't go or come with a warning, for a place. */
  const notesFor = (target: TransferTarget) => props.items.flatMap((item) => {
    const check = checkItem(item, target, info()?.get(item.key));
    const text: MessageId | undefined = check.ok ? check.warning : check.reason;
    return text ? [{ item, text, blocked: !check.ok }] : [];
  });
  const conflictsFor = (target: TransferTarget) => props.items.filter((item) => transferConflict(item, target)).length;
  const notes = createMemo(() => { const target = state(); return target ? notesFor(target) : []; }, { name: "transfer:notes" });
  const blocked = () => notes().filter((note) => note.blocked).length;
  const packCount = () => (props.mode === "move" ? props.items.filter((item) => !item.movable).length : 0);
  /** Each item that would land on something already there: both sides and what can be done. */
  const conflictRows = createMemo(() => {
    const target = state();
    if (!target) return [];
    return props.items.flatMap((item) => {
      const check = checkItem(item, target, info()?.get(item.key));
      const conflict = check.ok ? transferConflict(item, target) : undefined;
      if (!check.ok || !conflict) return [];
      return [{ item, ...compareConflict(item, conflict), options: conflictChoices(target, check.route, conflict) }];
    });
  }, { name: "transfer:conflict-rows" });
  const choiceOf = (item: TransferItem) => choices()[item.key] ?? "skip";
  /** "Set all" applies a choice to every conflict that offers it. */
  const setAll = (value: ConflictPolicy) => setChoices((current) => ({
    ...current,
    ...Object.fromEntries(conflictRows().filter((row) => row.options.includes(value)).map((row) => [row.item.key, value])),
  }));
  const choiceLabels: Record<ConflictPolicy, MessageId> = { skip: "transfer.conflict-skip", replace: "transfer.conflict-replace", keep: "transfer.conflict-keep" };
  /** A side's version, from the file or the project's version list. */
  const versionOf = (item: TransferItem, file: ConflictSide) =>
    file.version ?? (file.versionId ? info()?.get(item.key)?.versions?.find((version) => version.id === file.versionId)?.version_number : undefined);
  /**
   * One line per conflict. Versions when both are known; the file only when they aren't,
   * and then just what differs (the size when the names match).
   */
  const conflictText = (row: ReturnType<typeof conflictRows>[number]) => {
    const here = versionOf(row.item, row.here);
    const there = versionOf(row.item, row.there);
    const size = (file: ConflictSide) => (file.sizeKb === undefined ? "?" : formatSize(file.sizeKb));
    if (row.same) return here ? t("transfer.conflict-same-version", { version: here }) : t("transfer.conflict-same-file");
    if (here && there && here !== there) return t("transfer.conflict-versions", { here, there });
    if (row.here.filename.toLowerCase() === row.there.filename.toLowerCase())
      return t("transfer.conflict-versions", { here: size(row.here), there: size(row.there) });
    return t("transfer.conflict-versions", { here: row.here.filename, there: row.there.filename });
  };

  const run = async (chosen: TransferTarget) => {
    if (running()) return;
    setRunning(true);
    try {
      const outcome = await runTransfer(props.items, chosen, props.mode, transferPorts(props.onRemove), choiceOf, info() ?? new Map());
      if (chosen.kind === "server") invalidateServerResources(chosen.id, CONTENT_RESOURCES);
      const done = outcome.copied.length + outcome.moved.length;
      const partial = outcome.imported && outcome.imported.added + outcome.imported.duplicates < outcome.imported.items.length;
      if (!outcome.skipped.length && !partial) {
        toast.show({ title: t(props.mode === "move" ? "transfer.moved" : "transfer.copied", { count: done, target: chosen.name }), tone: "success" });
        props.onClose(true);
        return;
      }
      // Something stayed behind: say what and why instead of closing.
      setState(chosen);
      setResult(outcome);
    } finally {
      setRunning(false);
    }
  };

  /** Read what the place already has; go straight away unless there is something to decide. */
  const choose = async (row: Row) => {
    if (picking() || running()) return;
    setPicking(row.value);
    try {
      const loaded = await loadTargetState(row.target);
      if (!open) return;
      // Decide from what was just read, not from state that may not have settled yet.
      const ask = notesFor(loaded).some((note) => note.blocked) || conflictsFor(loaded) > 0 || packCount() > 0;
      if (ask) setState(loaded);
      else await run(loaded);
    } catch {
      toast.show({ title: t("transfer.target-unreadable", { target: row.target.name }), tone: "danger" });
    } finally {
      setPicking(undefined);
    }
  };
  const back = () => { setState(undefined); setChoices({}); };

  const title = () => {
    const target = state()?.name;
    const id = props.mode === "move" ? (target ? "transfer.title-move-to" : "transfer.title-move") : (target ? "transfer.title-to" : "transfer.title");
    return t(id, { count: props.items.length, name: props.items[0]?.name ?? "", target: target ?? "" });
  };

  const list = (rows: Row[]) => (
    <ul data-vesta="browse-picker-list">
      <For each={rows} keyed={(row) => row.value}>
        {(row) => {
          const current = () => status(row());
          const server = () => (row().target.kind === "server" ? (row().target as Extract<TransferTarget, { kind: "server" }>).server : undefined);
          const offline = () => !!server() && server()!.connection !== "online";
          return (
            <li data-vesta="browse-picker-row" data-status={current().kind}>
              <button
                type="button"
                data-vesta="browse-picker-choice"
                disabled={offline() || current().kind === "incompatible" || (!!picking() && picking() !== row().value) || running()}
                aria-busy={picking() === row().value ? "true" : undefined}
                onClick={() => void choose(row())}
              >
                <img data-vesta="browse-picker-icon" src={row().image} alt="" loading="lazy" decoding="async" />
                <span data-vesta="browse-picker-text">
                  <strong>{row().target.name}</strong>
                  <span><Metadata parts={row().meta} /></span>
                </span>
                <Show when={server()}>
                  {(target) => (
                    <span data-vesta="browse-picker-connection" data-state={target().connection}>
                      {t(connectionLabels[target().connection])}
                    </span>
                  )}
                </Show>
                <Show when={!offline()}>
                  <span data-vesta="browse-picker-status" data-status={current().kind}>{current().text}</span>
                </Show>
              </button>
            </li>
          );
        }}
      </For>
    </ul>
  );

  const footer = () => (
    <Show when={!result()} fallback={<Button tone="accent" onClick={() => props.onClose(true)}>{t("transfer.done")}</Button>}>
      <Show when={state()} fallback={<Button variant="ghost" onClick={() => props.onClose(false)}>{t("common.cancel")}</Button>}>
        {(target) => (
          <>
            <Button variant="ghost" disabled={running()} onClick={back}>{t("common.back")}</Button>
            <Button tone="accent" disabled={running() || blocked() === props.items.length} onClick={() => void run(target())}>
              {t(props.mode === "move" ? "transfer.move-action" : "transfer.copy-action")}
            </Button>
          </>
        )}
      </Show>
    </Show>
  );

  return (
    <Dialog
      open
      size="md"
      closeLabel={t("nav.close")}
      title={title()}
      onOpenChange={(value) => { if (!value && !running()) props.onClose(!!result()); }}
      footer={footer()}
    >
      <Show when={!result()} fallback={
        <div data-vesta="transfer-form">
          <p data-vesta="transfer-note">
            {t(props.mode === "move" ? "transfer.moved" : "transfer.copied", { count: result()!.copied.length + result()!.moved.length, target: state()?.name ?? "" })}
          </p>
          <Show when={result()!.imported}>
            {(imported) => (
              <p data-vesta="transfer-note">
                {t("transfer.imported", { added: imported().added, existing: imported().duplicates, skipped: imported().skipped })}
                <Show when={props.mode === "move" && imported().added + imported().duplicates < imported().items.length}>
                  {" "}{t("transfer.originals-kept")}
                </Show>
              </p>
            )}
          </Show>
          <ul data-vesta="transfer-skipped">
            <For each={result()!.skipped}>
              {(entry) => (
                <li data-blocked="">
                  <strong>{entry.item.name}</strong>
                  <span>{reasonText(entry.reason, state())}</span>
                </li>
              )}
            </For>
          </ul>
        </div>
      }>
        <Show when={state()} fallback={
          <div data-vesta="browse-picker">
            <TextField
              size="sm"
              aria-label={t("browse.picker-search-any")}
              placeholder={t("browse.picker-search-any")}
              icon={<Icon name="icons/content/search" size={14} />}
              value={filter()}
              onChange={setFilter}
            />
            <div data-vesta="browse-picker-sections">
              <section data-vesta="browse-picker-section">
                <h3 data-vesta="browse-picker-heading">{t("browse.picker-instances")}</h3>
                {list(instanceRows())}
                <Show when={!instanceRows().length}><EmptyLine>{t("browse.picker-empty")}</EmptyLine></Show>
              </section>
              <section data-vesta="browse-picker-section" data-kind="servers">
                <h3 data-vesta="browse-picker-heading">{t("browse.picker-servers")}</h3>
                {list(serverRows())}
                <Show when={!serverRows().length}><EmptyLine>{t("browse.picker-servers-empty")}</EmptyLine></Show>
              </section>
            </div>
          </div>
        }>
          <div data-vesta="transfer-form">
            <Show when={notes().length}>
              <ul data-vesta="transfer-skipped">
                <For each={notes()}>
                  {(note) => (
                    <li data-blocked={note.blocked ? "" : undefined}>
                      <strong>{note.item.name}</strong>
                      <span>{reasonText(note.text, state())}</span>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
            <Show when={conflictRows().length}>
              <section data-vesta="transfer-conflicts">
                <div data-vesta="transfer-conflicts-head">
                  <h3>{t("transfer.conflicts-found", { count: conflictRows().length })}</h3>
                  <Show when={conflictRows().length > 1}>
                    <Select
                      size="sm"
                      aria-label={t("transfer.conflict-all")}
                      placeholder={t("transfer.conflict-all")}
                      onChange={(value) => setAll(value as ConflictPolicy)}
                      options={(["skip", "replace", "keep"] as const)
                        .filter((value) => conflictRows().some((row) => row.options.includes(value)))
                        .map((value) => ({ value, label: t(choiceLabels[value]) }))}
                    />
                  </Show>
                </div>
                <ul data-vesta="transfer-conflict-list">
                  <For each={conflictRows()} keyed={(row) => row.item.key}>
                    {(row) => (
                      <li data-vesta="transfer-conflict">
                        <div data-vesta="transfer-conflict-text">
                          <strong>{row().item.name}</strong>
                          <span>{conflictText(row())}</span>
                        </div>
                        <div data-vesta="transfer-conflict-choice">
                          <Select
                          size="sm"
                          aria-label={t("transfer.conflict-choice", { name: row().item.name })}
                          value={choiceOf(row().item)}
                          onChange={(value) => setChoices((current) => ({ ...current, [row().item.key]: value as ConflictPolicy }))}
                          options={row().options.map((value) => ({ value, label: t(choiceLabels[value]) }))}
                          />
                        </div>
                      </li>
                    )}
                  </For>
                </ul>
              </section>
            </Show>
            <Show when={packCount()}>
              <p data-vesta="transfer-note">{t("transfer.pack-copied", { count: packCount() })}</p>
            </Show>
          </div>
        </Show>
      </Show>
    </Dialog>
  );
}
