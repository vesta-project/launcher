import { Button, Dialog, SegmentedControl, Select, toast } from "@vesta/ui";
import { For, Show, createEffect, createMemo, createSignal, onCleanup, untrack } from "solid-js";
import { Metadata } from "../../../components/metadata";
import { buildTargetOptions } from "../../../features/browse/browse-targets";
import { cachedServerSoftware, serverSoftware } from "../../../features/browse/server-install";
import { instances } from "../../../features/instances/catalog";
import {
  checkItem, runTransfer, targetSummary, transferConflict, type ConflictPolicy, type InfoMap, type TransferItem,
  type TransferMode, type TransferResult, type TransferTarget,
} from "../../../features/instances/resource-transfer";
import { loadItemInfo, loadTargetState, transferPorts } from "../../../features/instances/transfer-native";
import { invalidateServerResources } from "../../../features/servers/resources";
import { CONTENT_RESOURCES } from "../../../features/servers/server-resources";
import { serverSnapshots } from "../../../features/servers/store";
import { t } from "../../../localization";
import type { MessageId } from "../../../localization/messages";

/**
 * Copy or move resources from an instance or a server to another instance or server. Each
 * destination says up front what can't go there and why, with the same checks as installing
 * from Browse. Tracked resources install there from their provider in a version that fits;
 * other files are copied. Anything already there is skipped unless the user picks replace or
 * keep both, and every skipped item is listed with its reason.
 */
