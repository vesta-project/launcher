import { Button } from '@vesta/ui';
import { For, Show, createMemo, createSignal } from 'solid-js';
import { Icon } from '../../../components/icon';
import { ResourceImage } from '../../../components/resource-image';
import { formatNumber, t } from '../../../localization';
import type { MessageId } from '../../../localization/messages';
import { contentProject } from '../../../features/servers/content-metadata';
import type { ServerContentEntry } from '../../../features/servers/native-content';
import { groupInstallDecisions, type InstallChange, type InstallChangeKind } from '../../../features/servers/modpack-area-model';
import { useServerResource } from '../../../features/servers/resources';
import { contentResource } from '../../../features/servers/server-resources';

const GROUP_LABEL: Record<InstallChangeKind, MessageId> = {
  added: 'server-pack.changes-added',
  updated: 'server-pack.changes-updated',
  removed: 'server-pack.changes-removed',
  kept: 'server-pack.changes-kept',
  skipped: 'server-pack.changes-skipped',
  other: 'server-pack.changes-other',
};
const GROUP_HELP: Partial<Record<InstallChangeKind, MessageId>> = {
  kept: 'server-pack.changes-kept-help',
  skipped: 'server-pack.changes-skipped-help',
};

/** A file's kind from the folder it sits in, for the placeholder icon. */
const folderIcon = (path: string) => {
  const folder = path.split('/')[0]?.toLowerCase();
  if (folder === 'mods' || folder === 'plugins') return 'icons/content/cube';
  if (folder === 'resourcepacks') return 'icons/content/resource-pack';
  if (folder === 'shaderpacks') return 'icons/content/shader';
  if (path.includes('datapacks/')) return 'icons/content/datapack';
  if (folder === 'config' || folder === 'defaultconfigs' || folder === 'kubejs') return 'icons/content/config';
  return 'icons/content/file';
};
const withoutExtension = (name: string) => name.replace(/\.(jar|zip|disabled)$/i, '');

/** How many rows a group shows before "Show all". */
const FOLDED = 8;

/**
 * What a finished install did, grouped (added, updated, removed, kept, left out): each file
 * by its project's icon and name when the server knows it, else by its file name. Long
 * groups show a few rows until opened.
 */
export function InstallChanges(props: { serverId: string; decisions: readonly string[] }) {
  const groups = createMemo(() => groupInstallDecisions(props.decisions), { name: 'install-changes:groups' });
  const content = useServerResource(() => props.serverId, contentResource);
  const byPath = createMemo(() => new Map((content.value()?.items ?? []).map((entry) => [entry.path, entry])), { name: 'install-changes:by-path' });
  return (
    <div data-vesta="pack-changes">
      <For each={groups()}>
        {(group) => {
          const [all, setAll] = createSignal(false, { name: 'install-changes:all' });
          const shown = () => (all() ? group.items : group.items.slice(0, FOLDED));
          return (
            <section data-vesta="pack-changes-group" data-kind={group.kind}>
              <div data-vesta="pack-changes-head">
                <span data-vesta="pack-changes-title">{t(GROUP_LABEL[group.kind])}</span>
                <span data-vesta="pack-changes-count">{formatNumber(group.items.length)}</span>
                <Show when={GROUP_HELP[group.kind]}>{(help) => <span data-vesta="pack-changes-help">{t(help())}</span>}</Show>
              </div>
              <ul data-vesta="pack-changes-list">
                <For each={shown()}>{(item) => <ChangeRow item={item} entry={byPath().get(item.path)} />}</For>
              </ul>
              <Show when={group.items.length > FOLDED}>
                <div data-vesta="pack-changes-more">
                  <Button size="sm" variant="ghost" onClick={() => setAll(!all())}>
                    {all() ? t('server-pack.changes-fewer') : t('server-pack.changes-all', { count: formatNumber(group.items.length) })}
                  </Button>
                </div>
              </Show>
            </section>
          );
        }}
      </For>
    </div>
  );
}

function ChangeRow(props: { item: InstallChange; entry: ServerContentEntry | undefined }) {
  const project = () => (props.entry ? contentProject(props.entry) : undefined);
  return (
    <li data-vesta="pack-changes-item" data-tip={props.item.path}>
      <Show when={project()?.icon_url} fallback={
        <span data-vesta="pack-changes-placeholder" aria-hidden="true"><Icon name={folderIcon(props.item.path)} size={12} /></span>
      }>
        {(src) => <ResourceImage src={src()} alt="" loading="lazy" decoding="async" width={20} height={20} draggable="false" />}
      </Show>
      <span data-vesta="pack-changes-name">{project()?.name ?? props.entry?.declared?.name ?? withoutExtension(props.item.name)}</span>
    </li>
  );
}
