import { Badge, Button, SegmentedControl, TextField } from "@vesta/ui";
import { For, Show, createMemo, createSignal, createUniqueId } from "solid-js";
import { EmptyLine } from "../../../components/empty-state";
import { Icon } from "../../../components/icon";
import { releaseChangelog, type LinkedPack, type PackRelease } from "../../../features/instances/versions";
import { t } from "../../../localization";
import { changeKind, loaderName } from "./pack-update-dialog";
import "./versions-tab.css";

/**
 * A linked pack's releases, newest first, with search and a stable/all filter. Each row opens its
 * changelog; its action (update / downgrade / switch) is handed to `onPick`. Instances and
 * servers share it.
 */
export function PackReleaseList(props: { pack: LinkedPack; minecraft: string; busy: boolean; onPick: (release: PackRelease) => void }) {
  const titleId = createUniqueId();
  const [releaseFilter, setReleaseFilter] = createSignal("stable", { name: "pack-releases:filter" });
  const [releaseQuery, setReleaseQuery] = createSignal("", { name: "pack-releases:query" });
  const releases = createMemo(
    () => {
      const query = releaseQuery().trim().toLowerCase();
      return props.pack.releases.filter(
        (item) =>
          (releaseFilter() === "all" || item.channel === "release" || item.id === props.pack.installed) &&
          (!query || item.label.toLowerCase().includes(query) || item.minecraft.toLowerCase().includes(query)),
      );
    },
    { name: "versionsPackReleases" },
  );
  return (
    <section data-vesta="pack-releases" aria-labelledby={titleId}>
      <header data-vesta="pack-releases-head">
        <h3 id={titleId}>
          {t("linking.versions-title")}
          <span data-vesta="pack-releases-count">{releases().length}</span>
        </h3>
        <TextField
          size="sm"
          class="pack-releases-search"
          aria-label={t("versions.search-pack-versions")}
          placeholder={t("versions.search-versions")}
          icon={<Icon name="icons/content/search" size={14} />}
          value={releaseQuery()}
          onChange={setReleaseQuery}
        />
        <SegmentedControl
          size="sm"
          aria-label={t("versions.release-type")}
          value={releaseFilter()}
          onChange={setReleaseFilter}
          options={[
            { value: "stable", label: t("versions.stable-releases") },
            { value: "all", label: t("linking.all-channels") },
          ]}
        />
      </header>
      <ol data-vesta="release-list">
        <For
          each={releases()}
          keyed={(item) => item.id}
          fallback={<li><EmptyLine>{t("versions.no-matching-versions")}</EmptyLine></li>}
        >
          {(item) => (
            <ReleaseRow
              pack={props.pack}
              release={item()}
              minecraft={props.minecraft}
              busy={props.busy}
              onPreview={props.onPick}
            />
          )}
        </For>
      </ol>
</section>
  );
}

const channelTone = { release: "success", beta: "warning", alpha: "danger" } as const;

/** Direction of a change relative to the installed release. */
const changeIcon = {
  update: "icons/navigation/arrow-up",
  downgrade: "icons/navigation/arrow-down",
  switch: "icons/actions/swap",
} as const;
function ChannelBadge(props: { channel: PackRelease["channel"] }) {
  return (
    <Badge size="sm" tone={channelTone[props.channel]} variant="soft">
      {t(`linking.channel-${props.channel}`)}
    </Badge>
  );
}
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
function formatDate(value: string | undefined) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : dateFormat.format(date);
}

/**
 * One release on a single line: the whole line discloses its changelog; the change action
 * (update / downgrade / switch, each opening a preview) shows on hover or focus. Releases for
 * another Minecraft version than the installed one say so in the game column.
 */
export function ReleaseRow(props: {
  pack: LinkedPack;
  release: PackRelease;
  minecraft: string;
  busy: boolean;
  onPreview: (release: PackRelease) => void;
}) {
  const [open, setOpen] = createSignal(false);
  const [changelog, setChangelog] = createSignal<string | null>();
  const installed = () => props.release.id === props.pack.installed;
  const kind = () => changeKind(props.pack, props.release);
  const toggle = () => {
    const next = !open();
    setOpen(next);
    if (next && changelog() === undefined) {
      void releaseChangelog(props.pack.source, props.pack.projectId, props.release.id)
        .then((text) => setChangelog(text ?? null))
        .catch(() => setChangelog(null));
    }
  };
  return (
    <li
      data-vesta="release"
      data-installed={installed() ? "" : undefined}
      data-open={open() ? "" : undefined}
    >
      <div data-vesta="release-row">
        <button
          type="button"
          data-vesta="release-toggle"
          aria-expanded={open() ? "true" : "false"}
          aria-label={`${props.release.label}, ${open() ? t("linking.hide-changelog") : t("linking.show-changelog")}`}
          onClick={toggle}
        >
          <span data-vesta="release-chevron" aria-hidden="true">
            <Icon name="icons/controls/chevron-right" size={12} />
          </span>
          <span data-vesta="release-name">
            <strong>{props.release.label}</strong>
            <Show when={props.release.channel !== "release"}>
              <ChannelBadge channel={props.release.channel} />
            </Show>
            <Show when={installed()}>
              <Badge size="sm" tone="accent" variant="soft">{t("versions.installed")}</Badge>
            </Show>
          </span>
          <span
            data-vesta="release-game"
            data-differs={props.release.minecraft && props.release.minecraft !== props.minecraft ? "" : undefined}
          >
            <span>{props.release.minecraft}</span>
            <span>{loaderName(props.release.loader)}</span>
          </span>
          <time data-vesta="release-date" datetime={props.release.publishedAt}>
            {formatDate(props.release.publishedAt)}
          </time>
        </button>
        <span data-vesta="release-action">
          <Show when={!installed()}>
            <Button
              size="sm"
              variant="outline"
              tone={kind() === "update" ? "accent" : "neutral"}
              icon={<Icon name={changeIcon[kind()]} size={14} />}
              disabled={props.busy}
              onClick={() => props.onPreview(props.release)}
            >
              {t(`versions.release-${kind()}`)}
            </Button>
          </Show>
        </span>
      </div>
      <Show when={open()}>
        <div data-vesta="release-changelog">
          <Show
            when={changelog() !== undefined}
            fallback={<p data-vesta="version-muted">{t("linking.changelog-loading")}</p>}
          >
            <Show
              when={changelog()}
              fallback={<p data-vesta="version-muted">{t("linking.changelog-empty")}</p>}
            >
              {(text) => <pre data-vesta="release-notes">{text()}</pre>}
            </Show>
          </Show>
        </div>
      </Show>
    </li>
  );
}
