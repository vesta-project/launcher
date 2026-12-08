// Machine settings: how much disk the machine has and what uses it. The machine answers from
// its last background measurement, so this reads instantly; "Measure now" asks for a fresh one
// and the panel follows it until it finishes. Owners only, on machines with `storage`.
import { Button, Dialog, Progress, toast } from '@vesta/ui';
import { For, Show, createEffect, createSignal, onSettled } from 'solid-js';
import { Icon } from '../../components/icon';
import { SettingRow } from '../../components/setting-row';
import { t } from '../../localization';
import type { MessageId } from '../../localization/messages';
import { age } from '../../features/servers/model';
import {
  CLEANUP_LOG_DAYS, biggestParts, cleanupTargets, formatStorage, hostHas, lifecycleProblem, lifecycleProblemLines, partLabels, planOutOfDate, planRows, volumeUse,
  type LifecycleProblem,
} from '../../features/servers/host-removed';
import { hostCommand, hostInfo, vestaHost } from '../../features/servers/hosts-store';
import type { HostStorage, StoragePlan, StoragePlanChange } from '../../features/servers/native-hosts';
import { useServersClock } from '../../features/servers/store';
import { hostConnectionId } from '../../features/servers/native-hosts';
import { ServerStorageDetail } from './server-storage';
import { Card as Panel } from '../settings/parts';
import './host-removed.css';

const POLL_MS = 2000;

