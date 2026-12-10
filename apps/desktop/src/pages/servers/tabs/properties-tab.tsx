import { EditConflictNotice, useEditRevision } from '../edit-conflict';
import { Badge, Button, Dialog, NumberField, Select, Skeleton, Switch, TextField, toast } from '@vesta/ui';
import type { JSX } from '@solidjs/web';
import { For, Show, createEffect, createMemo, createSignal, onCleanup } from 'solid-js';
import { Icon } from '../../../components/icon';
import { t } from '../../../localization';
import type { MessageId } from '../../../localization/messages';
import { gate } from '../../../features/servers/capabilities';
import { stableConnectionId } from '../../../features/servers/connection-id';
import { errorMessage } from '../../../features/servers/errors';
import { IntentMemo } from '../../../features/servers/model';
import {
  MAX_CHANGES, diffChanges, effectiveValue, groupRows, groupSummary, parseProperties, propertyDef,
  propertyGroups, propertyScopes, scopeShowsRaw, unreportedKeys, valueProblem, weakeningKeys,
  type PropertyDef, type PropertyGroup, type PropertyScope,
} from '../../../features/servers/properties-model';
import { clearSettingFocus, focusedSettingKey } from '../../../features/servers/settings-focus';
import { useServerResource } from '../../../features/servers/resources';
import { propertiesResource } from '../../../features/servers/server-resources';
import { putSnapshot, serverCommand, useServersClock } from '../../../features/servers/store';
import type { PropertyValue, ServerCommandError, ServerSnapshot } from '../../../features/servers/native';
import { Sensitive, ServerErrorNote } from '../parts';
import { SaveBar, SettingsGroup, SettingsPage, SettingsPanel } from '../settings-parts';

const optionLabels: Record<string, MessageId> = {
  peaceful: 'server-settings.option.peaceful', easy: 'server-settings.option.easy', normal: 'server-settings.option.normal', hard: 'server-settings.option.hard',
  survival: 'server-settings.option.survival', creative: 'server-settings.option.creative', adventure: 'server-settings.option.adventure', spectator: 'server-settings.option.spectator',
};
const optionLabel = (value: string) => (optionLabels[value] ? t(optionLabels[value]) : value.replace(/^minecraft:/, '').replace(/_/g, ' '));

/** Keys whose raw values can carry addresses; blurred in privacy mode. */
const ADDRESS_KEYS = new Set(['server-ip', 'query.address', 'rcon.address']);

/** File keys stay hidden unless asked for; one choice for every settings tab, for the session. */
const [showKeys, setShowKeys] = createSignal(false, { name: 'server-properties:show-keys' });
export const showPropertyKeys = showKeys;

/** "Show property names", at the top of every settings tab with server.properties values. */
export function PropertyKeysSwitch() {
  return (
    <div data-vesta="server-settings-bar">
      <Switch size="sm" checked={showKeys()} onChange={setShowKeys} label={t('server-settings.show-keys')} />
    </div>
  );
}

interface PendingConfirmation {
  intentId: string;
  token: string;
  expiresAtMs: number;
  changes: Record<string, PropertyValue>;
  sha256: string;
  keys: string[];
}

export type PropertiesDraft = ReturnType<typeof usePropertiesDraft>;

/**
 * One section's edits to `server.properties`. Each section keeps its own draft, so a save only
 * sends the keys edited there. Saves are bound to the file's hash. Weakening changes show a
 * warning while edited; older servers also ask for their confirmation, shown by `Confirm`.
 */
