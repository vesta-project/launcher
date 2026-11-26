// What fills one server's disk: a bar split by part (worlds, backups, mods...) and its biggest
// folders. Used inside Machine settings > Storage (a server row opens it) and in the server's
// own settings, for admins who don't own the machine.
import type { JSX } from '@solidjs/web';
import { For, Show, createSignal, onSettled } from 'solid-js';
import { Icon } from '../../components/icon';
import { t } from '../../localization';
import { age } from '../../features/servers/model';
import { folderTree, formatStorage, partLabels, type FolderNode } from '../../features/servers/host-removed';
import type { StorageParts } from '../../features/servers/native-hosts';
import type { ServerStorageView } from '../../features/servers/native-storage';
import type { ConnectionId } from '../../features/servers/native';
import { serverCommand, useServersClock } from '../../features/servers/store';
import './host-removed.css';

const ORDER: Array<keyof StorageParts> = ['worlds', 'backups', 'content', 'software', 'logs', 'trash', 'other'];
const COMPACT_PARTS = 3;

/** `children` follow the breakdown, e.g. the host page's way to remove that server. */
export function ServerStorageDetail(props: { connectionId: ConnectionId; compact?: boolean; children?: JSX.Element }) {
  const now = useServersClock();
  const [view, setView] = createSignal<ServerStorageView | null>(null, { name: 'server-storage:view' });
  const [failed, setFailed] = createSignal(false, { name: 'server-storage:failed' });
  /** Top folders opened to show what is inside them. */
  const [opened, setOpened] = createSignal<string[]>([], { name: 'server-storage:opened' });
  const toggle = (path: string) => setOpened((current) => (current.includes(path) ? current.filter((entry) => entry !== path) : [...current, path]));
  onSettled(() => {
    void serverCommand((client) => client.storage(props.connectionId)).then(setView, () => setFailed(true));
  });

  const parts = () => {
    const value = view();
    if (!value) return [];
    return ORDER.map((part) => ({ part, bytes: value.parts[part] })).filter((item) => item.bytes > 0);
  };
  /** Compact (the Overview): the three biggest parts, and everything else as one. */
  const shownParts = () => {
    const all = parts();
    if (!props.compact || all.length <= COMPACT_PARTS + 1) return all;
    const top = all.filter((item) => item.part !== 'other').sort((left, right) => right.bytes - left.bytes).slice(0, COMPACT_PARTS);
    const rest = all.filter((item) => !top.includes(item)).reduce((total, item) => total + item.bytes, 0);
    return [...top, { part: 'other' as const, bytes: rest }];
  };
  const measured = () => {
    const at = Date.parse(view()?.measuredAt ?? '');
    if (!Number.isFinite(at)) return t('vesta-server.storage.never');
    const ago = age(at, now());
    return t('vesta-server.storage.measured', { time: t(ago.message, { count: ago.count }) });
  };

  return (
    <div data-vesta="server-storage" data-compact={props.compact ? '' : undefined}>
      <Show when={view()} fallback={
        <p data-vesta="server-muted">{failed() ? t('vesta-server.storage.unavailable') : t('vesta-server.host.checking')}</p>
      }>
        {(value) => (
          <>
            <div data-vesta="server-storage-head">
              <strong>{formatStorage(value().bytes)}</strong>
              <Show when={!props.compact}><span data-vesta="server-muted">{measured()}</span></Show>
              <Show when={value().volume}>
                {(volume) => <span data-vesta="server-muted">{t('vesta-server.storage.on-volume', { name: volume().label, free: formatStorage(volume().freeBytes) })}</span>}
              </Show>
            </div>
            <Show when={value().bytes > 0}>
              <div data-vesta="server-storage-bar" role="img" aria-label={shownParts().map((item) => `${t(partLabels[item.part])} ${formatStorage(item.bytes)}`).join(', ')}>
                <For each={shownParts()}>
                  {(item) => <span data-part={item.part} style={{ 'flex-grow': String(item.bytes) }} />}
                </For>
              </div>
              <ul data-vesta="server-storage-legend">
                <For each={shownParts()}>
                  {(item) => (
                    <li><span data-part={item.part} aria-hidden="true" />{t(partLabels[item.part])}<span data-vesta="server-storage-size">{formatStorage(item.bytes)}</span></li>
                  )}
                </For>
              </ul>
            </Show>
            <Show when={!props.compact && value().largest.length}>
              <p data-vesta="server-storage-subhead">{t('vesta-server.storage.largest')}</p>
              <ul data-vesta="server-storage-folders">
                <For each={folderTree(value().largest)} keyed={(folder) => folder.path}>
                  {(folder) => <FolderRow folder={folder()} open={opened().includes(folder().path)} onToggle={() => toggle(folder().path)} />}
                </For>
              </ul>
            </Show>
            {props.children}
          </>
        )}
      </Show>
    </div>
  );
}

/** A top folder; the distinct places inside it open beneath, indented, biggest first. */
function FolderRow(props: { folder: FolderNode; open: boolean; onToggle: () => void }) {
  const label = () => (
    <>
      <Show when={props.folder.children.length} fallback={<span data-vesta="server-storage-chevron" aria-hidden="true" />}>
        <Icon name="icons/controls/chevron-right" size={14} />
      </Show>
      <span data-vesta="server-storage-path" data-tip-overflow><Show when={props.folder.parent}><span data-vesta="server-storage-parent">{props.folder.parent}</span></Show>{props.folder.name}</span>
      <span data-vesta="server-storage-size">{formatStorage(props.folder.bytes)}</span>
    </>
  );
  return (
    <li data-open={props.open ? '' : undefined}>
      <Show when={props.folder.children.length} fallback={<div data-vesta="server-storage-folder">{label()}</div>}>
        <button type="button" data-vesta="server-storage-folder" aria-expanded={props.open ? 'true' : 'false'} onClick={() => props.onToggle()}>{label()}</button>
      </Show>
      <Show when={props.open}>
        <ul data-vesta="server-storage-subfolders">
          <For each={props.folder.children} keyed={(child) => child.path}>
            {(child) => (
              <li>
                <span data-vesta="server-storage-path" data-tip-overflow>
                  <Show when={child().parent}><span data-vesta="server-storage-parent">{child().parent}</span></Show>{child().name}
                </span>
                <span data-vesta="server-storage-size">{formatStorage(child().bytes)}</span>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </li>
  );
}