export function StoragePanel(props: { hostId: string; refresh?: number }) {
  const now = useServersClock();
  const [storage, setStorage] = createSignal<HostStorage | null>(null, { name: 'host-storage:value' });
  const [problem, setProblem] = createSignal<LifecycleProblem | null>(null, { name: 'host-storage:problem' });
  const [asking, setAsking] = createSignal(false, { name: 'host-storage:asking' });
  /** The server row whose breakdown is open. */
  const [open, setOpen] = createSignal<string | null>(null, { name: 'host-storage:open' });
  const [cleaning, setCleaning] = createSignal(false, { name: 'host-storage:cleaning' });
  const shown = () => hostHas(hostInfo(props.hostId), 'storage');
  const cleans = () => hostHas(hostInfo(props.hostId), 'storage-cleanup-v1');

  const load = async () => {
    if (!shown()) return;
    try { setStorage(await hostCommand((client) => client.storage(props.hostId))); setProblem(null); }
    catch (reason) { setProblem(lifecycleProblem(reason)); }
  };
  onSettled(() => void load());
  // Removing, restoring or deleting changes the numbers; the host settings page bumps `refresh`.
  createEffect(() => props.refresh ?? 0, (count) => { if (count) void load(); });
  // Follow a running measurement until it lands.
  createEffect(() => storage()?.measuring ?? false, (measuring) => {
    if (!measuring) return;
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  });

  const measure = async () => {
    setAsking(true);
    setProblem(null);
    try {
      await hostCommand((client) => client.measureStorage(props.hostId));
      setStorage((current) => (current ? { ...current, measuring: true } : current));
      await load();
    } catch (reason) { setProblem(lifecycleProblem(reason)); }
    finally { setAsking(false); }
  };

  const measured = () => {
    const at = Date.parse(storage()?.measuredAt ?? '');
    if (!Number.isFinite(at)) return t('vesta-server.storage.never');
    const ago = age(at, now());
    return t('vesta-server.storage.measured', { time: t(ago.message, { count: ago.count }) });
  };

  return (
    <Show when={shown()}>
      <Panel title={t('vesta-server.storage.title')} description={storage()?.measuring ? t('vesta-server.storage.measuring') : measured()} action={
        <Button size="sm" variant="ghost" icon={<Icon name="icons/actions/refresh" />} disabled={asking() || !!storage()?.measuring}
          onClick={() => void measure()}>{t('vesta-server.storage.measure')}</Button>
      }>
        <Show when={storage()} fallback={<Show when={!problem()}><p data-vesta="server-muted" class="server-panel-note">{t('vesta-server.host.checking')}</p></Show>}>
          {(value) => (
            <div data-vesta="host-storage">
              <For each={value().volumes}>
                {(volume) => {
                  const use = () => volumeUse(volume);
                  return (
                    <div data-vesta="host-storage-volume" data-low={use().low ? '' : undefined}>
                      <Progress size="sm" value={use().fraction * 100} tone={use().low ? 'danger' : 'accent'}
                        label={<span data-vesta="host-storage-volume-label">{volume.label}<Show when={use().low}><span data-vesta="host-storage-low">{t('vesta-server.storage.low')}</span></Show></span>}
                        valueLabel={t('vesta-server.storage.free', { free: formatStorage(volume.freeBytes), value: formatStorage(volume.totalBytes) })} />
                    </div>
                  );
                }}
              </For>
              <ul data-vesta="host-storage-list">
                <For each={value().servers}>
                  {(server) => (
                    <li data-vesta="host-storage-server" data-open={open() === server.serverId ? '' : undefined}>
                      <button type="button" data-vesta="host-storage-row" aria-expanded={open() === server.serverId ? 'true' : 'false'}
                        data-tip={t('vesta-server.storage.show')}
                        onClick={() => { setOpen((current) => (current === server.serverId ? null : server.serverId)); }}>
                        <Icon name="icons/rail/servers" size={16} />
                        <span data-vesta="host-storage-text">
                          <span data-vesta="host-storage-name" data-tip-overflow>{server.name}</span>
                          <span data-vesta="host-storage-meta">
                            {biggestParts(server.parts).map((part) => `${t(partLabels[part.part])} ${formatStorage(part.bytes)}`).join(' · ')}
                          </span>
                        </span>
                        <span data-vesta="host-storage-size">{formatStorage(server.bytes)}</span>
                        <Icon name="icons/controls/chevron-down" size={14} />
                      </button>
                      <Show when={open() === server.serverId}>
                        <ServerStorageDetail connectionId={hostConnectionId({ hostId: props.hostId, serverId: server.serverId })} />
                      </Show>
                    </li>
                  )}
                </For>
                <Show when={value().removed.count > 0}>
                  <li>
                    <Icon name="icons/actions/delete" size={16} />
                    <span data-vesta="host-storage-text">
                      <span data-vesta="host-storage-name">{t('vesta-server.storage.removed')}</span>
                      <span data-vesta="host-storage-meta">{t('vesta-server.host.servers-count', { count: value().removed.count })}</span>
                    </span>
                    <span data-vesta="host-storage-size">{formatStorage(value().removed.bytes)}</span>
                  </li>
                </Show>
                <Show when={value().backups.bytes > 0}>
                  <li>
                    <Icon name="icons/content/storage" size={16} />
                    <span data-vesta="host-storage-text"><span data-vesta="host-storage-name">{t('vesta-server.storage.backups')}</span></span>
                    <span data-vesta="host-storage-size">{formatStorage(value().backups.bytes)}</span>
                  </li>
                </Show>
                <Show when={value().caches.length > 0}>
                  <li>
                    <Icon name="icons/actions/download" size={16} />
                    <span data-vesta="host-storage-text"><span data-vesta="host-storage-name">{t('vesta-server.storage.caches')}</span></span>
                    <span data-vesta="host-storage-size">{formatStorage(value().caches.reduce((sum, cache) => sum + cache.bytes, 0))}</span>
                  </li>
                </Show>
                <Show when={value().other > 0}>
                  <li>
                    <Icon name="icons/content/folder" size={16} />
                    <span data-vesta="host-storage-text"><span data-vesta="host-storage-name">{t('vesta-server.storage.other')}</span></span>
                    <span data-vesta="host-storage-size">{formatStorage(value().other)}</span>
                  </li>
                </Show>
              </ul>
              <Show when={cleans()}>
                <SettingRow label={t('vesta-server.cleanup.setting')} description={t('vesta-server.cleanup.setting-help', { count: CLEANUP_LOG_DAYS })}>
                  <Button size="sm" variant="outline" onClick={() => setCleaning(true)}>{t('vesta-server.cleanup.review')}</Button>
                </SettingRow>
              </Show>
            </div>
          )}
        </Show>
        <Show when={problem()}>
          {(why) => <p data-vesta="server-callout" data-tone={why() === 'rate' ? 'warning' : 'danger'} role="alert">{t(lifecycleProblemLines[why()], { name: '', machine: '' })}</p>}
        </Show>
      </Panel>
      <Show when={cleaning()}>
        <CleanupDialog hostId={props.hostId} onClose={(done) => { setCleaning(false); if (done) void load(); }} />
      </Show>
    </Show>
  );
}

