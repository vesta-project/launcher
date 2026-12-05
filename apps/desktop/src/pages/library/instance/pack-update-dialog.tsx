import { Button, Dialog } from "@vesta/ui";
import { For, Show, createEffect, createSignal, untrack } from "solid-js";
import { Icon } from "../../../components/icon";
import {
  applyEngineVersion,
  previewPackUpdate,
  versionStore,
  type LinkedPack,
  type PackRelease,
  type UpdatePreview,
} from "../../../features/instances/versions";
import { t } from "../../../localization";
import "./versions-tab.css";

/** Releases are ordered newest first, so a larger index than the installed one is older. */
export function changeKind(pack: LinkedPack | undefined, release: PackRelease): "update" | "downgrade" | "switch" {
  if (!pack) return "switch";
  const installed = pack.releases.findIndex((item) => item.id === pack.installed);
  const target = pack.releases.findIndex((item) => item.id === release.id);
  if (installed < 0 || target < 0) return "switch";
  return target < installed ? "update" : "downgrade";
}

export const loaderName = (id: string) =>
  id === "neoforge" ? "NeoForge" : id ? id.charAt(0).toUpperCase() + id.slice(1) : "";

/** "3 added · 4 updated" for reviews that know their file changes; empty otherwise. */
function changeSummary(data: UpdatePreview): string {
  const parts = [
    data.added?.length ? t("linking.preview-count-added", { count: data.added.length }) : "",
    data.removed?.length ? t("linking.preview-count-removed", { count: data.removed.length }) : "",
    data.updated?.length ? t("linking.preview-count-updated", { count: data.updated.length }) : "",
  ].filter(Boolean);
  return parts.join(" · ");
}

const FILE_LIMIT = 50;
const changedFiles = (data: UpdatePreview) => [...(data.added ?? []), ...(data.updated ?? []), ...(data.removed ?? [])];

/**
 * Review and apply a move to another release of the instance's linked pack. The Versions tab
 * and the pack group on Resources open this same dialog.
 */
export function PackUpdateDialog(props: { instanceId: string; release: PackRelease; busy: boolean; onClose: () => void }) {
  const store = versionStore(untrack(() => props.instanceId));
  const pack = () => store.state().pack;
  const kind = () => changeKind(pack(), props.release);
  const [preview, setPreview] = createSignal<UpdatePreview | undefined>(undefined, { name: "pack-update:preview" });
  createEffect(
    () => props.release,
    (release) => {
      setPreview(undefined);
      const current = untrack(pack);
      if (!current) return;
      let stale = false;
      void previewPackUpdate(current, release).then((data) => {
        if (!stale) setPreview(data);
      });
      return () => {
        stale = true;
      };
    },
  { name: "pack-update:preview-effect" },
  );
  return (
    <Dialog
      closeLabel={t("nav.close")}
      title={t(`linking.preview-title-${kind()}`, { version: props.release.label })}
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
      footer={
        <>
          <Button variant="ghost" onClick={() => props.onClose()}>
            {t("common.cancel")}
          </Button>
          <Button
            tone={kind() === "downgrade" ? "danger" : "accent"}
            disabled={props.busy}
            onClick={() => {
              void applyEngineVersion(props.instanceId, props.release, props.release.id);
              props.onClose();
            }}
          >
            {t(`linking.preview-apply-${kind()}`)}
          </Button>
        </>
      }
    >
      {/* Only what actually changes: an unchanged game or loader is noise. */}
      <dl data-vesta="version-comparison">
        <dt>{t("versions.pack-version")}</dt>
        <dd>
          {pack()?.installedLabel ?? pack()?.installed} → {props.release.label}
        </dd>
        <Show when={props.release.minecraft && props.release.minecraft !== store.state().engine.minecraft}>
          <dt>{t("versions.minecraft-version")}</dt>
          <dd>{store.state().engine.minecraft} → {props.release.minecraft}</dd>
        </Show>
        <Show when={props.release.loader && props.release.loader !== store.state().engine.loader}>
          <dt>{t("versions.modloader")}</dt>
          <dd>{loaderName(store.state().engine.loader)} → {loaderName(props.release.loader)}</dd>
        </Show>
      </dl>
      <Show when={preview()} fallback={<p data-vesta="version-muted">{t("linking.preview-loading")}</p>}>
        {(data) => (
          <>
            <Show when={changeSummary(data())}>
              {(summary) => (
                <Show when={changedFiles(data()).length} fallback={<p data-vesta="change-summary">{summary()}</p>}>
                  {/* Server packs know their exact files; keep them one click away. */}
                  <details data-vesta="change-summary">
                    <summary>{summary()}</summary>
                    <ul>
                      <For each={changedFiles(data()).slice(0, FILE_LIMIT)}>{(path) => <li>{path}</li>}</For>
                      <Show when={changedFiles(data()).length > FILE_LIMIT}>
                        <li>{t("linking.preview-more-files", { count: changedFiles(data()).length - FILE_LIMIT })}</li>
                      </Show>
                    </ul>
                  </details>
                </Show>
              )}
            </Show>
            <Show
              when={data().changelog}
              fallback={<Show when={!changeSummary(data())}><p data-vesta="version-muted">{t("linking.preview-no-details")}</p></Show>}
            >
              {(text) => (
                <div data-vesta="pack-notes">
                  <h4>{t("linking.preview-whats-new")}</h4>
                  <pre data-vesta="release-notes">{text()}</pre>
                </div>
              )}
            </Show>
          </>
        )}
      </Show>
      <Show when={kind() === "downgrade"}>
        <p data-vesta="version-warning">{t("linking.preview-downgrade-warning")}</p>
      </Show>
      <div data-vesta="keep-note">
        <Icon name="icons/controls/success" size={16} />
        <span>
          <strong>{t("linking.preview-keep-title")}</strong>
          <small>{t("linking.preview-keep-description")}</small>
        </span>
      </div>
    </Dialog>
  );
}
