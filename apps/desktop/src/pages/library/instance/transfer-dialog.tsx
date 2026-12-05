import { Button, Dialog, SegmentedControl, Select, toast } from "@vesta/ui";
import { Show, createMemo, createSignal } from "solid-js";
import { Metadata } from "../../../components/metadata";
import { installResourceAndWait } from "../../../features/browse/browse-api";
import type { SourceId } from "../../../features/browse/browse-model";
import { loadProject, loadVersions } from "../../../features/browse/browse-projects";
import { buildTargetOptions } from "../../../features/browse/browse-targets";
import { cachedServerSoftware, serverSoftware } from "../../../features/browse/server-install";
import { instances } from "../../../features/instances/catalog";
import { removeResources, type InstalledResource } from "../../../features/instances/details";
import { nativeDetails } from "../../../features/instances/native-details";
import {
  movable, runTransfer, transferBlocker, type TransferMode, type TransferTarget,
} from "../../../features/instances/resource-transfer";
import { invalidateServerResources } from "../../../features/servers/resources";
import { CONTENT_RESOURCES } from "../../../features/servers/server-resources";
import { serverCommand, serverSnapshots } from "../../../features/servers/store";
import { t } from "../../../localization";

/**
 * Copy or move the selected resources to another instance or a server. Each one is installed
 * there from its provider in a version that fits; pack resources are always copied.
 */
export function TransferDialog(props: { instanceId: string; scope: string; items: InstalledResource[]; onClose: (done: boolean) => void }) {
  const [mode, setMode] = createSignal<TransferMode>("copy", { name: "transfer:mode" });
  const [targetValue, setTargetValue] = createSignal<string>("", { name: "transfer:target" });
  const [running, setRunning] = createSignal(false, { name: "transfer:running" });
  const options = createMemo(() => buildTargetOptions({
    instances: instances().map((entry) => entry.instance).filter((entry) => entry.id !== props.instanceId),
    snapshots: serverSnapshots(),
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
  const target = (): TransferTarget | undefined => {
    const value = targetValue();
    const instance = options().instances.find((option) => option.value === value);
    if (instance) return { kind: "instance", id: instance.id, name: instance.name, minecraftVersion: instance.minecraftVersion, modloader: instance.modloader };
    const server = options().servers.find((option) => option.value === value);
    return server ? { kind: "server", id: server.id, name: server.name, target: { minecraftVersion: server.minecraftVersion, software: server.software } } : undefined;
  };
  const canMove = () => props.items.some(movable);
  const blockedCount = () => { const value = target(); return value ? props.items.filter((item) => transferBlocker(item, value)).length : 0; };
  const packCount = () => props.items.filter((item) => !movable(item)).length;
  const versionOf = (resource: InstalledResource) =>
    nativeDetails(props.scope).rows.find((row) => String(row.id) === resource.id)?.remote_version_id || undefined;

  const run = async () => {
    const chosen = target();
    if (!chosen || running()) return;
    setRunning(true);
    try {
      // Server software decides plugin and mod versions; read it fresh rather than from the cache.
      const resolved: TransferTarget = chosen.kind === "server"
        ? { ...chosen, target: { ...chosen.target, software: chosen.target.software ?? await serverSoftware(chosen.id).catch(() => null) } }
        : chosen;
      const result = await runTransfer(props.items.map((resource) => ({ resource, versionId: versionOf(resource) })), resolved, mode(), {
        versions: (source, id) => loadVersions(source as SourceId, id),
        project: (source, id) => loadProject(source as SourceId, id),
        // Wait for each copy to really land; a move removes the original afterwards.
        installInstance: (instanceId, project, version, type) => installResourceAndWait({ instanceId, project, version, type }),
        installServer: async (id, request) => {
          const change = await serverCommand((api) => api.contentInstall(id, request, crypto.randomUUID()));
          if (change.error || change.state === 'cancelled') throw new Error(change.error ?? 'cancelled');
        },
        remove: (resources) => removeResources(props.scope, resources.map((item) => item.id)),
      });
      if (resolved.kind === "server" && (result.copied.length || result.moved.length)) invalidateServerResources(resolved.id, CONTENT_RESOURCES);
      const done = result.copied.length + result.moved.length;
      toast.show({
        title: t(mode() === "move" ? "transfer.moved" : "transfer.copied", { count: done, target: resolved.name }),
        description: result.skipped.length ? t("transfer.skipped", { count: result.skipped.length }) : undefined,
        tone: done ? (result.skipped.length ? "warning" : "success") : "danger",
      });
      props.onClose(done > 0);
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
      onOpenChange={(open) => { if (!open && !running()) props.onClose(false); }}
      footer={
        <>
          <Button variant="ghost" disabled={running()} onClick={() => props.onClose(false)}>{t("common.cancel")}</Button>
          <Button tone="accent" disabled={!target() || running() || blockedCount() === props.items.length} onClick={() => void run()}>
            {t(mode() === "move" ? "transfer.move-action" : "transfer.copy-action")}
          </Button>
        </>
      }
    >
      <div data-vesta="transfer-form">
        <Show when={canMove()}>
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
        <Show when={mode() === "move" && packCount()}>
          <p data-vesta="transfer-note">{t("transfer.pack-copied", { count: packCount() })}</p>
        </Show>
        <Show when={blockedCount()}>
          <p data-vesta="transfer-note">{t("transfer.cannot-go", { count: blockedCount() })}</p>
        </Show>
        <p data-vesta="transfer-note">{t("transfer.versions-note")}</p>
      </div>
    </Dialog>
  );
}
