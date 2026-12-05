import { Button, Dialog, SegmentedControl, Select, toast } from "@vesta/ui";
import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { Metadata } from "../../../components/metadata";
import { buildTargetOptions } from "../../../features/browse/browse-targets";
import { cachedServerSoftware, serverSoftware } from "../../../features/browse/server-install";
import { instances } from "../../../features/instances/catalog";
import {
  runTransfer, transferConflict, transferRoute, type ConflictPolicy, type SkipReason, type TransferItem, type TransferMode,
  type TransferResult, type TransferTarget,
} from "../../../features/instances/resource-transfer";
import { loadTargetState, transferPorts } from "../../../features/instances/transfer-native";
import { invalidateServerResources } from "../../../features/servers/resources";
import { CONTENT_RESOURCES } from "../../../features/servers/server-resources";
import { serverSnapshots } from "../../../features/servers/store";
import { t } from "../../../localization";

/**
 * Copy or move resources from an instance or a server to another instance or server. Tracked
 * resources install there from their provider in a version that fits; other files are copied.
 * Anything already there is skipped unless the user picks replace or keep both, and every
 * skipped item is listed with its reason.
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
  const options = createMemo(() => buildTargetOptions({
    instances: instances().map((entry) => entry.instance).filter((entry) => entry.id !== props.from.instanceId),
    snapshots: serverSnapshots().filter((snapshot) => snapshot.connection.id !== props.from.connectionId),
    software: cachedServerSoftware,
    kind: "mod",
  }), { name: "transfer:options" });
  const selectOptions = createMemo(() => [
    ...options().instances.map((option) => ({ value: option.value, label: option.name, description: <Metadata parts={[option.minecraftVersion, option.modloader]} /> })),
    ...options().servers.filter((option) => option.canInstall).map((option) => ({
      value: option.value, label: option.name, disabled: option.unreachable,
      description: <Metadata parts={[t("transfer.server"), option.minecraftVersion, option.software ?? undefined]} />,
    })),
  ], { name: "transfer:select-options" });

  // Read what the destination already has once it is picked; conflicts come from this.
  createEffect(targetValue, (value) => {
    setState(undefined);
    const instance = options().instances.find((option) => option.value === value);
    const server = options().servers.find((option) => option.value === value);
    const base = instance
      ? { kind: "instance" as const, id: instance.id, name: instance.name, minecraftVersion: instance.minecraftVersion, modloader: instance.modloader }
      : server ? { kind: "server" as const, id: server.id, name: server.name, target: { minecraftVersion: server.minecraftVersion, software: server.software } } : undefined;
    if (!base) return;
    void loadTargetState(base).then((loaded) => { if (targetValue() === value) setState(loaded); }, () => {
      if (targetValue() === value) toast.show({ title: t("transfer.target-unreadable", { target: base.name }), tone: "danger" });
    });
  });

  const movable = () => props.items.some((item) => item.movable);
  const blocked = () => { const target = state(); return target ? props.items.filter((item) => typeof transferRoute(item, target) === "object").length : 0; };
  const conflicts = () => { const target = state(); return target ? props.items.filter((item) => transferConflict(item, target)).length : 0; };
  const packCount = () => props.items.filter((item) => !item.movable).length;

  const run = async () => {
    const chosen = state();
    if (!chosen || running()) return;
    setRunning(true);
    try {
      // Server software decides plugin and mod versions; read it fresh rather than from the cache.
      const resolved: TransferTarget = chosen.kind === "server" && !chosen.target.software
        ? { ...chosen, target: { ...chosen.target, software: await serverSoftware(chosen.id).catch(() => null) } }
        : chosen;
      const outcome = await runTransfer(props.items, resolved, mode(), transferPorts(props.onRemove), policy());
      if (resolved.kind === "server") invalidateServerResources(resolved.id, CONTENT_RESOURCES);
      const done = outcome.copied.length + outcome.moved.length;
      const partial = outcome.imported && outcome.imported.added + outcome.imported.duplicates < outcome.imported.items.length;
      if (!outcome.skipped.length && !partial) {
        toast.show({ title: t(mode() === "move" ? "transfer.moved" : "transfer.copied", { count: done, target: resolved.name }), tone: "success" });
        props.onClose(true);
        return;
      }
      // Something stayed behind: say what and why instead of closing.
      setResult(outcome);
    } finally {
      setRunning(false);
    }
  };

  const reasonText = (reason: SkipReason) => t(`transfer.reason-${reason}`);
  return (
    <Dialog
      open
      size="sm"
      closeLabel={t("nav.close")}
      title={t(mode() === "move" ? "transfer.title-move" : "transfer.title", { count: props.items.length })}
      onOpenChange={(open) => { if (!open && !running()) props.onClose(!!result()); }}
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
          <Show when={blocked()}>
            <p data-vesta="transfer-note">{t("transfer.cannot-go", { count: blocked() })}</p>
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
                  <li>
                    <strong>{entry.item.name}</strong>
                    <span>{reasonText(entry.reason)}</span>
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
