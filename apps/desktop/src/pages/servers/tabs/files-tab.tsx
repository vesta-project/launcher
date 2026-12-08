import {
  BreadcrumbItem, Breadcrumbs, Button, Checkbox, ContextMenu, ContextMenuItem, ContextMenuSeparator, Dialog, IconButton, ImageViewer, Menu, MenuCheckboxItem, MenuItem,
  MenuSeparator, Progress, SegmentedControl, Skeleton, TextField, toast,
} from '@vesta/ui';
import { For, Show, createEffect, createMemo, createSignal, onCleanup, onSettled, untrack } from 'solid-js';
import { EmptyState } from '../../../components/empty-state';
import { SelectionBar } from '../../../components/selection-bar';
import { restoreTrashBatch, trashPaths, type TrashResult } from '../../../features/servers/files-trash';
import { Icon } from '../../../components/icon';
import { route } from '../../../app/router';
import { transitionTo } from '../../../app/transition';
import { t } from '../../../localization';
import type { MessageId } from '../../../localization/messages';
import { errorMessage } from '../../../features/servers/errors';
import {
  baseName, childPath, decodeRouteSegments, encodeRouteSegments, fileActions, fileIcon, fileKind, folderActions, formatBytes,
  isArchivedLog, isExecutableContent, nameProblem, openMode, parentPath, planUploads, protectedAccess, selectionRange, sortEntries, nextFileSort, parseFileSort, formatFileSort, type FileSort, type FileSortKey, uploadConflict, uploadLabel,
  type ConflictChoice,
} from '../../../features/servers/files-model';
import { IntentMemo, age, newIntentId } from '../../../features/servers/model';
import { hostIdOf } from '../../../features/servers/host-model';
import { hostInfo } from '../../../features/servers/hosts-store';
import { ConfirmDialog } from '../../../components/confirm-dialog';
import { serverCommand, useServersClock } from '../../../features/servers/store';
import { stableConnectionId } from '../../../features/servers/connection-id';
import type { FileEntry, Page, ServerCommandError, ServerSnapshot, TrashEntry, UploadCandidate } from '../../../features/servers/native';
import { cachedListing, hoverIntent, invalidateListings, listingPlan, prefetchListing, readListing, reconcileEntries } from '../../../features/servers/file-listing';
import { ServerErrorNote } from '../parts';
import { FileEditor } from './file-editor';
import { protectedPath, protectedSection } from '../../../features/servers/protected-edit';
import { LogFile } from './log-file';
import { SftpDialog, SftpSection } from '../hosting/sftp';
import { serverPath, sftpHere } from '../../../features/servers/shell-model';
import { PaneRefreshButton } from '../refresh-button';
import { gate, roleKey } from '../../../features/servers/capabilities';
import { isRootServerJar } from '../../../features/servers/content-model';
import { CustomJarDialog } from '../hosting/custom-jar';
import { useServerResource } from '../../../features/servers/resources';
import { packWorkspaceResource } from '../../../features/servers/server-resources';
import { serverLinkView } from '../../../features/servers/modpack-area-model';
import { useNativeDropZone } from '../../../features/file-drop/zone';
import { getDropController } from '../../../features/file-drop/native-bridge';
import { nativeInstances } from '../../../features/instances/native-service';
import { usingFixtures } from '../../../features/servers/service';
import { draggingFiles, droppedPaths, folderAt } from './files-drop';
import { useFileMarquee } from './files-marquee';
import './files-tab.css';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const formatDate = (ms: number | null) => (ms === null ? '' : dateFormat.format(ms));

/** Whether the list shows its checkbox column. Kept per device; Ctrl and Shift click select either way. */
const CHECKS_KEY = 'vesta.server-files.checkboxes';
const readShowChecks = () => {
  try { return globalThis.localStorage?.getItem(CHECKS_KEY) !== 'hidden'; } catch { return true; }
};
const writeShowChecks = (on: boolean) => {
  try { globalThis.localStorage?.setItem(CHECKS_KEY, on ? 'shown' : 'hidden'); } catch { /* storage blocked: keep it for this session */ }
};

/** The list's sort column and direction. Kept per device like the checkbox column. */
const SORT_KEY = 'vesta.server-files.sort';
const readSort = () => {
  try { return parseFileSort(globalThis.localStorage?.getItem(SORT_KEY)); } catch { return parseFileSort(null); }
};
const writeSort = (sort: FileSort) => {
  try { globalThis.localStorage?.setItem(SORT_KEY, formatFileSort(sort)); } catch { /* storage blocked: keep it for this session */ }
};

type Opened = { path: string; mode: 'editor' | 'log' };
export type NameRequest = { kind: 'file' | 'folder' | 'rename'; entry?: Pick<FileEntry, 'name'> };
/** Files waiting in the upload dialog, the folder they go to, and its listing for conflicts. */
type UploadBatch = { files: UploadCandidate[]; directory: string; siblings: FileEntry[]; auto: boolean };

