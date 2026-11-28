import { EditConflictNotice, useEditRevision } from '../edit-conflict';
import { IconPicker, Switch, Skeleton, TextArea, TextField, toast } from '@vesta/ui';
import { Show, createMemo, createSignal } from 'solid-js';
import { t } from '../../../localization';
import { serverArt, initials } from '../../../features/servers/art';
import { gate } from '../../../features/servers/capabilities';
import { stableConnectionId } from '../../../features/servers/connection-id';
import { normalizeServerIcon } from '../../../features/servers/icon-image';
import { defaultInstanceIcons } from '../../../features/instances/icon-catalog';
import { IntentMemo } from '../../../features/servers/model';
import { seedServerResource, useServerResource } from '../../../features/servers/resources';
import { brandingResource, eulaResource } from '../../../features/servers/server-resources';
import type { ServerCommandError, ServerSnapshot } from '../../../features/servers/native';
import { serverCommand, serverIcon, setServerIcon } from '../../../features/servers/store';
import { ServerErrorNote } from '../parts';
import { SaveBar, SettingsPage, SettingsPanel } from '../settings-parts';
import { HostRemoveRow } from '../host-remove-dialog';
import { useServerListMessage } from './server-list-message';
import { PropertyKeysSwitch } from './properties-tab';

const NAME_LIMIT = 128;
const DESCRIPTION_LIMIT = 1024;

/**
 * General: the server's one icon, name and description, the message in Minecraft's server list,
 * then the EULA. Each fact shows once: the list preview is the only other place the icon and
 * name appear, because that is what players will see.
 */