const changeLines: Record<StoragePlanChange['target']['kind'], MessageId> = {
  trash: 'vesta-server.cleanup.trash',
  logs: 'vesta-server.cleanup.logs',
  removed: 'vesta-server.cleanup.removed',
  cache: 'vesta-server.storage.caches',
};

/**
 * `storage-cleanup-v1`: the review is the plan the machine made, and the button applies that
 * plan by id and digest, so nothing outside the review is cleaned. If the machine changed in
 * between (412) or the plan ran out (410), it plans again and says so in one line.
 */
function CleanupDialog(props: { hostId: string; onClose: (done: boolean) => void }) {
  const [plan, setPlan] = createSignal<StoragePlan | null>(null, { name: 'host-cleanup:plan' });
  const [busy, setBusy] = createSignal(false, { name: 'host-cleanup:busy' });
  const [note, setNote] = createSignal<'refreshed' | LifecycleProblem | null>(null, { name: 'host-cleanup:note' });
  /** One key per plan, so a retry after a lost answer applies the same plan once. */
  const applyKeys = new Map<string, string>();
  const machine = () => vestaHost(props.hostId)?.name ?? t('servers.host-remove.your-machine');

  const makePlan = async () => {
    try { setPlan(await hostCommand((client) => client.storagePlan(props.hostId, cleanupTargets(), crypto.randomUUID()))); return true; }
    catch (reason) { setNote(lifecycleProblem(reason)); return false; }
  };
  onSettled(() => void makePlan());

  const apply = async () => {
    const current = plan();
    if (!current || busy()) return;
    setBusy(true);
    setNote(null);
    const key = applyKeys.get(current.planId) ?? crypto.randomUUID();
    applyKeys.set(current.planId, key);
    try {
      const result = await hostCommand((client) => client.applyStoragePlan(props.hostId, current.planId, current.digest, key));
      toast.show({ tone: 'success', title: t('vesta-server.cleanup.done', { value: formatStorage(result.bytes) }) });
      props.onClose(true);
    } catch (reason) {
      if (planOutOfDate(reason)) { setPlan(null); if (await makePlan()) setNote('refreshed'); }
      else setNote(lifecycleProblem(reason));
    } finally { setBusy(false); }
  };

  const label = (change: StoragePlanChange) => t(changeLines[change.target.kind], { name: change.name ?? '', count: CLEANUP_LOG_DAYS });
  const close = () => { if (!busy()) props.onClose(false); };

  return (
    <Dialog closeLabel={t('nav.close')} dismissible={!busy()} open onOpenChange={(open) => { if (!open) close(); }} size="sm"
      title={t('vesta-server.cleanup.title')}
      description={t('vesta-server.cleanup.description', { machine: machine() })}
      footer={
        <>
          <Button variant="ghost" disabled={busy()} onClick={close}>{t('common.cancel')}</Button>
          <Button tone="danger" disabled={busy() || !plan() || !planRows(plan()!).length} onClick={() => void apply()}>
            {busy() ? t('vesta-server.cleanup.cleaning') : t('vesta-server.cleanup.action')}
          </Button>
        </>
      }>
      <Show when={plan()} fallback={<Show when={!note()}><p data-vesta="server-muted">{t('vesta-server.host.checking')}</p></Show>}>
        {(current) => (
          <Show when={planRows(current()).length} fallback={<p data-vesta="server-muted">{t('vesta-server.cleanup.empty')}</p>}>
            <ul data-vesta="host-storage-list">
              <For each={planRows(current())}>
                {(change) => (
                  <li>
                    <span data-vesta="host-storage-text"><span data-vesta="host-storage-name" data-tip-overflow>{label(change)}</span></span>
                    <span data-vesta="host-storage-size">{formatStorage(change.bytes)}</span>
                  </li>
                )}
              </For>
            </ul>
            <p data-vesta="server-muted">{t('vesta-server.purge.frees', { value: formatStorage(current().bytes) })}</p>
          </Show>
        )}
      </Show>
      <Show when={note()}>
        {(why) => (
          <p data-vesta="server-callout" data-tone={why() === 'refreshed' ? 'warning' : 'danger'} role="status">
            {why() === 'refreshed' ? t('vesta-server.cleanup.refreshed') : t(lifecycleProblemLines[why() as LifecycleProblem], { name: '', machine: machine() })}
          </p>
        )}
      </Show>
    </Dialog>
  );
}