/** Game-root browser: one directory page at a time, with editor, log viewer, trash and transfers. */
export function FilesTab(props: { snapshot: ServerSnapshot }) {
  const id = () => props.snapshot.connection.id;
  const routePath = createMemo(() => {
    const current = route();
    return current.detail === 'files' ? decodeRouteSegments([current.item, ...current.rest]) : '';
  }, { name: 'server-files:route-path' });
  const directory = () => routePath() ?? '';
  const [entries, setEntries] = createSignal<FileEntry[]>([], { name: 'server-files:entries' });
  const [cursor, setCursor] = createSignal<string | null>(null, { name: 'server-files:cursor' });
  const [loading, setLoading] = createSignal(true, { name: 'server-files:loading' });
  const [error, setError] = createSignal<ServerCommandError | null>(null, { name: 'server-files:error' });
  const [view, setView] = createSignal<'browse' | 'trash' | 'sftp'>('browse', { name: 'server-files:view' });
  const [opened, setOpened] = createSignal<Opened | null>(null, { name: 'server-files:opened' });
  const [naming, setNaming] = createSignal<NameRequest | null>(null, { name: 'server-files:naming' });
  /** A root `.jar` the owner chose to run the server with; its review opens over the files. */
  const [serverJar, setServerJar] = createSignal<string | null>(null, { name: 'server-files:server-jar' });
  const owner = () => !props.snapshot.connection.role || roleKey(props.snapshot.connection.role) === 'owner';
  // A linked modpack decides the software, so only an unlinked server can run a JAR of its own.
  const pack = useServerResource(id, packWorkspaceResource, { enabled: owner });
  const ownSoftware = () => owner() && serverLinkView(pack.value()).phase === 'unlinked';
  const [uploads, setUploads] = createSignal<UploadBatch | null>(null, { name: 'server-files:uploads' });
  /** The folder row files are being dragged over, if any; a drop there uploads into it. */
  const [dropFolder, setDropFolder] = createSignal<string | null>(null, { name: 'server-files:drop-folder' });
  /** Browser previews only: a DOM file drag is over the list. */
  const [domDrag, setDomDrag] = createSignal(false, { name: 'server-files:dom-drag' });
  const folder = () => folderActions(props.snapshot.capabilities);
  const [showChecks, setShowChecksSignal] = createSignal(readShowChecks(), { name: 'server-files:show-checks' });
  const setShowChecks = (on: boolean) => { setShowChecksSignal(on); writeShowChecks(on); };
  const [sftpOpen, setSftpOpen] = createSignal(false, { name: 'server-files:sftp-open' });
  const [sort, setSort] = createSignal<FileSort>(readSort(), { name: 'server-files:sort' });
  const sortBy = (key: FileSortKey) => { const next = nextFileSort(sort(), key); setSort(next); writeSort(next); };
  const sorted = createMemo(() => sortEntries(entries(), sort()), { name: 'server-files:sorted' });
  const SortHeader = (headerProps: { column: FileSortKey; label: string }) => (
    <span role="columnheader" aria-sort={sort().key === headerProps.column ? (sort().descending ? 'descending' : 'ascending') : 'none'}>
      <button type="button" data-vesta="server-file-sort" data-active={sort().key === headerProps.column ? '' : undefined} onClick={() => sortBy(headerProps.column)}>
        {headerProps.label}
        <Show when={sort().key === headerProps.column}>
          <Icon name={sort().descending ? 'icons/navigation/arrow-down' : 'icons/navigation/arrow-up'} size={12} />
        </Show>
      </button>
    </span>
  );
  const pathOf = (entry: FileEntry) => (directory() ? `${directory()}/${entry.name}` : entry.name);

  // ---- Selection: names in this folder, cleared on navigation. Only rows you can move to
  // the trash can be picked, since that is the bulk action. Rows that leave the list drop out.
  const [picked, setPicked] = createSignal<ReadonlySet<string>>(new Set(), { name: 'server-files:picked' });
  /** Where a Shift+click range starts: the last row clicked or toggled on its own. */
  let anchor: string | null = null;
  const canTrash = (entry: FileEntry) => fileActions(props.snapshot.capabilities, pathOf(entry), entry).delete;
  const selectable = createMemo(() => sorted().filter(canTrash).map((entry) => entry.name), { name: 'server-files:selectable' });
  const marquee = useFileMarquee({ enabled: () => routePath() !== null && selectable().length > 0, picked, onSelect: setPicked });
  const selection = createMemo(() => sorted().filter((entry) => picked().has(entry.name) && canTrash(entry)), { name: 'server-files:selection' });
  const isPicked = (entry: FileEntry) => picked().has(entry.name) && canTrash(entry);
  const allPicked = () => selectable().length > 0 && selection().length === selectable().length;
  const clearSelection = () => { marquee.finish(); anchor = null; setPicked(new Set<string>()); };
  const toggle = (name: string, on = !picked().has(name)) => {
    anchor = name;
    setPicked((current) => { const next = new Set(current); if (on) next.add(name); else next.delete(name); return next; });
  };
  /** Shift+click: the range from the anchor replaces the selection, like a file manager. */
  const extendTo = (name: string) => {
    const range = selectionRange(selectable(), anchor, name);
    if (anchor === null) anchor = name;
    setPicked(new Set(range));
  };
  const selectAll = (on: boolean) => { anchor = null; setPicked(new Set<string>(on ? selectable() : [])); };

  // Rows leave optimistically. The Undo action uses the receipts for every item moved.
  const [trashFailed, setTrashFailed] = createSignal<{ moved: number; failed: { name: string; message: string }[] } | null>(null, { name: 'server-files:trash-failed' });
  const trashNow = async (items: FileEntry[]) => {
    if (!items.length) return;
    const connection = untrack(id), parent = untrack(directory);
    const names = new Set(items.map((entry) => entry.name));
    const targets = items.map((entry) => ({ path: pathOf(entry), directory: entry.kind === 'directory' }));
    for (const { path } of targets) pendingTrash.add(path);
    setEntries((current) => current.filter((entry) => !names.has(entry.name)));
    setPicked((current) => new Set([...current].filter((name) => !names.has(name))));
    let results: TrashResult[];
    try { results = await serverCommand((client) => trashPaths(client, connection, targets, newIntentId)); }
    catch (reason) { results = targets.map(({ path }) => ({ path, ok: false, reason })); }
    for (const { path } of targets) pendingTrash.delete(path);
    invalidateListings(connection);

    const failed = results.filter((result) => !result.ok);
    const moved = results.filter((result) => result.ok);
    if (failed.length) {
      if (untrack(id) === connection && untrack(directory) === parent) void load(parent, false, true);
      setTrashFailed({ moved: moved.length, failed: failed.map((result) => ({ name: baseName(result.path), message: t(errorMessage(result.reason)) })) });
    }
    if (!moved.length) return;
    const undo = async () => {
      try {
        const [failure] = await serverCommand((client) => restoreTrashBatch(client, connection, moved, newIntentId));
        if (failure && !failure.ok) toast.show({ title: t(errorMessage(failure.reason)), tone: 'danger' });
      } catch (reason) {
        toast.show({ title: t(errorMessage(reason)), tone: 'danger' });
      } finally {
        invalidateListings(connection);
        if (untrack(id) === connection && untrack(directory) === parent) void load(parent, false, true);
      }
    };
    toast.show({
      title: moved.length === 1 ? t('server-files.moved-to-trash', { name: baseName(moved[0]!.path) }) : t('server-files.trashed-count', { count: moved.length }),
      actions: gate(untrack(() => props.snapshot.capabilities), 'files.create') === 'allowed'
        ? [{ label: t('common.undo'), onClick: () => void undo() }]
        : undefined,
    });
  };
  /** The row whose control has focus, for Delete with nothing selected. */
  const focusedEntry = (target: EventTarget | null) => {
    const name = target instanceof Element ? target.closest('[data-file-name]')?.getAttribute('data-file-name') : null;
    const entry = name === null || name === undefined ? undefined : sorted().find((item) => item.name === name);
    return entry && canTrash(entry) ? [entry] : [];
  };
  const listKeys = (event: KeyboardEvent & { currentTarget: HTMLElement }) => {
    if (event.defaultPrevented || !(event.target instanceof Element)) return;
    // Menus and dialogs opened from a row are portalled elsewhere; their keys aren't the list's.
    if (event.target !== event.currentTarget && !event.target.closest('[data-vesta="server-file-list"]')) return;
    if (event.target.closest('textarea, [contenteditable], input:not([type="checkbox"])')) return;
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !event.altKey && event.target.matches('[data-vesta="server-file-row"]')) {
      const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-vesta="server-file-row"]')];
      const next = rows[rows.indexOf(event.target as HTMLElement) + (event.key === 'ArrowDown' ? 1 : -1)];
      if (next) { event.preventDefault(); next.focus(); }
      return;
    }
    if (event.key === 'Escape') {
      if (marquee.escape()) { event.preventDefault(); event.stopPropagation(); return; }
      if (picked().size) { event.preventDefault(); event.stopPropagation(); clearSelection(); return; }
    }
    if ((event.key === 'a' || event.key === 'A') && (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey) {
      if (selectable().length) { event.preventDefault(); selectAll(true); }
      return;
    }
    if (event.key === 'Delete' || (event.key === 'Backspace' && event.metaKey)) {
      const items = selection().length ? selection() : focusedEntry(event.target);
      if (items.length) { event.preventDefault(); trashNow(items); }
    }
  };
  /** A row click from the row itself, not a control inside it or a menu portalled from it. */
  const rowOwnsClick = (event: MouseEvent & { currentTarget: HTMLElement }) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target || !event.currentTarget.contains(target)) return false;
    const control = target.closest('button, a, input, label, [role="checkbox"], [role="menuitem"]');
    return !control || !event.currentTarget.contains(control);
  };
  /** Set by the checkbox cell's click, read by the checkbox change that follows it. */
  let shiftToggle = false;

  // Only the newest listing applies, so a slow reply can't replace a newer directory.
  const pendingTrash = new Set<string>();
  let sequence = 0;
  /** The directory whose rows are on screen; only it may keep them while another loads. */
  let shown: string | null = null;
  let passive: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(passive));
  const visible = (path: string, items: readonly FileEntry[]) => items.filter(entry => !pendingTrash.has(path ? `${path}/${entry.name}` : entry.name));
  const apply = (path: string, page: Page<FileEntry>) => {
    setEntries((current) => reconcileEntries(shown === path ? current : [], visible(path, page.items)));
    setCursor(page.nextCursor);
    shown = path;
  };
  // Stage 2, after the listing is drawn: warm the parent so going back is instant.
  // Folder rows warm their own listing on hover.
  const warmAround = (path: string) => {
    clearTimeout(passive);
    if (path) passive = setTimeout(() => prefetchListing(id(), parentPath(path)), 400);
  };
  const load = async (path: string, more = false, force = false) => {
    const request = ++sequence;
    clearTimeout(passive);
    setError(null);
    if (more) {
      setLoading(true);
      try {
        const page = await serverCommand((client) => client.filesList(id(), path, cursor()));
        if (request !== sequence) return;
        setEntries((current) => [...current, ...visible(path, page.items)]);
        setCursor(page.nextCursor);
      } catch (reason) { if (request === sequence) setError(reason as ServerCommandError); }
      finally { if (request === sequence) setLoading(false); }
      return;
    }
    // Stage 1: the current directory's first page, from cache when it is recent enough.
    const cached = force ? null : cachedListing(id(), path);
    const plan = listingPlan(cached, shown === path, force, Date.now());
    if (plan.show === 'cached' && cached) apply(path, cached.page);
    else if (plan.show === 'skeleton') { setEntries([]); setCursor(null); shown = null; }
    if (!plan.fetch) { setLoading(false); warmAround(path); return; }
    // Rows already on screen stay put and are swapped in place; only an empty view shows the skeleton.
    setLoading(true);
    try {
      const page = await readListing(id(), path, force);
      if (request !== sequence) return;
      apply(path, page);
      warmAround(path);
    } catch (reason) {
      if (request === sequence) { setError(reason as ServerCommandError); setEntries([]); shown = null; }
    } finally {
      if (request === sequence) setLoading(false);
    }
  };
  // Fetch on navigation and explicit refresh only; no timers.
  createEffect(directory, (path) => { setOpened(null); setView('browse'); clearSelection(); void load(path); }, { name: 'server-files:load' });
  /** Explicit refresh and every mutation: drop this server's cached listings and re-read. */
  const refresh = () => { invalidateListings(untrack(id)); void load(untrack(directory), false, true); };
  const folderHover = hoverIntent((path) => prefetchListing(untrack(id), path));
  onCleanup(folderHover.cancel);

  const pathTo = (path: string) => `/servers/${id()}/files${path ? `/${encodeRouteSegments(path).join('/')}` : ''}`;
  const go = (path: string) => transitionTo(pathTo(path));
  const href = (path: string) => `#${pathTo(path)}`;
  const crumbs = () => {
    const segments = directory() ? directory().split('/') : [];
    return segments.map((name, index) => ({ name, path: segments.slice(0, index + 1).join('/') }));
  };

  /** Raw protected documents open in the editor for owners/admins; everyone else is sent to Settings. */
  const access = (entry: FileEntry) => protectedAccess(props.snapshot.capabilities, pathOf(entry), entry.protection);
  const openSettings = (path: string) => transitionTo(`/servers/${id()}/${protectedPath(path)}`);
  const open = (entry: FileEntry) => {
    const path = pathOf(entry);
    if (access(entry) === 'redirect') { openSettings(path); return; }
    const mode = openMode(path, entry);
    if (mode === 'directory') go(path);
    else if (mode === 'download') void download(path);
    else if (mode === 'image') void previewImage(path, entry.size);
    else setOpened({ path, mode });
  };

  // Pictures open in the shared image viewer over the list, fitted to the window.
  const [preview, setPreview] = createSignal<{ path: string; size: string; src: string } | null>(null, { name: 'server-files:preview' });
  let previewRequest = 0;
  const previewImage = async (path: string, size: string) => {
    const request = ++previewRequest;
    try {
      const src = await serverCommand((client) => client.fileImagePreview(id(), path));
      if (request === previewRequest) setPreview({ path, size, src });
    } catch (reason) {
      if (request !== previewRequest) return;
      const code = (reason as { code?: string } | undefined)?.code;
      toast.show({ title: t(code === 'unsupported' ? 'server-files.preview-failed' : errorMessage(reason)), tone: code === 'unsupported' ? 'neutral' : 'danger' });
    }
  };
  onCleanup(() => { previewRequest++; });

  const download = async (path: string) => {
    try {
      const result = await serverCommand((client) => client.fileDownload(id(), path, isArchivedLog(path)));
      if (result.kind === 'saved') toast.show({ title: t('server-files.downloaded', { name: baseName(path), size: formatBytes(result.size) }), tone: 'success' });
    } catch (reason) { toast.show({ title: t(errorMessage(reason)), tone: 'danger' }); }
  };

  const pickUploads = async () => {
    try {
      const picked = await serverCommand((client) => client.uploadPick());
      if (picked.length) {
        setUploads((current) => current
          ? { ...current, files: [...current.files, ...picked], auto: false }
          : { files: picked, directory: directory(), siblings: entries(), auto: false });
      }
    } catch (reason) { toast.show({ title: t(errorMessage(reason)), tone: 'danger' }); }
  };

  // ---- Drag and drop from the OS: onto the list (this folder) or onto a folder row.
  let dropElement: HTMLDivElement | undefined;
  const dropAllowed = () => folder().upload && view() === 'browse' && !opened() && routePath() !== null && !uploads();
  const dropHint = () => (dropFolder() ? t('server-files.drop-into', { name: dropFolder()! }) : t('server-files.drop-hint'));
  const receiveDrop = async (paths: string[], into: string | null) => {
    if (!paths.length || !untrack(dropAllowed)) return;
    const current = untrack(directory);
    const target = into ? childPath(current, into) ?? current : current;
    try {
      const files = await serverCommand((client) => client.uploadDropped(paths));
      if (!files.length) return;
      // A folder row's own listing tells which names are taken there.
      const siblings = target === current ? untrack(entries) : (await serverCommand((client) => client.filesList(id(), target, null))).items;
      setUploads({ files, directory: target, siblings, auto: true });
    } catch {
      toast.show({ title: t('server-files.drop-failed'), tone: 'danger' });
    }
  };
  // In the app: native drag-drop events (real paths). The hovered folder row comes from the
  // same hit list the drop controller uses, so the row and the drop agree.
  let nativeFolder: string | null = null;
  useNativeDropZone({
    element: () => dropElement,
    disabled: () => !dropAllowed(),
    hint: dropHint,
    drop: (paths) => { const into = nativeFolder; nativeFolder = null; setDropFolder(null); void receiveDrop(paths, into); },
  });
  onSettled(() => {
    if (!nativeInstances) return;
    return getDropController().observe((observation) => {
      if (observation.type === 'end') { setDropFolder(null); return; }
      const over = observation.hits[0] ? folderAt(observation.hits[0], dropElement) : null;
      nativeFolder = over;
      if (observation.type === 'move') setDropFolder(untrack(dropAllowed) ? over : null);
    });
  });
  // Browser previews: DOM drag events with the dropped entries' relative paths.
  const domDropZone = usingFixtures && !nativeInstances;
  const domHandlers = domDropZone ? {
    onDragOver: (event: DragEvent) => {
      if (!draggingFiles(event) || !dropAllowed()) return;
      event.preventDefault();
      event.dataTransfer!.dropEffect = 'copy';
      setDomDrag(true);
      setDropFolder(folderAt(event.target, dropElement));
    },
    onDragLeave: (event: DragEvent) => {
      if (dropElement?.contains(event.relatedTarget as Node | null)) return;
      setDomDrag(false); setDropFolder(null);
    },
    onDrop: (event: DragEvent) => {
      if (!draggingFiles(event) || !dropAllowed()) return;
      event.preventDefault();
      const into = folderAt(event.target, dropElement);
      setDomDrag(false); setDropFolder(null);
      void droppedPaths(event.dataTransfer!).then((paths) => receiveDrop(paths, into));
    },
  } : {};

  const actions = (entry: FileEntry, context = false) => {
    const Item = context ? ContextMenuItem : MenuItem;
    const Separator = context ? ContextMenuSeparator : MenuSeparator;
    const path = () => pathOf(entry);
    const allowed = () => fileActions(props.snapshot.capabilities, path(), entry);
    const guarded = () => access(entry) !== 'none';
    return (
      <>
        <Show when={guarded()}>
          <Item icon={<Icon name="icons/actions/external-link" />} onSelect={() => openSettings(path())}>
            {t(protectedSection(path()) === 'gameplay' ? 'server-files.open-in-settings' : 'server-files.open-in-players')}
          </Item>
        </Show>
        <Show when={access(entry) !== 'redirect' && (allowed().open || entry.kind === 'directory')}>
          <Item icon={<Icon name={entry.kind === 'directory' ? 'icons/content/folder' : openMode(path(), entry) === 'image' ? 'icons/content/card-banner' : 'icons/actions/edit'} />} onSelect={() => open(entry)}>
            {t(entry.kind === 'directory' ? 'server-files.open-folder' : openMode(path(), entry) === 'log' ? 'server-files.view-log' : openMode(path(), entry) === 'image' ? 'server-files.preview' : allowed().edit ? 'server-files.edit' : 'server-files.view')}
          </Item>
        </Show>
        <Show when={allowed().download}>
          <Item icon={<Icon name="icons/actions/download" />} onSelect={() => void download(path())}>{t('server-files.download')}</Item>
        </Show>
        <Show when={ownSoftware() && entry.kind === 'file' && isRootServerJar(path())}>
          <Item icon={<Icon name="icons/actions/play" />} onSelect={() => setServerJar(path())}>{t('server-files.use-as-server-jar')}</Item>
        </Show>
        <Show when={allowed().rename || allowed().delete}>
          <Separator />
        </Show>
        <Show when={allowed().rename}>
          <Item icon={<Icon name="icons/actions/edit" />} onSelect={() => setNaming({ kind: 'rename', entry })}>{t('server-files.rename')}</Item>
        </Show>
        <Show when={allowed().delete}>
          <Item icon={<Icon name="icons/actions/delete" />} tone="danger" onSelect={() => {
              // A picked row speaks for the whole selection.
              trashNow(isPicked(entry) && selection().length > 1 ? selection() : [entry]);
            }}>{t('server-files.move-to-trash')}</Item>
        </Show>
      </>
    );
  };

  return (
    <div data-vesta="server-files">
      <header data-vesta="pane-toolbar">
        {/* While rows are selected the selection takes the trail's place, as in Resources and pack content. */}
        <Show when={!(selection().length && view() === 'browse' && !opened())}>
        <Breadcrumbs aria-label={t('server-files.location')} class="server-files-crumbs">
          <BreadcrumbItem href={view() === 'browse' && !opened() && !crumbs().length ? undefined : href('')}>
            <span data-vesta="server-files-root"><Icon name="icons/content/folder" size={14} />{t('server-files.game-root')}</span>
          </BreadcrumbItem>
          <For each={crumbs()}>
            {(crumb, index) => (
              <BreadcrumbItem href={view() === 'browse' && !opened() && index() === crumbs().length - 1 ? undefined : href(crumb.path)}>{crumb.name}</BreadcrumbItem>
            )}
          </For>
          <Show when={view() === 'trash'}><BreadcrumbItem>{t('server-files.trash')}</BreadcrumbItem></Show>
          <Show when={view() === 'sftp'}><BreadcrumbItem>{t('server-hosting.sftp')}</BreadcrumbItem></Show>
          <Show when={opened()}>{(file) => <BreadcrumbItem>{baseName(file().path)}</BreadcrumbItem>}</Show>
        </Breadcrumbs>
        </Show>
        <Show when={selection().length && view() === 'browse' && !opened()}>
          <SelectionBar label={t('server-files.selected', { count: selection().length })} clearLabel={t('server-files.clear-selection')} onClear={clearSelection}>
            <Button size="sm" tone="danger" icon={<Icon name="icons/actions/delete" />} onClick={() => trashNow(selection())}>{t('server-files.move-to-trash')}</Button>
          </SelectionBar>
        </Show>
        <Show when={!selection().length || view() !== 'browse' || opened()}>
        <span data-vesta="server-toolbar-spacer" />
        <Show when={!opened()}>
          <Show when={view() === 'browse'} fallback={
            <Button size="sm" variant="ghost" icon={<Icon name="icons/navigation/arrow-back" />} onClick={() => setView('browse')}>{t('server-files.back-to-files')}</Button>
          }>
            <PaneRefreshButton busy={loading()} onClick={refresh} label={t('server-files.refresh')} />
            {/* Upload stays one click away. Everything else lives in one menu. */}
            <Show when={folder().upload}>
              <Button size="sm" variant="outline" icon={<Icon name="icons/actions/upload" />} onClick={() => void pickUploads()}>{t('server-files.upload')}</Button>
            </Show>
            <Menu placement="bottom-end" trigger={(menuProps) => (
              <IconButton {...menuProps} size="sm" variant="outline" label={t('server-files.more')} icon={<Icon name="icons/content/ellipsis-v" />} />
            )}>
              <Show when={folder().newFile}><MenuItem icon={<Icon name="icons/content/file-add" />} onSelect={() => setNaming({ kind: 'file' })}>{t('server-files.new-file')}</MenuItem></Show>
              <Show when={folder().newFolder}><MenuItem icon={<Icon name="icons/content/folder" />} onSelect={() => setNaming({ kind: 'folder' })}>{t('server-files.new-folder')}</MenuItem></Show>
              <Show when={folder().newFile || folder().newFolder}><MenuSeparator /></Show>
              <Show when={sftpHere(props.snapshot)}>
                <MenuItem icon={<Icon name="icons/actions/external-link" />} onSelect={() => setSftpOpen(true)}>{t('server-hosting.sftp-open-here')}</MenuItem>
              </Show>
              <Show when={folder().trash}>
                <MenuItem icon={<Icon name="icons/actions/delete" />} onSelect={() => setView('trash')}>{t('server-files.trash')}</MenuItem>
              </Show>
              <Show when={folder().newFile || folder().newFolder || folder().trash || sftpHere(props.snapshot)}><MenuSeparator /></Show>
              <MenuCheckboxItem checked={showChecks()} onChange={setShowChecks}>{t('server-files.show-checkboxes')}</MenuCheckboxItem>
            </Menu>
          </Show>
        </Show>
        </Show>
      </header>

      <Show when={opened()} keyed fallback={
        <Show when={view() === 'browse'} fallback={view() === 'sftp' ? <SftpSection snapshot={props.snapshot} /> : <TrashView snapshot={props.snapshot} onRestored={refresh} />}>
          <div data-vesta="server-pane-body" class="server-files-body" ref={dropElement} tabindex={-1} {...domHandlers}
            onPointerDown={marquee.onPointerDown} onPointerMove={marquee.onPointerMove} onPointerUp={marquee.onPointerUp}
            onPointerCancel={marquee.onPointerCancel} onPointerLeave={marquee.onPointerLeave} onLostPointerCapture={marquee.onPointerCancel}
            onScroll={marquee.onScroll} onKeyDown={listKeys}
            data-drop-zone={domDropZone ? '' : undefined}
            data-drop-target={domDrag() ? 'active' : undefined} data-drop-hint={domDrag() ? dropHint() : undefined}>
            <Show when={routePath() === null}>
              <p data-vesta="server-callout" data-tone="warning">{t('server-files.bad-route')}</p>
            </Show>
            <ServerErrorNote error={error()} onRetry={refresh} />
            <Show when={!loading() || entries().length} fallback={<FileSkeleton selectable={showChecks()} />}>
              <Show when={sorted().length || error()} fallback={
                <EmptyState variant="inline" icon="icons/content/folder" title={t('server-files.empty-title')} description={t('server-files.empty-description')} />
              }>
                <div data-vesta="server-file-list" role="grid" aria-label={t('server-files.location')} aria-multiselectable="true"
                  data-selectable={showChecks() ? '' : undefined} data-selecting={selection().length ? '' : undefined}>
                  <div data-vesta="server-file-head" role="row">
                    <Show when={showChecks()}>
                    <span role="columnheader" data-vesta="server-file-check">
                      <Show when={selectable().length}>
                        <Checkbox size="sm" aria-label={t('server-files.select-all')} checked={allPicked()} indeterminate={!allPicked() && selection().length > 0}
                          onChange={(on: boolean) => selectAll(on)} />
                      </Show>
                    </span>
                    </Show>
                    <SortHeader column="name" label={t('server-files.name')} />
                    <SortHeader column="size" label={t('server-files.size')} />
                    <SortHeader column="modified" label={t('server-files.modified')} />
                    <span role="columnheader" aria-label={t('server-files.actions')} />
                  </div>
                  <For each={sorted()}>
                    {(entry) => (
                      <ContextMenu trigger={(contextProps) => (
                        <div {...contextProps} data-vesta="server-file-row" role="row" tabindex={0} data-protected={access(entry) !== 'none' ? access(entry) : undefined}
                          data-file-name={entry.name} aria-selected={canTrash(entry) ? (isPicked(entry) ? 'true' : 'false') : undefined}
                          data-selected={isPicked(entry) ? '' : undefined}
                          data-drop-folder={entry.kind === 'directory' ? entry.name : undefined}
                          data-drop-over={entry.kind === 'directory' && dropFolder() === entry.name ? '' : undefined}
                          onMouseDown={(event) => { if (event.shiftKey && canTrash(entry)) event.preventDefault(); }}
                          onClick={(event) => {
                            // Clicks from the checkbox, the row menu or anything portalled from them aren't the row's.
                            if (!rowOwnsClick(event)) return;
                            // Ctrl or Cmd adds or removes one row, Shift picks a range. A plain click opens.
                            if (canTrash(entry) && (event.shiftKey || event.ctrlKey || event.metaKey)) {
                              event.preventDefault();
                              if (event.shiftKey) extendTo(entry.name); else toggle(entry.name);
                              return;
                            }
                            open(entry);
                          }}
                          onKeyDown={(event) => {
                            if (event.target !== event.currentTarget || event.altKey) return;
                            if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey) { event.preventDefault(); open(entry); }
                            else if (event.key === ' ') {
                              event.preventDefault();
                              if (!canTrash(entry)) return;
                              if (event.shiftKey) extendTo(entry.name); else toggle(entry.name);
                            }
                          }}
                          onPointerEnter={(event) => { if (event.pointerType !== 'touch' && entry.kind === 'directory' && access(entry) !== 'redirect') folderHover.enter(pathOf(entry)); }}
                          onPointerLeave={() => folderHover.leave()}>
                          <Show when={showChecks()}>
                          <span role="gridcell" data-vesta="server-file-check" onClick={(event) => { event.stopPropagation(); shiftToggle = event.shiftKey; }}>
                            <Show when={canTrash(entry)}>
                              <Checkbox size="sm" aria-label={t('server-files.select', { name: entry.name })} checked={isPicked(entry)}
                                onChange={(on: boolean) => { if (shiftToggle) extendTo(entry.name); else toggle(entry.name, on); shiftToggle = false; }} />
                            </Show>
                          </span>
                          </Show>
                          <span role="gridcell" data-vesta="server-file-open">
                            <span data-vesta="server-file-icon" data-kind={fileKind(pathOf(entry), entry.kind)}>
                              <Icon name={fileIcon[fileKind(pathOf(entry), entry.kind)]} />
                            </span>
                            <span data-vesta="server-file-name">{entry.name}</span>
                            <Show when={access(entry) === 'redirect'}>
                              <Icon name="icons/security/lock" size={12} label={t('server-files.protected')} />
                            </Show>
                            <Show when={access(entry) === 'raw'}>
                              <span data-vesta="server-file-guarded" data-tip={t('server-files.raw-tip')}>
                                <Icon name="icons/security/shield" size={12} label={t('server-files.raw-tip')} />
                              </span>
                            </Show>
                          </span>
                          <span role="gridcell" data-vesta="server-file-meta">{entry.kind === 'directory' ? '' : formatBytes(entry.size)}</span>
                          <span role="gridcell" data-vesta="server-file-meta">{formatDate(entry.modifiedAtMs)}</span>
                          <span role="gridcell" onClick={(event) => event.stopPropagation()}>
                            <Menu placement="bottom-end" trigger={(menuProps) => (
                              <IconButton {...menuProps} variant="ghost" size="sm" tooltip={false} label={t('common.actions-for', { name: entry.name })} icon={<Icon name="icons/content/ellipsis-v" />} />
                            )}>
                              {actions(entry)}
                            </Menu>
                          </span>
                        </div>
                      )}>
                        {actions(entry, true)}
                      </ContextMenu>
                    )}
                  </For>
                </div>
                <Show when={cursor()}>
                  <Button size="sm" variant="ghost" disabled={loading()} onClick={() => void load(directory(), true)}>{t('server-files.load-more')}</Button>
                </Show>
              </Show>
            </Show>
            <Show when={marquee.box()}>
              {(box) => <div data-vesta="server-file-marquee" aria-hidden="true"
                style={{ left: `${box().x}px`, top: `${box().y}px`, width: `${box().width}px`, height: `${box().height}px` }} />}
            </Show>
          </div>
        </Show>
      }>
        {(file) => (
          <Show when={file.mode === 'log'} fallback={
            <FileEditor snapshot={props.snapshot} path={file.path} onClose={() => { setOpened(null); refresh(); }} onDownload={() => void download(file.path)} />
          }>
            <LogFile snapshot={props.snapshot} path={file.path} onClose={() => setOpened(null)} onSwitch={(path) => setOpened({ path, mode: 'log' })} onDownload={(path) => void download(path)} />
          </Show>
        )}
      </Show>

      <Show when={sftpOpen()}>
        <SftpDialog snapshot={props.snapshot} path={directory()} onClose={() => setSftpOpen(false)} onSettings={() => { setSftpOpen(false); setView('sftp'); }} />
      </Show>
      <Show when={serverJar()} keyed>
        {(path) => <CustomJarDialog snapshot={props.snapshot} path={path} onClose={() => setServerJar(null)}
          onAccepted={() => transitionTo(serverPath(id(), { mode: 'main', tab: 'software' }))} />}
      </Show>
      <Show when={preview()}>
        {(image) => (
          <ImageViewer open src={image().src} title={baseName(image().path)} date={formatBytes(image().size)}
            onOpenChange={(open) => { if (!open) setPreview(null); }}
            onDownload={() => void download(image().path)} />
        )}
      </Show>
      <Show when={naming()} keyed>
        {(request) => (
          <NameDialog snapshot={props.snapshot} directory={directory()} siblings={entries()} request={request}
            onClose={() => setNaming(null)}
            onDone={(path) => { setNaming(null); refresh(); if (request.kind === 'file') setOpened({ path, mode: 'editor' }); }} />
        )}
      </Show>
      <Show when={uploads()} keyed>
        {(batch) => (
          <UploadDialog snapshot={props.snapshot} directory={batch.directory} siblings={batch.siblings} files={batch.files} auto={batch.auto}
            onPickMore={() => void pickUploads()}
            onRemove={(localId) => setUploads({ ...batch, files: batch.files.filter((file) => file.localId !== localId), auto: false })}
            onClose={() => { setUploads(null); refresh(); }} />
        )}
      </Show>
      <Show when={trashFailed()}>
        {(result) => (
          <Dialog open size="sm" closeLabel={t('nav.close')} onOpenChange={(open) => { if (!open) setTrashFailed(null); }}
            title={t('server-files.trash-failed-title', { count: result().failed.length })}
            description={t('server-files.trash-failed-description', { count: result().moved })}
            footer={<Button onClick={() => setTrashFailed(null)}>{t('nav.close')}</Button>}>
            <ul data-vesta="server-file-failures">
              <For each={result().failed}>
                {(item) => <li><span data-vesta="server-file-name">{item.name}</span><span>{item.message}</span></li>}
              </For>
            </ul>
          </Dialog>
        )}
      </Show>
    </div>
  );
}