export function usePropertiesDraft(snapshot: () => ServerSnapshot) {
  const id = stableConnectionId(snapshot);
  const now = useServersClock();
  const file = useServerResource(id, propertiesResource);
  const editRevision = useEditRevision(() => file.value()?.sha256);
  const [draft, setDraft] = createSignal<Record<string, PropertyValue>>({}, { name: 'server-properties:draft' });
  const [error, setError] = createSignal<ServerCommandError | null>(null, { name: 'server-properties:error' });
  const [stale, setStale] = createSignal(false, { name: 'server-properties:stale' });
  const [saving, setSaving] = createSignal(false, { name: 'server-properties:saving' });
  const [pending, setPending] = createSignal<PendingConfirmation | null>(null, { name: 'server-properties:pending' });
  const intents = new IntentMemo();
  const canEdit = () => gate(snapshot().capabilities, 'config.edit') === 'allowed';

  const base = createMemo(() => { const value = file.value(); return value ? parseProperties(value.values) : null; }, { name: 'server-properties:base' });
  const sha = () => file.value()?.sha256 ?? '';
  const typed = () => base()?.typed ?? {};
  const value = (def: PropertyDef): PropertyValue => (def.key in draft() ? draft()[def.key] : def.secret ? '' : effectiveValue(def, typed()));
  const set = (key: string, next: PropertyValue) => { editRevision.begin(); setDraft((current) => ({ ...current, [key]: next })); };
  const changes = createMemo(() => diffChanges(typed(), draft()), { name: 'server-properties:changes' });
  const changeCount = () => Object.keys(changes()).length;
  /** Edited keys that weaken the server's protection. Newer Hosts apply them on save with no
   *  second step, so the warning shows while editing. */
  const weakening = createMemo(() => (changeCount() ? weakeningKeys(typed(), changes()) : []), { name: 'server-properties:weakening' });
  const problems = createMemo(() => Object.fromEntries(Object.entries(draft()).flatMap(([key, next]) => {
    const def = propertyDef(key);
    const problem = def && !(def.secret && next === '') ? valueProblem(def, next) : null;
    return problem ? [[key, problem]] : [];
  })), { name: 'server-properties:problems' });
  const invalid = () => Object.keys(problems()).length > 0 || changeCount() > MAX_CHANGES;
  const remaining = () => Math.max(0, Math.ceil(((pending()?.expiresAtMs ?? 0) - now()) / 1000));
  const problemText = (def: PropertyDef) => {
    const problem = problems()[def.key] as MessageId | undefined;
    return problem ? t(problem, { min: (def as { min?: number }).min ?? 0, max: (def as { max?: number }).max ?? 0 }) : undefined;
  };

  /** Resolves true once the edits are saved; false when they need confirming, conflict or fail. */
  const submit = async (submitted: Record<string, PropertyValue>, expected: string, token: string | null, intentId: string): Promise<boolean> => {
    setSaving(true); setError(null);
    try {
      const result = await serverCommand((client) => client.propertiesUpdate(id(), submitted, expected, token, intentId));
      intents.settle();
      if (result.kind === 'awaitingConfirmation') {
        setPending({ intentId, token: result.confirmationToken, expiresAtMs: result.expiresAtMs, changes: submitted, sha256: expected, keys: weakeningKeys(typed(), submitted) });
        return false;
      }
      setPending(null);
      setStale(false); editRevision.reset();
      putSnapshot({ ...snapshot(), restartRequired: snapshot().restartRequired || result.restartNeeded });
      await file.refresh();
      setDraft({});
      return true;
    } catch (reason) {
      const failure = reason as ServerCommandError;
      intents.settle(failure);
      if (failure.code === 'stale_target' || failure.code === 'conflict') {
        setError(failure);
        // The file changed on the server: re-read it and keep this draft on top for review.
        setPending(null);
        setStale(true);
        await file.refresh();
      } else if (failure.code === 'confirmation_expired') {
        setPending(null);
        toast.show({ title: t('server-settings.confirmation-expired'), tone: 'warning' });
      } else setError(failure);
      return false;
    } finally { setSaving(false); }
  };
  const save = async (): Promise<boolean> => {
    if (editRevision.conflict() || !changeCount()) return false;
    const submitted = changes();
    return submit(submitted, sha(), null, intents.idFor({ changes: submitted, sha: sha() }));
  };
  const discard = () => { editRevision.reset(); setDraft({}); setStale(false); };
  const confirm = async () => {
    const current = pending();
    if (current && !editRevision.conflict() && await submit(current.changes, current.sha256, current.token, current.intentId)) {
      toast.show({ title: t('server-settings.saved'), tone: 'success' });
    }
  };

  /** View-only, stale, conflict and error notes for the top of the page. */
  const Notices = () => (
    <>
      <Show when={!canEdit()}><p data-vesta="server-callout" data-tone="neutral">{t('server-settings.view-only')}</p></Show>
      <Show when={stale()}><p data-vesta="server-callout" data-tone="warning" role="status">{t('server-settings.stale')}</p></Show>
      <Show when={weakening().length > 0 && !pending()}>
        <p data-vesta="server-callout" data-tone="warning" role="status">{t('server-settings.weakening')}</p>
      </Show>
      <EditConflictNotice id={id()} resource="properties" show={editRevision.conflict()} current={file.value()} onReview={() => { setPending(null); editRevision.review(); }} />
      <ServerErrorNote error={error() ?? file.error()} onRetry={() => void file.refresh()} />
    </>
  );

  /** The agent's confirmation for changes that weaken the server's protection. */
  const Confirm = () => (
    <Dialog open={!!pending()} onOpenChange={(isOpen) => { if (!isOpen) setPending(null); }} closeLabel={t('nav.close')} size="sm"
      title={t('server-settings.confirm-title')}
      description={t('server-settings.confirm-description')}
      footer={<>
        <Button variant="ghost" onClick={() => setPending(null)}>{t('common.cancel')}</Button>
        <Button tone="danger" disabled={saving() || remaining() === 0} onClick={() => void confirm()}>{t('server-settings.confirm', { count: remaining() })}</Button>
      </>}
    >
      <ul data-vesta="server-weakening-list">
        <For each={pending()?.keys.length ? pending()!.keys : Object.keys(pending()?.changes ?? {})}>
          {(key) => {
            const def = propertyDef(key);
            const next = pending()?.changes[key];
            return (
              <li>
                <Icon name="icons/controls/warning" size={14} />
                <span>{def ? t(def.label) : key}</span>
                <code>{typeof next === 'boolean' ? t(next ? 'server-settings.on' : 'server-settings.off') : String(next)}</code>
              </li>
            );
          }}
        </For>
      </ul>
      <Show when={error()}><p data-vesta="server-callout" data-tone="danger">{t(errorMessage(error()))}</p></Show>
    </Dialog>
  );

  return {
    id, file, base, typed, value, set, changes, changeCount, invalid, problemText, saving, canEdit, editRevision, save, discard, Notices, Confirm,
  };
}

