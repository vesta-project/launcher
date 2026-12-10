// Remove a server that lives on a Vesta Server, from the launcher. Owners of the machine only.
// API v1 removal (`removed-servers-v1`) is always soft, so there is no dialog: asking runs the
// removal at once, and the toast offers Undo for exactly that removal (its revision). Each
// attempt keeps one key, so asking again after a dropped answer can't remove twice.
import { Button, toast } from '@vesta/ui';
import { Show, createEffect, createSignal, untrack } from 'solid-js';
import { SettingRow } from '../../components/setting-row';
import { transitionTo } from '../../app/transition';
import { route } from '../../app/router';
import { t } from '../../localization';
import { attemptKeys, canRemoveFromMachine, removeProblem, removeProblemLines } from '../../features/servers/host-remove';
import { retentionDays, undoProblemLine } from '../../features/servers/host-removed';
import { ensureHostInfo, hostInfo, hostOffersRemove, removeHostServerV1, restoreHostServerV1, vestaHost } from '../../features/servers/hosts-store';
import type { ServerRestored } from '../../features/servers/native-hosts';
import { refreshServers } from '../../features/servers/store';
import { daysLabel } from './host-removed';
import { SettingsPanel } from './settings-parts';
import { hideServer, removeServer } from '../../features/servers/store';

/** How long the server's machine keeps removed servers, as words ("7 days"). */
const keptFor = (hostId: string | undefined) => daysLabel(retentionDays(hostId ? hostInfo(hostId) : undefined));
import type { ServerSnapshot } from '../../features/servers/native';
import './host-remove.css';

/** `hostId:serverId` connections belong to a Vesta Server machine. */
export function machineRef(snapshot: ServerSnapshot): { hostId: string; serverId: string } | null {
  const connection = snapshot.connection;
  if (connection.signInMethod !== 'host' || !connection.serverId) return null;
  const suffix = `:${connection.serverId}`;
  return connection.id.endsWith(suffix) ? { hostId: connection.id.slice(0, -suffix.length), serverId: connection.serverId } : null;
}

/**
 * Runs the removal as soon as `open` turns true (there is nothing to confirm), then calls
 * `onOpenChange(false)`. Only Host owners get here (`machineRemoval`), and owners can restore.
 */
export function HostRemoveDialog(props: { snapshot: ServerSnapshot; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [busy, setBusy] = createSignal(false, { name: 'host-remove:busy' });
  const keys = attemptKeys();
  const name = () => props.snapshot.connection.name;
  const ref = () => machineRef(props.snapshot);
  const machine = () => { const current = ref(); return (current && vestaHost(current.hostId)?.name) || t('servers.host-remove.your-machine'); };

  /** Removed (or gone already): leave its page, say so with the way back, and drop the saved connection. */
  const finish = (hostId: string, id: string, server: string, where: string, undo: { label: string; run: () => Promise<ServerRestored> } | null) => {
    hideServer(id);
    keys.reset();
    props.onOpenChange(false);
    if (route().section === id) transitionTo('/servers');
    toast.show({
      title: t('servers.host-remove.done', { name: server, machine: where }),
      description: t('servers.host-remove.done-help', { machine: where, time: keptFor(hostId) }),
      tone: 'success',
      duration: 10_000,
      // The way back: the machine kept it, so Undo brings it straight back.
      actions: undo ? [{ label: undo.label, onClick: () => {
        void undo.run()
          .then((receipt) => { void refreshServers(); toast.show({ tone: 'success', title: t('vesta-server.removed.restored', { name: server }), description: receipt.name !== server ? t('vesta-server.removed.restored-as', { server: receipt.name, port: String(receipt.gamePort) }) : undefined }); })
          .catch((reason) => toast.show({ tone: 'danger', title: t(undoProblemLine(reason), { name: server }) }));
      } }] : undefined,
    });
    // The machine no longer has it: drop the saved connection too.
    void removeServer(id).catch(() => { /* Hidden already, and the machine's list no longer has it. */ });
  };

  const removeNow = async () => {
    const current = ref();
    if (!current || busy()) return;
    const id = props.snapshot.connection.id;
    const server = name();
    const where = machine();
    setBusy(true);
    const working = toast.show({ title: t('servers.host-remove.removing-name', { name: server }), progress: null, dismissible: false });
    try {
      const receipt = await removeHostServerV1(current.hostId, current.serverId, keys.for('v1'));
      finish(current.hostId, id, server, where,
        { label: t('servers.host-remove.undo-now'), run: () => restoreHostServerV1(current.hostId, current.serverId, receipt.revision, crypto.randomUUID()) });
    } catch (reason) {
      const why = removeProblem(reason);
      // Already gone from the machine: finish as removed, without an Undo for a removal we didn't see.
      if (why === 'gone') finish(current.hostId, id, server, where, null);
      else {
        keys.reset();
        props.onOpenChange(false);
        toast.show({ tone: 'danger', title: t(removeProblemLines[why], { name: server, machine: where }) });
      }
    } finally {
      toast.dismiss(working);
      setBusy(false);
    }
  };
  createEffect(() => props.open, (open) => { if (open) void removeNow(); });

  return null;
}

/** The machine's name when this person owns the server's Vesta Server and it offers removal here; else null. */
export function machineRemoval(snapshot: ServerSnapshot): string | null {
  const ref = machineRef(snapshot);
  if (ref) ensureHostInfo(ref.hostId);
  if (!ref || !hostOffersRemove(ref.hostId) || !canRemoveFromMachine(hostInfo(ref.hostId)?.role ?? snapshot.connection.role)) return null;
  return vestaHost(ref.hostId)?.name ?? t('servers.host-remove.your-machine');
}

/**
 * Settings > General: the server's danger panel, last on the page, for owners of its Vesta Server.
 * The header menu's "Remove from" and the Host page run this same removal.
 */
export function HostRemoveRow(props: { snapshot: ServerSnapshot }) {
  const [open, setOpen] = createSignal(false, { name: 'host-remove:row-open' });
  const olderHost = () => {
    const ref = machineRef(props.snapshot);
    if (!ref) return null;
    const info = hostInfo(ref.hostId);
    if (!info || !canRemoveFromMachine(info.role ?? props.snapshot.connection.role) || hostOffersRemove(ref.hostId)) return null;
    return vestaHost(ref.hostId)?.name ?? t('servers.host-remove.your-machine');
  };
  // Remembered once shown, so the row stays put while the removal runs.
  const [shown, setShown] = createSignal(untrack(() => machineRemoval(props.snapshot)), { name: 'host-remove:row-machine' });
  return (
    <Show when={machineRemoval(props.snapshot) ?? (open() ? shown() : null)} fallback={
      <Show when={olderHost()}>
        {(machine) => (
          <SettingsPanel title={t('vesta-server.host.danger')} danger name="remove">
            <SettingRow label={t('servers.host-remove.setting')} description={t(removeProblemLines.older, { machine: machine() })} children={null} />
          </SettingsPanel>
        )}
      </Show>
    }>
      {(machine) => (
        <SettingsPanel title={t('vesta-server.host.danger')} danger name="remove">
          <SettingRow label={t('servers.host-remove.setting')} description={t('servers.host-remove.setting-help', { machine: machine(), time: keptFor(machineRef(props.snapshot)?.hostId) })}>
            <Button size="sm" variant="outline" tone="danger" onClick={() => { setShown(machine()); setOpen(true); }}>{t('servers.host-remove.action')}</Button>
          </SettingRow>
          <HostRemoveDialog snapshot={props.snapshot} open={open()} onOpenChange={setOpen} />
        </SettingsPanel>
      )}
    </Show>
  );
}