/** Placeholder rows; `selectable` reserves the checkbox column so rows don't shift when they load. */
export function FileSkeleton(props: { selectable?: boolean }) {
  return (
    <div data-vesta="server-file-list" aria-hidden="true" data-selectable={props.selectable ? '' : undefined}>
      <For each={[0, 1, 2, 3, 4, 5]}>
        {() => (
          <div data-vesta="server-file-row">
            <Show when={props.selectable}><span data-vesta="server-file-check" /></Show>
            <span data-vesta="server-file-open"><Skeleton width={20} height={20} radius={4} /><Skeleton width={180} height={12} /></span>
            <Skeleton width={48} height={12} />
            <Skeleton width={110} height={12} />
            <span />
          </div>
        )}
      </For>
    </div>
  );
}

const nameTitles: Record<NameRequest['kind'], MessageId> = {
  file: 'server-files.new-file',
  folder: 'server-files.new-folder',
  rename: 'server-files.rename',
};

/**
 * New file, new folder and rename: one validated name inside the current directory.
 * `perform` writes to another store (a modpack's override files); by default the server's files.
 */
export function NameDialog(props: {
  snapshot: ServerSnapshot; directory: string; siblings: readonly Pick<FileEntry, 'name'>[]; request: NameRequest;
  onClose: () => void; onDone: (path: string) => void;
  perform?: (kind: NameRequest['kind'], path: string, from: string | null, intentId: string) => Promise<unknown>;
}) {
  const [name, setName] = createSignal(untrack(() => props.request.entry?.name ?? ''), { name: 'server-files:name' });
  const [busy, setBusy] = createSignal(false, { name: 'server-files:name-busy' });
  const [error, setError] = createSignal<ServerCommandError | null>(null, { name: 'server-files:name-error' });
  const intents = new IntentMemo();
  const problem = () => (name() ? nameProblem(name(), props.siblings, props.request.entry?.name) : null);
  const target = () => childPath(props.directory, name());
  const unchanged = () => props.request.kind === 'rename' && name().trim() === props.request.entry?.name;
  const id = props.snapshot.connection.id;

  const submit = async () => {
    const path = target();
    if (!path || problem() || unchanged()) return;
    setBusy(true); setError(null);
    const kind = props.request.kind;
    const intentId = intents.idFor({ kind, path });
    try {
      if (props.perform) await props.perform(kind, path, props.request.entry ? childPath(props.directory, props.request.entry.name) : null, intentId);
      else if (kind === 'folder') await serverCommand((client) => client.fileMkdir(id, path, intentId));
      else if (kind === 'file') await serverCommand((client) => client.fileWriteText(id, path, '', null, intentId));
      else await serverCommand((client) => client.fileRename(id, childPath(props.directory, props.request.entry!.name)!, path, null, intentId));
      intents.settle();
      props.onDone(path);
    } catch (reason) {
      intents.settle(reason as ServerCommandError);
      setError(reason as ServerCommandError);
    } finally { setBusy(false); }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) props.onClose(); }} closeLabel={t('nav.close')} size="sm"
      title={t(nameTitles[props.request.kind])}
      footer={<>
        <Button variant="ghost" onClick={props.onClose}>{t('common.cancel')}</Button>
        <Button tone="accent" disabled={busy() || !name().trim() || !!problem() || unchanged()} onClick={() => void submit()}>
          {t(props.request.kind === 'rename' ? 'server-files.rename' : 'server-files.create')}
        </Button>
      </>}
    >
      <form onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <TextField label={t('server-files.name')} value={name()} onChange={setName} error={problem() ? t(problem()!) : undefined} spellcheck="false" autocomplete="off" />
      </form>
      <Show when={target() && isExecutableContent(target()!)}>
        <p data-vesta="server-callout" data-tone="warning">{t('server-files.executable-warning')}</p>
      </Show>
      <ServerErrorNote error={error()} />
    </Dialog>
  );
}