export function ServerProfilePanel(props: { snapshot: ServerSnapshot }) {
  const id = stableConnectionId(() => props.snapshot);
  const eula = useServerResource(id, eulaResource);
  const branding = useServerResource(id, brandingResource);
  const editRevision = useEditRevision(() => branding.value()?.revision);
  // Null drafts read through to the saved profile.
  const [nameDraft, setNameDraft] = createSignal<string | null>(null, { name: 'server-profile:name' });
  const [descriptionDraft, setDescriptionDraft] = createSignal<string | null>(null, { name: 'server-profile:description' });
  const [error, setError] = createSignal<ServerCommandError | null>(null, { name: 'server-profile:error' });
  const [busy, setBusy] = createSignal(false, { name: 'server-profile:busy' });
  const textIntents = new IntentMemo();
  const iconIntents = new IntentMemo();
  const eulaIntents = new IntentMemo();
  const canEdit = () => gate(props.snapshot.capabilities, 'config.edit') === 'allowed';

  const name = () => nameDraft() ?? branding.value()?.name ?? '';
  const description = () => descriptionDraft() ?? branding.value()?.description ?? '';
  const discard = () => { editRevision.reset(); setError(null); setNameDraft(null); setDescriptionDraft(null); };

  const patch = () => {
    const current = branding.value();
    if (!current) return {};
    const next: { name?: string; description?: string } = {};
    if (name().trim() !== current.name) next.name = name().trim();
    if (description() !== (current.description ?? '')) next.description = description();
    return next;
  };
  const changeCount = () => Object.keys(patch()).length;
  const nameProblem = () => (!name().trim() ? t('servers.profile.name-required') : [...name()].length > NAME_LIMIT ? t('servers.profile.too-long', { max: NAME_LIMIT }) : undefined);
  const descriptionProblem = () => ([...description()].length > DESCRIPTION_LIMIT ? t('servers.profile.too-long', { max: DESCRIPTION_LIMIT }) : undefined);

  const save = async () => {
    const current = branding.value();
    const changes = patch();
    if (!current || !Object.keys(changes).length || editRevision.conflict()) return;
    const intentId = textIntents.idFor({ changes, revision: current.revision });
    setBusy(true); setError(null);
    try {
      seedServerResource(id(), brandingResource, await serverCommand((client) => client.updateBranding(id(), changes, current.revision, intentId)));
      textIntents.settle();
      discard();
      toast.show({ title: t('servers.profile.saved'), tone: 'success' });
    } catch (reason) {
      const failure = reason as ServerCommandError;
      textIntents.settle(failure);
      if (failure.code === 'stale_target' || failure.code === 'conflict') {
        setError(failure);
        toast.show({ title: t('servers.profile.stale'), tone: 'warning' });
        await branding.refresh();
      } else setError(failure);
    } finally { setBusy(false); }
  };

  const reconcileIcon = async () => {
    try { setServerIcon(id(), await serverCommand((client) => client.icon(id()))); } catch { /* keep the cached icon */ }
  };
  /** Art made from the name, shown while the server has no icon of its own. */
  const fallbackArt = () => serverArt(props.snapshot.connection.serverId || id(), initials(branding.value()?.name ?? props.snapshot.connection.name));
  // One icon: Vesta Server writes it to the game's server-icon.png too, so the server list
  // (awake or asleep) and Vesta always show the same picture.
  const writeIcon = async (run: (intentId: string) => Promise<void>, key: unknown, next: string | null) => {
    const intentId = iconIntents.idFor(key);
    setBusy(true); setError(null);
    try {
      await run(intentId);
      iconIntents.settle();
      setServerIcon(id(), next);
    } catch (reason) {
      const failure = reason as ServerCommandError;
      iconIntents.settle(failure);
      setError(failure);
      // Uncertain or stale writes are reconciled from the server before the next attempt.
      await reconcileIcon();
    } finally { setBusy(false); }
  };
  const pick = async (file: File | undefined) => {
    if (!file) return;
    let png: string;
    try { png = await normalizeServerIcon(file); } catch {
      toast.show({ title: t('servers.profile.icon-unreadable'), tone: 'danger' });
      return;
    }
    await writeIcon((intentId) => serverCommand((client) => client.setIcon(id(), png, intentId)), { set: png }, png);
  };
  const clear = () => writeIcon((intentId) => serverCommand((client) => client.clearIcon(id(), intentId)), { clear: true }, null);

  const shownPicture = () => serverIcon(id()) ?? fallbackArt();
  /** A built-in icon is redrawn into the PNG the server stores, like an upload. "generated" clears it. */
  const chooseIcon = async (value: string) => {
    if (busy() || value === 'current') return;
    if (value === 'generated') { await clear(); return; }
    const src = defaultInstanceIcons.find((option) => option.value === value)?.src;
    if (!src) return;
    try { await pick(new File([await (await fetch(src)).blob()], 'icon')); }
    catch { toast.show({ title: t('servers.profile.icon-unreadable'), tone: 'danger' }); }
  };
  // The current icon is listed once, whatever it came from (an upload or the game's own file).
  const iconOptions = createMemo(() => {
    const current = serverIcon(id());
    return [
      ...(current ? [{ value: 'current', src: current, label: t('servers.profile.icon-current') }] : []),
      { value: 'generated', src: fallbackArt(), label: t('servers.profile.icon-generated') },
      ...defaultInstanceIcons,
    ];
  }, { name: 'server-profile:icon-options' });

  const setEula = async (accepted: boolean) => {
    if (busy()) return;
    setBusy(true); setError(null);
    const intent = eulaIntents.idFor({ accepted });
    try { seedServerResource(id(), eulaResource, await serverCommand(client => client.eulaUpdate(id(), accepted, intent))); eulaIntents.settle(); }
    catch (reason) { const failure = reason as ServerCommandError; eulaIntents.settle(failure); setError(failure); }
    finally { setBusy(false); }
  };

  // The server list message saves with the profile, under one save bar.
  const list = useServerListMessage(() => props.snapshot);
  const total = () => changeCount() + list.dirtyCount();
  const saveAll = async () => {
    const before = changeCount();
    if (before) await save();
    const saved = await list.save();
    if (saved && !before) toast.show({ title: t('servers.presence.saved'), tone: 'success' });
  };
  const discardAll = () => { discard(); list.discard(); };

  return (
    <SettingsPage saveBar={
      <SaveBar show={total() > 0} label={t('server-settings.unsaved', { count: total() })} busy={busy() || list.busy()}
        disabled={editRevision.conflict() || !canEdit() || !!nameProblem() || !!descriptionProblem() || list.blocked()} onDiscard={discardAll} onSave={() => void saveAll()} />
    }>
      {/* The running message is server.properties' motd, so General offers the same switch. */}
      <PropertyKeysSwitch />
      <SettingsPanel title={t('servers.profile.title')} name="profile">
        <EditConflictNotice id={id()} resource="branding" show={editRevision.conflict()} current={branding.value()} onReview={editRevision.review} />
        <ServerErrorNote error={error() ?? branding.error()} onRetry={() => void branding.refresh()} />
        <Show when={branding.value()} fallback={<Show when={!branding.error()}><Skeleton height={180} radius={0} /></Show>}>
          <div data-vesta="settings-panel-body" data-server-profile>
            {/* Same icon and name pattern as an instance's General settings. */}
            <div data-vesta="server-identity">
              <Show when={canEdit()} fallback={<img data-vesta="server-profile-icon" src={shownPicture()} alt={t('servers.profile.icon')} draggable="false" />}>
                <IconPicker value={serverIcon(id()) ? 'current' : 'generated'} preview={shownPicture()} options={iconOptions()}
                  onSelect={(value) => void chooseIcon(value)} onUpload={(file) => { if (!busy()) void pick(file); }} />
              </Show>
              <div>
                <TextField size="sm" label={t('servers.profile.name')} value={name()} disabled={!canEdit()} error={nameProblem()} onChange={value => { editRevision.begin(); setNameDraft(value); }} />
              </div>
            </div>
            <p data-vesta="server-identity-help">{t('servers.profile.icon-description')}</p>
            <div data-vesta="server-setting-block">
              <div data-vesta="setting-row-copy">
                <span data-vesta="setting-row-label">{t('servers.profile.description')}</span>
                <span data-vesta="setting-row-description">{t('servers.profile.description-help')}</span>
              </div>
              <TextArea size="sm" aria-label={t('servers.profile.description')} value={description()} rows={3}
                disabled={!canEdit()} error={descriptionProblem()} onChange={value => { editRevision.begin(); setDescriptionDraft(value); }} />
            </div>
          </div>
        </Show>
      </SettingsPanel>
      <list.Panel />
      {/* One fact, so the card header carries it: no row repeating the title below. */}
      <SettingsPanel title={t('servers.eula.title')} name="eula" description={t('servers.eula.setting-description')}
        action={<Switch checked={eula.value()?.accepted ?? false} disabled={busy() || !canEdit() || !eula.value()} onChange={value => void setEula(value)} aria-label={t('servers.eula.title')} />}>
        <ServerErrorNote error={eula.error()} onRetry={() => void eula.refresh()} />
      </SettingsPanel>
      <HostRemoveRow snapshot={props.snapshot} />
    </SettingsPage>
  );
}