export function TransferDialog(props: {
  items: TransferItem[];
  /** The source, left out of the destinations. */
  from: { instanceId?: string; connectionId?: string };
  onRemove: (items: TransferItem[]) => Promise<unknown> | unknown;
  onClose: (done: boolean) => void;
}) {
  const [mode, setMode] = createSignal<TransferMode>("copy", { name: "transfer:mode" });
  const [targetValue, setTargetValue] = createSignal<string>("", { name: "transfer:target" });
  const [state, setState] = createSignal<TransferTarget | undefined>(undefined, { name: "transfer:target-state" });
  const [policy, setPolicy] = createSignal<ConflictPolicy>("skip", { name: "transfer:policy" });
  const [running, setRunning] = createSignal(false, { name: "transfer:running" });
  const [result, setResult] = createSignal<TransferResult | undefined>(undefined, { name: "transfer:result" });
  const [info, setInfo] = createSignal<InfoMap | undefined>(undefined, { name: "transfer:info" });
  const [software, setSoftware] = createSignal<Record<string, string | null>>({}, { name: "transfer:software" });

  // Read once per opening, as Browse does: each project's details and versions, and each
  // reachable server's software (it decides whether mods or plugins can go there).
  let open = true;
  onCleanup(() => { open = false; });
  void loadItemInfo(untrack(() => props.items)).then((loaded) => { if (open) setInfo(loaded); });
  for (const snapshot of untrack(serverSnapshots)) {
    const id = snapshot.connection.id;
    if (id === untrack(() => props.from.connectionId) || snapshot.state.phase !== "online" || cachedServerSoftware(id) !== undefined) continue;
    void serverSoftware(id).then((value) => { if (open) setSoftware((current) => ({ ...current, [id]: value })); });
  }

  const options = createMemo(() => {
    const known = software();
    return buildTargetOptions({
      instances: instances().map((entry) => entry.instance).filter((entry) => entry.id !== props.from.instanceId),
      snapshots: serverSnapshots().filter((snapshot) => snapshot.connection.id !== props.from.connectionId),
      software: (id) => (id in known ? known[id] : cachedServerSoftware(id)),
      kind: "mod",
    });
  }, { name: "transfer:options" });
  const targets = createMemo(() => [
    ...options().instances.map((option): [string, TransferTarget] => [option.value,
      { kind: "instance", id: option.id, name: option.name, minecraftVersion: option.minecraftVersion, modloader: option.modloader }]),
    ...options().servers.filter((option) => option.canInstall).map((option): [string, TransferTarget] => [option.value,
      { kind: "server", id: option.id, name: option.name, server: option }]),
  ], { name: "transfer:targets" });

  const tracked = () => props.items.some((item) => item.project);
  /** What a destination row says: nothing when all fits, else how many can't go and why. */
  const rowNote = (target: TransferTarget) => {
    if (tracked() && !info()) return { text: t("browse.status-checking"), blocked: 0 };
    const summary = targetSummary(props.items, target, info() ?? new Map());
    if (!summary.blocked || !summary.reason) return { text: undefined, blocked: 0 };
    return {
      text: t("transfer.target-blocked", { count: summary.blocked, total: props.items.length, reason: t(summary.reason) }),
      blocked: summary.blocked,
    };
  };
  const selectOptions = createMemo(() => targets().map(([value, target]) => {
    const note = rowNote(target);
    const server = target.kind === "server" ? target.server : undefined;
    const parts = target.kind === "instance"
      ? [target.minecraftVersion, target.modloader]
      : [t("transfer.server"), server!.minecraftVersion ?? undefined, server!.software ?? undefined];
    return {
      value, label: target.name,
      disabled: note.blocked === props.items.length || (server ? server.connection !== "online" : false),
      description: <Metadata parts={[...parts, note.text]} />,
    };
  }), { name: "transfer:select-options" });

  // Read what the destination already has once it is picked; conflicts come from this.
  createEffect(targetValue, (value) => {
    setState(undefined);
    const base = targets().find(([key]) => key === value)?.[1];
    if (!base) return;
    void loadTargetState(base).then((loaded) => { if (targetValue() === value) setState(loaded); }, () => {
      if (targetValue() === value) toast.show({ title: t("transfer.target-unreadable", { target: base.name }), tone: "danger" });
    });
  });

  const movable = () => props.items.some((item) => item.movable);
  /** Items that can't go or come with a warning, for the chosen destination. */
  const notes = createMemo(() => {
    const target = state();
    if (!target) return [];
    return props.items.flatMap((item) => {
      const check = checkItem(item, target, info()?.get(item.key));
      const text: MessageId | undefined = check.ok ? check.warning : check.reason;
      return text ? [{ item, text, blocked: !check.ok }] : [];
    });
  }, { name: "transfer:notes" });
  const blocked = () => notes().filter((note) => note.blocked).length;
  const conflicts = () => { const target = state(); return target ? props.items.filter((item) => transferConflict(item, target)).length : 0; };
  const packCount = () => props.items.filter((item) => !item.movable).length;

  const run = async () => {
    const chosen = state();
    if (!chosen || running()) return;
    setRunning(true);
    try {
      const outcome = await runTransfer(props.items, chosen, mode(), transferPorts(props.onRemove), policy(), info() ?? new Map());
      if (chosen.kind === "server") invalidateServerResources(chosen.id, CONTENT_RESOURCES);
      const done = outcome.copied.length + outcome.moved.length;
      const partial = outcome.imported && outcome.imported.added + outcome.imported.duplicates < outcome.imported.items.length;
      if (!outcome.skipped.length && !partial) {
        toast.show({ title: t(mode() === "move" ? "transfer.moved" : "transfer.copied", { count: done, target: chosen.name }), tone: "success" });
        props.onClose(true);
        return;
      }
      // Something stayed behind: say what and why instead of closing.
      setResult(outcome);
    } finally {
      setRunning(false);
    }
  };

  return (
    <Dialog
      open
      size="sm"
      closeLabel={t("nav.close")}
      title={t(mode() === "move" ? "transfer.title-move" : "transfer.title", { count: props.items.length })}
      onOpenChange={(value) => { if (!value && !running()) props.onClose(!!result()); }}
      footer={
        <Show when={!result()} fallback={<Button tone="accent" onClick={() => props.onClose(true)}>{t("transfer.done")}</Button>}>
          <Button variant="ghost" disabled={running()} onClick={() => props.onClose(false)}>{t("common.cancel")}</Button>
          <Button tone="accent" disabled={!state() || running() || blocked() === props.items.length} onClick={() => void run()}>
            {t(mode() === "move" ? "transfer.move-action" : "transfer.copy-action")}
          </Button>
        </Show>
      }
    >
      <Show when={result()} fallback={
        <div data-vesta="transfer-form">
          <Show when={movable()}>
            <SegmentedControl
              size="sm"
              aria-label={t("transfer.mode")}
              value={mode()}
              onChange={(value) => setMode(value as TransferMode)}
              options={[
                { value: "copy", label: t("transfer.copy") },
                { value: "move", label: t("transfer.move") },
              ]}
            />
          </Show>
          <Select
            size="sm"
            label={t("transfer.destination")}
            placeholder={t("transfer.choose-destination")}
            value={targetValue() || undefined}
            onChange={setTargetValue}
            options={selectOptions()}
          />
          <Show when={notes().length}>
            <ul data-vesta="transfer-skipped">
              <For each={notes()}>
                {(note) => (
                  <li data-blocked={note.blocked ? "" : undefined}>
                    <strong>{note.item.name}</strong>
                    <span>{t(note.text)}</span>
                  </li>
                )}
              </For>
            </ul>
          </Show>
          <Show when={conflicts()}>
            <p data-vesta="transfer-note">{t("transfer.already-there", { count: conflicts() })}</p>
            <SegmentedControl
              size="sm"
              aria-label={t("transfer.conflicts")}
              value={policy()}
              onChange={(value) => setPolicy(value as ConflictPolicy)}
              options={[
                { value: "skip", label: t("transfer.conflict-skip") },
                { value: "replace", label: t("transfer.conflict-replace") },
                ...(state()?.kind === "server" ? [{ value: "keep", label: t("transfer.conflict-keep") }] : []),
              ]}
            />
          </Show>
          <Show when={mode() === "move" && packCount()}>
            <p data-vesta="transfer-note">{t("transfer.pack-copied", { count: packCount() })}</p>
          </Show>
          <p data-vesta="transfer-note">{t("transfer.versions-note")}</p>
        </div>
      }>
        {(outcome) => (
          <div data-vesta="transfer-form">
            <p data-vesta="transfer-note">
              {t(mode() === "move" ? "transfer.moved" : "transfer.copied", { count: outcome().copied.length + outcome().moved.length, target: state()?.name ?? "" })}
            </p>
            <Show when={outcome().imported}>
              {(imported) => (
                <p data-vesta="transfer-note">
                  {t("transfer.imported", { added: imported().added, existing: imported().duplicates, skipped: imported().skipped })}
                  <Show when={mode() === "move" && imported().added + imported().duplicates < imported().items.length}>
                    {" "}{t("transfer.originals-kept")}
                  </Show>
                </p>
              )}
            </Show>
            <ul data-vesta="transfer-skipped">
              <For each={outcome().skipped}>
                {(entry) => (
                  <li data-blocked="">
                    <strong>{entry.item.name}</strong>
                    <span>{t(entry.reason)}</span>
                  </li>
                )}
              </For>
            </ul>
          </div>
        )}
      </Show>
    </Dialog>
  );
}