type UploadState = { offset: number; total: number; state: 'waiting' | 'sending' | 'done' | 'failed'; error?: ServerCommandError };

/**
 * Uploads within the server's 256 MiB total, in 1 MiB chunks with per-file progress. Picked
 * and dropped files share it: names already in the folder ask Replace / Keep both / Skip,
 * dropped folders are created first, and a clean drop starts on its own.
 */
function UploadDialog(props: {
  snapshot: ServerSnapshot; directory: string; siblings: FileEntry[]; files: UploadCandidate[]; auto: boolean;
  onPickMore: () => void; onRemove: (localId: string) => void; onClose: () => void;
}) {
  const [progress, setProgress] = createSignal<Record<string, UploadState>>({}, { name: 'server-files:upload-progress' });
  const [running, setRunning] = createSignal(false, { name: 'server-files:upload-running' });
  const [choices, setChoices] = createSignal<Record<string, ConflictChoice>>({}, { name: 'server-files:upload-choices' });
  const [folderError, setFolderError] = createSignal<ServerCommandError | null>(null, { name: 'server-files:upload-folder-error' });
  const id = props.snapshot.connection.id;
  const plan = createMemo(() => planUploads(props.directory, props.files, props.siblings, choices()), { name: 'server-files:upload-plan' });
  const step = (localId: string) => plan().uploads.find((entry) => entry.localId === localId);
  const total = () => props.files.filter((file) => step(file.localId)).reduce((sum, file) => sum + Number(file.size), 0);
  const conflicts = () => props.files.filter((file) => uploadConflict(file, props.siblings));
  const canReplace = (file: UploadCandidate) => uploadConflict(file, props.siblings) === 'file'
    && fileActions(props.snapshot.capabilities, childPath(props.directory, file.name) ?? file.name, { kind: 'file', size: file.size }).delete;
  const problem = (): MessageId | null => plan().problem
    ?? (plan().folders.length && !folderActions(props.snapshot.capabilities).newFolder ? 'server-files.upload.folders-denied' : null);
  const executable = () => plan().uploads.some((entry) => isExecutableContent(entry.path));
  const finished = () => plan().uploads.length > 0 && plan().uploads.every((entry) => progress()[entry.localId]?.state === 'done');
  const ready = () => !running() && !problem() && !plan().unresolved.length && plan().uploads.length > 0;
  const where = () => (props.directory ? baseName(props.directory) : t('server-files.game-root'));
  let cancelled = false;
  let active: string | null = null;

  const put = (localId: string, next: UploadState) => setProgress((current) => ({ ...current, [localId]: next }));
  const choose = (localId: string, choice: string) => setChoices((current) => ({ ...current, [localId]: choice as ConflictChoice }));
  const start = async () => {
    const current = plan();
    setRunning(true);
    setFolderError(null);
    cancelled = false;
    // Folders first, parents before children; one that already exists is fine.
    for (const folder of current.folders) {
      try { await serverCommand((client) => client.fileMkdir(id, folder, newIntentId())); }
      catch (reason) {
        if ((reason as ServerCommandError).code === 'stale_target') continue;
        setFolderError(reason as ServerCommandError);
        setRunning(false);
        return;
      }
    }
    for (const entry of current.uploads) {
      if (cancelled) break;
      if (progress()[entry.localId]?.state === 'done') continue;
      const file = props.files.find((candidate) => candidate.localId === entry.localId)!;
      const size = Number(file.size);
      put(file.localId, { offset: 0, total: size, state: 'sending' });
      try {
        // Replace keeps the original recoverable: it goes to the trash, then the upload creates the file.
        if (entry.mode === 'replace') {
          await serverCommand((client) => client.fileDelete(id, entry.path, null, newIntentId())).catch((reason: ServerCommandError) => {
            if (reason.code !== 'not_found') throw reason;
          });
        }
        const begun = await serverCommand((client) => client.uploadBegin(id, file.localId, entry.path, null, newIntentId()));
        active = begun.uploadId;
        let offset = Number(begun.offset);
        while (offset < size) {
          if (cancelled) throw { code: 'invalid_input' } satisfies ServerCommandError;
          const chunk = await serverCommand((client) => client.uploadChunk(id, begun.uploadId));
          offset = Number(chunk.offset);
          put(file.localId, { offset, total: size, state: 'sending' });
        }
        await serverCommand((client) => client.uploadFinish(id, begun.uploadId));
        active = null;
        put(file.localId, { offset: size, total: size, state: 'done' });
      } catch (reason) {
        if (active) { const uploadId = active; active = null; void serverCommand((client) => client.uploadAbort(id, uploadId)).catch(() => {}); }
        put(file.localId, { offset: 0, total: size, state: 'failed', error: cancelled ? undefined : reason as ServerCommandError });
      }
    }
    setRunning(false);
    if (finished()) toast.show({ title: t('server-files.uploaded', { count: current.uploads.length }), tone: 'success' });
  };
  const close = () => { cancelled = true; props.onClose(); };
  // A drop with nothing to decide starts straight away; anything to choose waits for the owner.
  onSettled(() => { if (props.auto && untrack(ready)) void start(); });

  return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }} closeLabel={t('nav.close')} size="md"
      title={props.directory ? t('server-files.upload-into-title', { name: where() }) : t('server-files.upload-title')}
      description={t('server-files.upload-description', { limit: formatBytes(16 * 1_048_576) })}
      footer={<>
        <Show when={!running() && !finished()}>
          <Button variant="ghost" icon={<Icon name="icons/actions/add" />} onClick={props.onPickMore}>{t('server-files.add-files')}</Button>
        </Show>
        <span data-vesta="server-toolbar-spacer" />
        <Button variant="ghost" onClick={close}>{finished() ? t('nav.close') : t('common.cancel')}</Button>
        <Show when={!finished()}>
          <Button tone="accent" disabled={!ready()} onClick={() => void start()}>{t('server-files.upload')}</Button>
        </Show>
      </>}
    >
      <Show when={conflicts().length && !running() && !finished()}>
        <p data-vesta="server-muted">{t('server-files.upload.choose')}</p>
      </Show>
      <ul data-vesta="server-upload-list">
        <For each={props.files}>
          {(file) => {
            const state = () => progress()[file.localId];
            const conflict = () => uploadConflict(file, props.siblings);
            const skipped = () => choices()[file.localId] === 'skip';
            const target = () => step(file.localId)?.path;
            const renamed = () => (target() && baseName(target()!) !== file.name ? baseName(target()!) : null);
            return (
              <li data-vesta="server-upload-row" data-skipped={skipped() ? '' : undefined}>
                <span data-vesta="server-file-icon" data-kind={fileKind(file.name)}><Icon name={fileIcon[fileKind(file.name)]} /></span>
                <div data-vesta="server-upload-copy">
                  <span data-vesta="server-file-name">
                    {uploadLabel(file)}
                    <Show when={renamed()}>{(name) => <span data-vesta="server-upload-renamed">{t('server-files.upload.renamed', { name: name() })}</span>}</Show>
                  </span>
                  <Show when={state() && state()!.state !== 'failed'} fallback={
                    <span data-vesta="server-file-meta" data-tone={state()?.state === 'failed' || (conflict() && !choices()[file.localId]) ? 'danger' : undefined}>
                      {state()?.error ? t(errorMessage(state()!.error))
                        : skipped() ? t('server-files.upload.skipped')
                          : conflict() === 'directory' ? t('server-files.upload.folder-exists')
                            : conflict() ? t('server-files.upload.exists') : formatBytes(file.size)}
                    </span>
                  }>
                    <Progress size="sm" value={Math.round((state()!.offset / Math.max(1, state()!.total)) * 100)}
                      tone={state()!.state === 'done' ? 'success' : 'accent'}
                      label={state()!.state === 'done' ? t('server-files.upload.done') : `${formatBytes(state()!.offset)} / ${formatBytes(state()!.total)}`} />
                  </Show>
                </div>
                <Show when={conflict() && !running() && !state()}>
                  <SegmentedControl size="sm" aria-label={t('server-files.upload.choose')} value={choices()[file.localId]}
                    onChange={(value) => choose(file.localId, value)}
                    options={[
                      { value: 'replace', label: t('server-files.upload.replace'), disabled: !canReplace(file) },
                      { value: 'keep-both', label: t('server-files.upload.keep-both') },
                      { value: 'skip', label: t('server-files.upload.skip') },
                    ]} />
                </Show>
                <Show when={!running() && state()?.state !== 'done'}>
                  <IconButton size="sm" variant="ghost" icon={<Icon name="icons/actions/close" />} label={t('common.remove')} onClick={() => props.onRemove(file.localId)} />
                </Show>
              </li>
            );
          }}
        </For>
      </ul>
      <p data-vesta="server-muted">{t('server-files.upload-total', { size: formatBytes(total()), limit: formatBytes(16 * 1_048_576) })}</p>
      <Show when={plan().uploads.some((entry) => entry.mode === 'replace')}>
        <p data-vesta="server-muted">{t('server-files.upload.replace-note')}</p>
      </Show>
      <Show when={problem()}>
        {(message) => <p data-vesta="server-callout" data-tone="danger">{t(message())}</p>}
      </Show>
      <Show when={executable()}>
        <p data-vesta="server-callout" data-tone="warning">{t('server-files.executable-warning')}</p>
      </Show>
      <ServerErrorNote error={folderError()} />
    </Dialog>
  );
}