/** The floating save bar for a section that only edits `server.properties`. */
export function PropertiesSaveBar(props: { draft: PropertiesDraft }) {
  const save = async () => { if (await props.draft.save()) toast.show({ title: t('server-settings.saved'), tone: 'success' }); };
  return (
    <SaveBar show={props.draft.changeCount() > 0} label={t('server-settings.unsaved', { count: props.draft.changeCount() })} busy={props.draft.saving()}
      disabled={props.draft.editRevision.conflict() || props.draft.invalid() || !props.draft.canEdit()}
      onDiscard={props.draft.discard} onSave={() => void save()} />
  );
}

/**
 * One section's share of `server.properties` as plain-language settings: Gameplay, World or
 * Advanced. The first group stays open; the rest wait folded until opened. Cross-section
 * search lives in the settings nav. `keys` shows the switch that reveals file keys.
 */
export function PropertyGroups(props: { draft: PropertiesDraft; scope: PropertyScope; keys?: boolean; children?: JSX.Element }) {
  const draft = props.draft;
  const [open, setOpen] = createSignal<ReadonlySet<string>>(new Set(), { name: 'server-properties:open-groups' });
  const [flash, setFlash] = createSignal<string | null>(null, { name: 'server-properties:flash' });
  const groups = () => propertyGroups.filter((group) => propertyScopes[props.scope].includes(group.id));
  const rows = (group: PropertyGroup) => {
    const parsed = draft.base();
    return parsed ? groupRows(group, parsed) : [];
  };
  const rawRows = () => (scopeShowsRaw(props.scope) ? draft.base()?.raw ?? [] : []);
  const isOpen = (group: string) => {
    if (open().has(group)) return true;
    const key = flash();
    if (!key || group === 'other') return false;
    return rows(group as PropertyGroup).some((def) => def.key === key);
  };
  const toggle = (group: string) => setOpen((current) => { const next = new Set(current); if (!next.delete(group)) next.add(group); return next; });
  const unreported = () => (draft.base() ? unreportedKeys(draft.base()!, props.scope) : []);

  // Nav search jumps here: open the group, scroll the row into view and flash it briefly.
  createEffect(
    () => ({ key: focusedSettingKey(), ready: !!draft.base() }),
    ({ key, ready }) => {
      if (!key || !ready) return;
      const def = propertyDef(key);
      if (!def || !propertyScopes[props.scope].includes(def.group)) return;
      setOpen((current) => new Set(current).add(def.group));
      setFlash(key);
      clearSettingFocus();
      queueMicrotask(() => {
        const row = document.querySelector<HTMLElement>(`[data-server-property="${CSS.escape(key)}"]`);
        row?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      });
      const timer = setTimeout(() => setFlash((current) => (current === key ? null : current)), 1600);
      onCleanup(() => clearTimeout(timer));
    },
    { name: 'server-properties:focus' },
  );

  const control = (def: PropertyDef) => {
    const disabled = () => !draft.canEdit();
    const label = () => t(def.label);
    if (def.readOnly) return <span data-vesta="server-setting-value">{optionLabel(String(draft.value(def)))}</span>;
    switch (def.type) {
      case 'boolean':
        return <Switch size="sm" aria-label={label()} checked={draft.value(def) as boolean} disabled={disabled()} onChange={(checked: boolean) => draft.set(def.key, checked)} />;
      case 'integer':
        return <NumberField size="sm" aria-label={label()} value={draft.value(def) as number} min={def.min} max={def.max} disabled={disabled()} error={draft.problemText(def)} onChange={(next: number) => draft.set(def.key, next)} />;
      case 'enum':
        return <Select size="sm" aria-label={label()} value={draft.value(def) as string} disabled={disabled()} onChange={(next: string) => draft.set(def.key, next)}
          options={def.options.map((option) => ({ value: option, label: optionLabel(option) }))} />;
      case 'string':
        return <TextField size="sm" aria-label={label()} value={draft.value(def) as string} disabled={disabled()} error={draft.problemText(def)}
          type={def.secret ? 'password' : 'text'} placeholder={def.secret ? t('server-settings.secret-unchanged') : undefined}
          autocomplete="off" spellcheck="false" onChange={(next: string) => draft.set(def.key, next)} />;
    }
  };
  const description = (def: PropertyDef) => {
    if (draft.base()?.malformed.includes(def.key)) return t('server-settings.malformed-short');
    return t(def.help);
  };
  const Row = (row: { def: PropertyDef }) => (
    <div data-vesta="setting-row" data-edited={row.def.key in draft.changes() ? '' : undefined} data-flash={flash() === row.def.key ? '' : undefined} data-server-property={row.def.key}>
      <div data-vesta="setting-row-copy">
        <span data-vesta="setting-row-label" data-tip={row.def.key}>{t(row.def.label)}</span>
        <span data-vesta="setting-row-description">{description(row.def)}</span>
        <Show when={showKeys()}>
          <code data-vesta="server-setting-key">{row.def.key}</code>
        </Show>
      </div>
      <div data-vesta="setting-row-control">{control(row.def)}</div>
    </div>
  );
  /** Rows of a group; a child shows inset under its switch while that switch is on. */
  const GroupRows = (group: { id: PropertyGroup }) => (
    <For each={rows(group.id).filter((def) => !def.parent)}>
      {(def) => {
        const children = () => rows(group.id).filter((child) => child.parent === def.key);
        return (
          <>
            <Row def={def} />
            <Show when={children().length > 0 && draft.value(def) === true}>
              <div data-vesta="settings-reveal"><For each={children()}>{(child) => <Row def={child} />}</For></div>
            </Show>
          </>
        );
      }}
    </For>
  );
  const Summary = (group: { id: PropertyGroup }) => {
    const summary = () => groupSummary(rows(group.id), draft.typed(), draft.changes());
    return (
      <>
        <Show when={summary().edited > 0}><Badge size="sm" variant="soft" tone="warning">{t('server-settings.summary-edited', { count: summary().edited })}</Badge></Show>
        <span>{t('server-settings.summary-count', { count: summary().count })}</span>
      </>
    );
  };

  return (
    <>
      <Show when={props.keys}><PropertyKeysSwitch /></Show>
      <draft.Notices />
      {props.children}
      <Show when={draft.base()} fallback={<Show when={!draft.file.error()}><Skeleton height={148} radius={10} /></Show>}>
        <For each={groups()}>
          {(group, index) => (
            <Show when={rows(group.id).length > 0}>
              <Show
                when={index() > 0}
                fallback={
                  <SettingsPanel title={t(group.label)} name={`properties-${group.id}`}>
                    <div data-vesta="settings-panel-body"><GroupRows id={group.id} /></div>
                  </SettingsPanel>
                }
              >
                <SettingsGroup title={t(group.label)} open={isOpen(group.id)} onToggle={() => toggle(group.id)} summary={<Summary id={group.id} />}>
                  <GroupRows id={group.id} />
                </SettingsGroup>
              </Show>
            </Show>
          )}
        </For>

        <Show when={rawRows().length > 0}>
          <SettingsGroup title={t('server-settings.group.other')} open={isOpen('other')} onToggle={() => toggle('other')}
            summary={<span>{t('server-settings.summary-count', { count: rawRows().length })}</span>}>
            <p data-vesta="settings-feedback">{t('server-settings.other-description')}</p>
            <For each={rawRows()}>
              {(entry) => (
                <div data-vesta="setting-row">
                  <div data-vesta="setting-row-copy"><code data-vesta="setting-row-label">{entry.key}</code></div>
                  <div data-vesta="setting-row-control">
                    <span data-vesta="server-setting-value">
                      <Show when={ADDRESS_KEYS.has(entry.key)} fallback={entry.value || t('servers.unknown')}><Sensitive>{entry.value}</Sensitive></Show>
                    </span>
                  </div>
                </div>
              )}
            </For>
          </SettingsGroup>
        </Show>

        <Show when={unreported().length > 0}>
          <p data-vesta="server-settings-footnote">
            {t('server-settings.unreported', { name: unreported().map((key) => t(propertyDef(key)!.label)).join(', ') })}
          </p>
        </Show>
      </Show>
      <draft.Confirm />
    </>
  );
}

/** Settings, Gameplay: difficulty, game mode, who may join and the network rules. */
export function GameplaySection(props: { snapshot: ServerSnapshot }) {
  const draft = usePropertiesDraft(() => props.snapshot);
  return (
    <SettingsPage saveBar={<PropertiesSaveBar draft={draft} />}>
      <PropertyGroups draft={draft} scope="gameplay" keys />
    </SettingsPage>
  );
}

/** Settings, Advanced: commands, remote control, and the file's entries Vesta doesn't describe. */
export function AdvancedSection(props: { snapshot: ServerSnapshot }) {
  const draft = usePropertiesDraft(() => props.snapshot);
  return (
    <SettingsPage saveBar={<PropertiesSaveBar draft={draft} />}>
      <PropertyGroups draft={draft} scope="advanced" keys />
    </SettingsPage>
  );
}