/** Whether this server's Host can remove a trashed copy for good. */
const trashDeletes = (snapshot: ServerSnapshot) => {
  const host = hostIdOf(snapshot);
  return !!host && !!hostInfo(host)?.capabilities?.includes('server-files-v1');
};

/**
 * This device's trash entries on the server, each restorable to its original path. Newer
 * Hosts can also delete one for good: a single row action, so a plain confirm is enough.
 */
function TrashView(props: { snapshot: ServerSnapshot; onRestored: () => void }) {
  const now = useServersClock();
  const id = stableConnectionId(() => props.snapshot);
  const [items, setItems] = createSignal<TrashEntry[]>([], { name: 'server-trash:items' });
  const [loading, setLoading] = createSignal(true, { name: 'server-trash:loading' });
  const [error, setError] = createSignal<ServerCommandError | null>(null, { name: 'server-trash:error' });
  const [restoring, setRestoring] = createSignal<string | null>(null, { name: 'server-trash:restoring' });
  const canRestore = () => folderActions(props.snapshot.capabilities).newFile;
  const canDeleteForever = () => gate(props.snapshot.capabilities, 'files.delete') === 'allowed' && trashDeletes(props.snapshot);
  const [confirming, setConfirming] = createSignal<TrashEntry | null>(null, { name: 'server-trash:confirming' });
  const [deleting, setDeleting] = createSignal(false, { name: 'server-trash:deleting' });
  const load = async () => {
    setLoading(true); setError(null);
    try { setItems((await serverCommand((client) => client.trashList(id(), null))).items); }
    catch (reason) { setError(reason as ServerCommandError); }
    finally { setLoading(false); }
  };
  createEffect(id, () => { void load(); }, { name: 'server-trash:load' });
  const restore = async (entry: TrashEntry) => {
    setRestoring(entry.id);
    try {
      await serverCommand((client) => client.trashRestore(id(), entry.id, newIntentId()));
      toast.show({ title: t('server-files.restored', { path: entry.path }), tone: 'success' });
      props.onRestored();
      await load();
    } catch (reason) {
      const failure = reason as ServerCommandError;
      toast.show({ title: t(failure.code === 'stale_target' ? 'server-files.restore-exists' : errorMessage(failure)), tone: 'danger' });
    } finally { setRestoring(null); }
  };
  const deleteForever = async (entry: TrashEntry) => {
    setDeleting(true);
    try {
      await serverCommand((client) => client.trashDelete(id(), entry.id));
    } catch (reason) {
      const failure = reason as ServerCommandError;
      // Already gone (another device, or it expired): the outcome the user asked for.
      if (failure.code !== 'not_found') {
        toast.show({ title: t(errorMessage(failure)), tone: 'danger' });
        return;
      }
    } finally { setDeleting(false); }
    setConfirming(null);
    setItems((rows) => rows.filter((row) => row.id !== entry.id));
    toast.show({ title: t('server-files.deleted-forever', { name: baseName(entry.path) }), tone: 'success' });
  };
  const ago = (ms: number) => { const value = age(ms, now()); return t(value.message, { count: value.count }); };

  return (
    <div data-vesta="server-pane-body" class="server-files-body">
      <p data-vesta="server-muted">{t('server-files.trash-description')}</p>
      <ServerErrorNote error={error()} onRetry={() => void load()} />
      <Show when={!loading() || items().length} fallback={<FileSkeleton />}>
        <Show when={items().length} fallback={<EmptyState variant="inline" icon="icons/actions/delete" title={t('server-files.trash-empty')} />}>
          <div data-vesta="server-file-list" data-trash role="table" aria-label={t('server-files.trash')}>
            <For each={items()}>
              {(entry) => (
                <div data-vesta="server-file-row" role="row">
                  <span role="cell" data-vesta="server-file-open" data-static>
                    <span data-vesta="server-file-icon" data-kind={fileKind(entry.path)}><Icon name={fileIcon[fileKind(entry.path)]} /></span>
                    <span data-vesta="server-file-name">{baseName(entry.path)}</span>
                    <span data-vesta="server-file-meta">{parentPath(entry.path) || t('server-files.game-root')}</span>
                  </span>
                  <span role="cell" data-vesta="server-file-meta">{formatBytes(entry.size)}</span>
                  <span role="cell" data-vesta="server-file-meta">{t('server-files.deleted-ago', { time: ago(entry.trashedAtMs) })}</span>
                  <span role="cell">
                    <Show when={canRestore()}>
                      <Button size="sm" variant="ghost" disabled={restoring() === entry.id} onClick={() => void restore(entry)}>{t('server-files.restore')}</Button>
                    </Show>
                    <Show when={canDeleteForever()}>
                      <Button size="sm" variant="ghost" tone="danger" disabled={restoring() === entry.id} onClick={() => setConfirming(entry)}>{t('server-files.delete-forever')}</Button>
                    </Show>
                  </span>
                </div>
              )}
            </For>
          </div>
        </Show>
      </Show>
      <ConfirmDialog
        open={!!confirming()}
        title={t('server-files.delete-forever-title', { name: baseName(confirming()?.path ?? '') })}
        description={t('server-files.delete-forever-description')}
        confirmLabel={t('server-files.delete-forever')}
        tone="danger"
        busy={deleting()}
        onConfirm={() => { const entry = confirming(); if (entry) void deleteForever(entry); }}
        onCancel={() => setConfirming(null)}
      />
    </div>
  );
}
