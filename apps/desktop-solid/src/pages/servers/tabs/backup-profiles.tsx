import { refreshUnedited } from '../../../features/servers/edit-revision';
import { EditConflictNotice, useEditRevision } from '../edit-conflict';
import { Badge, Button, NumberField, SegmentedControl, Select, Skeleton, Switch, TextArea, TextField, toast } from '@vesta/ui';
import { For, Show, createEffect, createMemo, createSignal, untrack } from 'solid-js';
import type { JSX } from '@solidjs/web';
import { Icon } from '../../../components/icon';
import { transitionTo } from '../../../app/transition';
import { formatList, t } from '../../../localization';
import type { MessageId } from '../../../localization/messages';
import {
  fromEditorDraft, localOffsetMinutes, nextCronOccurrence, templateDraft,
} from '../../../features/servers/automation-model';
import {
  MAX_KEEP, MAX_PROFILES, diffCount, draftDiff, editDraft, keepsEverything, nextProfileName, parseList, profileProblems, retentionAdvanced,
  retentionForm, setupDraft, sizeBytes, sizeParts, SIZE_UNITS, suggestedProfile, usageShare, withRetention,
  type ProfileProblem, type Retention, type RetentionForm, type SizeUnit,
} from '../../../features/servers/backup-setup-model';
import { formatBytes } from '../../../features/servers/files-model';
import type { BackupProfileStorage } from '../../../features/servers/native-manage';
import { gate } from '../../../features/servers/capabilities';
import { stableConnectionId } from '../../../features/servers/connection-id';
import { errorMessage } from '../../../features/servers/errors';
import { IntentMemo, newIntentId } from '../../../features/servers/model';
import { invalidateServerResources, peekServerResource, readServerResource, seedServerResource, useServerResource } from '../../../features/servers/resources';
import { backupConfigResource, backupStorageResource } from '../../../features/servers/server-resources';
import { serverCommand } from '../../../features/servers/store';
import type { ServerCommandError, ServerSnapshot } from '../../../features/servers/native';
import type { BackupConfigDraft, BackupConfiguration, BackupProfileConfig } from '../../../features/servers/native-backups-config';
import type { WorkflowTrigger } from '../../../features/servers/native-automation';
import { ServerErrorNote } from '../parts';
import { SaveBar } from '../settings-parts';
import { automationSelfResource, invalidateAutomation, workflowResource } from '../automation/resources';
import { encodeItem, formatDateTime, handOffDraft, triggerText, warmTemplateDefaults } from './automation-shared';
import { templateLabels } from '../automation/templates';
import './backups-tab.css';
import { BackupFileSelection } from '../backup-file-selection';

/** What Turn on backups created besides the profile, when a schedule was started. */
export interface BackupScheduleInfo {
  workflowId: string;
  trigger: WorkflowTrigger;
  nextRunMs: number | null;
}

/** One profile while it is edited: list fields stay as typed text until saved. */
interface Row { key: number; profile: BackupProfileConfig; scope: 'all' | 'some'; includeText: string; excludeText: string }

let nextKey = 0;
const toRow = (profile: BackupProfileConfig): Row => ({
  key: nextKey++, profile, scope: profile.include.length ? 'some' : 'all', includeText: profile.include.join('\n'), excludeText: profile.exclude.join('\n'),
});
const fromRow = (row: Row): BackupProfileConfig => ({
  ...row.profile, include: row.scope === 'all' ? [] : parseList(row.includeText), exclude: parseList(row.excludeText),
});

const problemText: Record<ProfileProblem, MessageId> = {
  name: 'servers.backup-setup.name-problem',
  'name-taken': 'servers.backup-setup.name-taken',
  'keep-range': 'servers.backup-setup.keep-range',
  include: 'servers.backup-setup.include-problem',
  exclude: 'servers.backup-setup.exclude-problem',
  'size-limit': 'servers.backup-setup.size-problem',
};

/** One "keep" rule: the words before the count, the field it writes and the unit after it. */
interface KeepRule { field: 'keepLast' | 'keepDaily' | 'keepWeekly' | 'keepMonthly' | 'keepHourly'; lead: MessageId; unit: MessageId }

const NEWEST: KeepRule = { field: 'keepLast', lead: 'servers.backup-setup.keep-newest', unit: 'servers.backup-setup.keep-backups' };
const ADVANCED: readonly KeepRule[] = [
  { field: 'keepDaily', lead: 'servers.backup-setup.keep-daily', unit: 'servers.backup-setup.unit-days' },
  { field: 'keepWeekly', lead: 'servers.backup-setup.keep-weekly', unit: 'servers.backup-setup.unit-weeks' },
];
/** Tiers older launchers or other tools may have set; listed only while they are. */
const LEGACY: readonly KeepRule[] = [
  { field: 'keepMonthly', lead: 'servers.backup-setup.keep-monthly', unit: 'servers.backup-setup.unit-months' },
  { field: 'keepHourly', lead: 'servers.backup-setup.keep-hourly', unit: 'servers.backup-setup.unit-hours' },
];

/** Name, mode, retention and scope of one profile, grouped by what gets copied and kept. */
/**
 * One optional size limit: off means unlimited. Turning it on starts from `fallback`; the
 * number and unit stay as typed until they make a usable size.
 */
function SizeLimitField(props: { label: string; value: number | null; fallback: number; disabled?: boolean; onChange: (bytes: number | null) => void }) {
  const parts = () => sizeParts(props.value);
  const [unit, setUnit] = createSignal<SizeUnit>(untrack(() => parts()?.unit ?? 'GB'), { name: 'server-backup-size:unit' });
  const shownUnit = () => parts()?.unit ?? unit();
  return (
    <div data-vesta="backup-size-limit">
      <Switch size="sm" label={props.label} checked={props.value !== null} disabled={props.disabled}
        onChange={(on: boolean) => props.onChange(on ? props.fallback : null)} />
      <Show when={parts()}>
        {(current) => (
          <span data-vesta="backup-size-input">
            <NumberField size="sm" aria-label={props.label} value={current().value} min={1} step={current().unit === 'GB' ? 0.5 : 50} disabled={props.disabled}
              onChange={(next: number) => { const bytes = sizeBytes(next, shownUnit()); if (bytes) props.onChange(bytes); }} />
            <Select size="sm" aria-label={t('servers.backup-setup.size-unit')} value={shownUnit()} disabled={props.disabled}
              options={SIZE_UNITS.map((entry) => ({ value: entry, label: entry }))}
              onChange={(next) => { setUnit(next as SizeUnit); const bytes = sizeBytes(current().value, next as SizeUnit); if (bytes) props.onChange(bytes); }} />
          </span>
        )}
      </Show>
    </div>
  );
}

/** A profile's stored size against its limit, styled like the Storage panel's meter. */
export function ProfileUsage(props: { used: number; limit: number | null }) {
  return (
    <Show when={usageShare(props.used, props.limit) !== null} fallback={<span data-vesta="backup-form-help">{t('servers.backup-setup.usage', { value: formatBytes(props.used) })}</span>}>
      <div data-vesta="server-backup-meter" role="meter" aria-valuenow={props.used} aria-valuemin={0} aria-valuemax={props.limit ?? 0} aria-label={t('servers.backup-setup.max-collection')}>
        <span data-vesta="server-backup-meter-track" data-full={usageShare(props.used, props.limit)! >= 0.9 ? '' : undefined}>
          <span style={{ 'inline-size': `${usageShare(props.used, props.limit)! * 100}%` }} />
        </span>
        <small>{t('servers.backup-setup.usage-of', { value: formatBytes(props.used), limit: formatBytes(props.limit ?? 0) })}</small>
      </div>
    </Show>
  );
}

function ProfileFields(props: { connectionId: string; row: Row; others: readonly BackupProfileConfig[]; readOnly?: boolean; usage?: BackupProfileStorage; onChange: (patch: Partial<Row>) => void }) {
  const profile = () => fromRow(props.row);
  const problems = () => profileProblems(profile(), props.others);
  const has = (problem: ProfileProblem) => problems().includes(problem);
  const patch = (next: Partial<BackupProfileConfig>) => props.onChange({ profile: { ...props.row.profile, ...next } });
  // Advanced starts open when the profile already keeps daily or weekly backups.
  const [showSkip, setShowSkip] = createSignal(untrack(() => !!props.row.excludeText.trim()), { name: 'server-backup-fields:skip' });
  const [advanced, setAdvanced] = createSignal(untrack(() => retentionAdvanced(props.row.profile)), { name: 'server-backup-fields:advanced' });
  // Legacy tiers stay listed for the whole edit once shown, so clearing one doesn't move the rows.
  const legacy = LEGACY.filter((rule) => (untrack(() => props.row.profile[rule.field]) ?? 0) > 0);
  const setKeep = (field: KeepRule['field'], count: number) => {
    const form: RetentionForm = { ...retentionForm(props.row.profile) };
    if (field === 'keepLast') form.newest = count;
    else if (field === 'keepDaily') form.daily = count;
    else if (field === 'keepWeekly') form.weekly = count;
    patch({ ...withRetention(props.row.profile, form), ...(field === 'keepMonthly' || field === 'keepHourly' ? { [field]: count } : {}) });
  };
  // The first row's lead also holds every other lead, hidden, so the column is as wide as the
  // longest one before Advanced opens and nothing moves when it does.
  const keepRow = (rule: KeepRule, sizes: readonly KeepRule[] = []) => (
    <div data-vesta="backup-keep-row">
      <span data-vesta="backup-keep-lead">
        <span>{t(rule.lead)}</span>
        <For each={sizes}>{(other) => <span data-vesta="backup-keep-sizer" aria-hidden="true">{t(other.lead)}</span>}</For>
      </span>
      <NumberField size="sm" aria-label={t(rule.lead)} value={props.row.profile[rule.field] ?? 0} min={0} max={MAX_KEEP} disabled={props.readOnly}
        onChange={(next: number) => setKeep(rule.field, next)} />
      <span>{t(rule.unit, { count: props.row.profile[rule.field] ?? 0 })}</span>
    </div>
  );
  return (
    <div data-vesta="backup-form">
      {/* One row per question: its label on the left, its controls on the right, all aligned. */}
      <FormRow label={t('servers.backup-setup.name')}>
        <div data-vesta="backup-form-name">
          <TextField size="sm" aria-label={t('servers.backup-setup.name')} value={props.row.profile.name}
            disabled={props.readOnly} autocomplete="off" spellcheck="false"
            error={has('name') ? t(problemText.name) : has('name-taken') ? t(problemText['name-taken']) : undefined}
            onChange={(next: string) => patch({ name: next.toLowerCase().replace(/\s+/g, '-') })} />
        </div>
      </FormRow>

      <FormRow label={t('servers.backup-setup.scope')}>
        <SegmentedControl size="sm" aria-label={t('servers.backup-setup.scope')} value={props.row.scope} disabled={props.readOnly}
          onChange={(value) => props.onChange({ scope: value as Row['scope'] })}
          options={[{ value: 'all', label: t('servers.backup-setup.scope-all') }, { value: 'some', label: t('servers.backup-setup.scope-some') }]} />
        <Show when={props.row.scope === 'some'}>
          <BackupFileSelection connectionId={props.connectionId} value={props.row.includeText} disabled={props.readOnly} onChange={next => props.onChange({ includeText: next })} />
          <span data-vesta="backup-form-help">{props.row.includeText.split('\n').filter(Boolean).join(', ')}</span>
          <Show when={has('include')}><span role="alert">{t(problemText.include)}</span></Show>
        </Show>
        <button type="button" data-vesta="backup-advanced" aria-expanded={showSkip() || has('exclude') ? 'true' : 'false'}
          disabled={has('exclude')} onClick={() => setShowSkip(!showSkip())}>
          <Icon name="icons/controls/chevron-right" size={12} />
          {t('servers.backup-setup.exclude')}
        </button>
        <Show when={showSkip() || has('exclude')}>
          <div data-vesta="backup-form-wide">
            <TextArea size="sm" rows={2} aria-label={t('servers.backup-setup.exclude')}
              description={t('servers.backup-setup.exclude-help')} placeholder={'logs/\n*.tmp'} value={props.row.excludeText} disabled={props.readOnly}
              error={has('exclude') ? t(problemText.exclude) : undefined} onChange={(next: string) => props.onChange({ excludeText: next })} />
          </div>
        </Show>
      </FormRow>

      <FormRow label={t('servers.backup-setup.mode')}>
        <SegmentedControl size="sm" aria-label={t('servers.backup-setup.mode')} value={props.row.profile.mode} disabled={props.readOnly}
          onChange={(value) => patch({ mode: value as BackupProfileConfig['mode'] })}
          options={[{ value: 'online', label: t('servers.backups.mode-online') }, { value: 'stopped', label: t('servers.backups.mode-stopped') }]} />
        <span data-vesta="backup-form-help">
          {t(props.row.profile.mode === 'online' ? 'servers.backup-setup.mode-online-help' : 'servers.backup-setup.mode-stopped-help')}
        </span>
      </FormRow>

      <FormRow label={t('servers.backup-setup.retention')}>
        {/* One grid, so every count lines up; opening Advanced only adds rows under the toggle. */}
        <div data-vesta="backup-keep">
          {keepRow(NEWEST, [...ADVANCED, ...legacy])}
          <button type="button" data-vesta="backup-advanced" aria-expanded={advanced() ? 'true' : 'false'} onClick={() => setAdvanced(!advanced())}>
            <Icon name="icons/controls/chevron-right" size={12} />
            {t('servers.backup-setup.advanced')}
          </button>
          <Show when={advanced()}>
            <For each={[...ADVANCED, ...legacy]}>{(rule) => keepRow(rule)}</For>
          </Show>
        </div>
        <Show when={has('keep-range')}><p data-vesta="server-callout" data-tone="danger">{t(problemText['keep-range'])}</p></Show>
        <Show when={!has('keep-range') && keepsEverything(props.row.profile)}>
          <p data-vesta="server-callout" data-tone="warning">{t('servers.backup-setup.keeps-everything')}</p>
        </Show>
      </FormRow>

      <FormRow label={t('servers.backup-setup.size-limits')}>
        {/* Same columns as the counts above: switch and name, size, unit. */}
        <div data-vesta="backup-size-limits">
          <SizeLimitField label={t('servers.backup-setup.max-snapshot')} value={props.row.profile.maxSnapshotBytes ?? null} fallback={5 * 1024 ** 3}
            disabled={props.readOnly} onChange={(maxSnapshotBytes) => patch({ maxSnapshotBytes })} />
          <SizeLimitField label={t('servers.backup-setup.max-collection')} value={props.row.profile.maxCollectionBytes ?? null} fallback={20 * 1024 ** 3}
            disabled={props.readOnly} onChange={(maxCollectionBytes) => patch({ maxCollectionBytes })} />
        </div>
        <Show when={props.usage}>
          {(usage) => <ProfileUsage used={usage().collectionBytes} limit={props.row.profile.maxCollectionBytes ?? null} />}
        </Show>
        <span data-vesta="backup-form-help">{t('servers.backup-setup.size-help')}</span>
        <Show when={has('size-limit')}><span role="alert">{t('servers.backup-setup.size-problem')}</span></Show>
      </FormRow>
    </div>
  );
}

/** One question of the backup form: the label column, then its controls stacked on the right. */
function FormRow(props: { label: string; children: JSX.Element }) {
  return (
    <div data-vesta="backup-form-row" role="group" aria-label={props.label}>
      <span data-vesta="backup-form-label">{props.label}</span>
      <div data-vesta="backup-form-body">{props.children}</div>
    </div>
  );
}

/** Where backups live, as one muted line. The location is fixed by the server's host. */
function StorageNote(props: { configuration: BackupConfiguration }) {
  return (
    <p data-vesta="backup-location">
      <Icon name="icons/content/storage" size={12} />
      <span>{t(props.configuration.repository.initialized ? 'servers.backup-setup.storage' : 'servers.backup-setup.storage-new')}</span>
      <Show when={props.configuration.repository.location} fallback={<span>{t('servers.backup-setup.storage-unknown')}</span>}>
        {(location) => <code data-tip-overflow>{location()}</code>}
      </Show>
    </p>
  );
}

/** Saves the complete profile set against a revision; the same retry reuses its intent id. */
function useConfigSave(snapshot: () => ServerSnapshot, configuration: () => BackupConfiguration | undefined, reload: () => Promise<void>) {
  const intents = new IntentMemo();
  const [saving, setSaving] = createSignal(false, { name: 'server-backup-config:saving' });
  const [error, setError] = createSignal<ServerCommandError | null>(null, { name: 'server-backup-config:error' });
  const [stale, setStale] = createSignal(false, { name: 'server-backup-config:stale' });
  const [uncertain, setUncertain] = createSignal(false, { name: 'server-backup-config:uncertain' });
  const save = async (draft: BackupConfigDraft): Promise<boolean> => {
    const id = snapshot().connection.id;
    const revision = configuration()?.revision ?? null;
    const intentId = intents.idFor({ draft, revision });
    setSaving(true); setError(null);
    try {
      await serverCommand((client) => client.backupConfigure(id, draft, revision, intentId));
      intents.settle();
      setStale(false); setUncertain(false);
      invalidateServerResources(id, ['backup-config', 'backups', 'backup-storage']);
      return true;
    } catch (reason) {
      const failure = reason as ServerCommandError;
      intents.settle(failure);
      setUncertain(intents.uncertain);
      if (failure.code === 'stale_target' || failure.code === 'conflict') {
        // Someone else saved first: load theirs and keep this draft on top for review.
        setStale(true);
        await reload();
      } else setError(failure);
      return false;
    } finally { setSaving(false); }
  };
  return { save, saving, error, stale, uncertain };
}

/** Creates the nightly Automation workflow for a just-enabled profile, or null when it can't. */
async function createNightlySchedule(id: string, profile: string): Promise<BackupScheduleInfo | null> {
  const self = peekServerResource(id, automationSelfResource) ?? await readServerResource(id, automationSelfResource);
  const draft = templateDraft('nightly-backup', {
    name: t(templateLabels['nightly-backup'].name),
    principalId: self.principalId,
    offsetMinutes: localOffsetMinutes(),
    profile,
  });
  const wire = fromEditorDraft(draft);
  const result = await serverCommand((client) => client.automationWorkflowCreate(id, wire, true, newIntentId()));
  const now = Date.now();
  seedServerResource(id, workflowResource, {
    id: result.workflowId,
    name: wire.name,
    enabled: true,
    executionPrincipalId: wire.executionPrincipalId,
    createdAtMs: now,
    updatedAtMs: now,
    revision: result.revision,
    definition: wire.definition,
    trigger: wire.definition.trigger,
  }, result.workflowId);
  invalidateAutomation(id);
  const trigger = wire.definition.trigger;
  return {
    workflowId: result.workflowId,
    trigger,
    nextRunMs: trigger.kind === 'cron' ? nextCronOccurrence(trigger, now) : null,
  };
}

/** First-time setup starts with one suggested profile and a nightly Automation schedule. */
export function BackupSetup(props: {
  snapshot: ServerSnapshot;
  onEnabled: (profile: string, schedule: BackupScheduleInfo | null) => void;
}) {
  const connection = stableConnectionId(() => props.snapshot);
  const config = useServerResource(connection, backupConfigResource);
  const [row, setRow] = createSignal<Row>(toRow(suggestedProfile()), { name: 'server-backup-setup:row' });
  const [scheduling, setScheduling] = createSignal(false, { name: 'server-backup-setup:scheduling' });
  const saver = useConfigSave(() => props.snapshot, () => config.value(), () => config.refresh());
  const profile = () => fromRow(row());
  const valid = () => profileProblems(profile(), []).length === 0;
  const canSchedule = () => gate(props.snapshot.capabilities, 'automation.manage') === 'allowed';
  createEffect(() => canSchedule(), (allowed) => { if (allowed) warmTemplateDefaults(connection()); }, { name: 'server-backup-setup:warm' });
  const turnOn = async () => {
    const current = config.value();
    if (!current || !valid() || saver.saving() || scheduling()) return;
    const draft = { ...setupDraft(current), profiles: [profile()] };
    if (!(await saver.save(draft))) return;
    const name = draft.profiles[0]!.name;
    let schedule: BackupScheduleInfo | null = null;
    if (canSchedule()) {
      setScheduling(true);
      try { schedule = await createNightlySchedule(props.snapshot.connection.id, name); }
      catch (reason) { toast.show({ title: t(errorMessage(reason)), tone: 'warning' }); }
      finally { setScheduling(false); }
    }
    toast.show({ title: t('servers.backup-setup.enabled-title'), tone: 'success' });
    props.onEnabled(name, schedule);
  };
  return (
    <section data-vesta="settings-panel" data-server-panel="backup-setup">
      <header data-vesta="server-panel-head">
        <div><h3>{t('servers.backup-setup.title')}</h3></div>
      </header>
      <div data-vesta="settings-panel-body">
        <ServerErrorNote error={saver.error() ?? config.error()} onRetry={() => void config.refresh()} />
        <Show when={config.value()} fallback={<Show when={!config.error()}><Skeleton height={220} radius={10} /></Show>}>
          {(current) => (
            <>
              <ProfileFields connectionId={props.snapshot.connection.id} row={row()} others={[]} onChange={(patch) => setRow((value) => ({ ...value, ...patch }))} />
              <Show when={canSchedule()}>
                <p data-vesta="server-muted">{t('servers.backup-setup.will-schedule')}</p>
              </Show>
              <Show when={saver.stale()}><p data-vesta="server-callout" data-tone="warning" role="status">{t('servers.backup-setup.stale')}</p></Show>
              <Show when={saver.uncertain()}><p data-vesta="server-callout" data-tone="warning" role="status">{t('servers.backup-setup.uncertain')}</p></Show>
              <footer data-vesta="backup-form-actions">
                <StorageNote configuration={current()} />
                <Button tone="accent" icon={<Icon name="icons/content/storage" />} disabled={saver.saving() || scheduling() || !valid()} onClick={() => void turnOn()}>
                  {t(saver.saving() || scheduling() ? 'servers.backup-setup.turning-on' : saver.uncertain() ? 'servers.backup-setup.retry' : 'servers.backup-setup.turn-on')}
                </Button>
              </footer>
            </>
          )}
        </Show>
      </div>
    </section>
  );
}

/** After setup: show the schedule that was created, or offer to create one when that failed. */
export function BackupsEnabled(props: {
  snapshot: ServerSnapshot;
  profile: string;
  schedule: BackupScheduleInfo | null;
  onDismiss: () => void;
  onRun: () => void;
}) {
  const canSchedule = () => gate(props.snapshot.capabilities, 'automation.manage') === 'allowed';
  const id = () => props.snapshot.connection.id;
  const editSchedule = () => {
    const schedule = props.schedule;
    if (schedule) transitionTo(`/servers/${id()}/automation/${encodeItem(schedule.workflowId)}`);
  };
  const body = () => {
    const schedule = props.schedule;
    if (schedule?.trigger.kind === 'cron') {
      return t('servers.backup-setup.enabled-scheduled', {
        name: props.profile,
        schedule: triggerText(schedule.trigger),
        time: schedule.nextRunMs ? formatDateTime(schedule.nextRunMs) : t('servers.backup-setup.next-run-unknown'),
      });
    }
    return t('servers.backup-setup.enabled-body', { name: props.profile });
  };
  return (
    <div data-vesta="server-callout" data-tone="success" role="status" data-server-backups-enabled>
      <p><strong>{t('servers.backup-setup.enabled-title')}</strong> {body()}</p>
      <div data-vesta="server-backup-actions">
        <Button size="sm" variant="ghost" onClick={props.onDismiss}>{t('servers.backup-setup.dismiss')}</Button>
        <Show when={gate(props.snapshot.capabilities, 'backups.create') === 'allowed'}>
          <Button size="sm" variant="outline" onClick={props.onRun}>{t('servers.backups.run')}</Button>
        </Show>
        <Show when={props.schedule}>
          <Button size="sm" tone="accent" icon={<Icon name="icons/content/timer" />} onClick={editSchedule}>{t('servers.backup-setup.edit-schedule')}</Button>
        </Show>
        <Show when={!props.schedule && canSchedule()}>
          <Button size="sm" tone="accent" icon={<Icon name="icons/content/timer" />} onClick={() => {
            const draft = templateDraft('nightly-backup', {
              name: t(templateLabels['nightly-backup'].name),
              principalId: peekServerResource(id(), automationSelfResource)?.principalId ?? '',
              offsetMinutes: localOffsetMinutes(),
              profile: props.profile,
            });
            handOffDraft(draft);
            transitionTo(`/servers/${id()}/automation/new`);
          }}>{t('servers.backup-setup.schedule')}</Button>
        </Show>
      </div>
    </div>
  );
}

/**
 * The "Backup profiles" panel for owners and administrators: each profile expands into its
 * settings, and the whole set saves together. `actions` renders a saved profile's run and
 * backup-list controls.
 */
export function BackupProfilesEditor(props: { snapshot: ServerSnapshot; actions: (name: string) => JSX.Element; details?: (name: string) => JSX.Element }) {
  const connection = stableConnectionId(() => props.snapshot);
  const config = useServerResource(connection, backupConfigResource);
  const storage = useServerResource(connection, backupStorageResource);
  const usageOf = (name: string) => storage.value()?.profiles?.find((entry) => entry.name === name);
  const base = createMemo(() => { const value = config.value(); return value ? editDraft(value) : null; }, { name: 'server-backup-config:base' });
  const [rows, rawSetRows] = createSignal<Row[] | null>(null, { name: 'server-backup-config:rows' });
  const editRevision = useEditRevision(() => config.value()?.revision);
  let originalRows: Row[] | null = null;
  const setRows = (next: Row[] | null) => {
    if (next) {
      if (!originalRows) originalRows = [...untrack(baseRows)];
      const shown = untrack(current), stored = untrack(rows);
      next = next.map(row => {
        const visible = shown.find(entry => entry.key === row.key);
        const raw = stored?.find(entry => entry.key === row.key);
        const saved = untrack(baseRows).find(entry => entry.key === row.key);
        if (visible && saved && !originalRows!.some(entry => entry.key === row.key)) originalRows!.push(saved);
        return visible && raw ? refreshUnedited(visible, row, raw) : row;
      });
      editRevision.begin();
    }
    else { originalRows = null; editRevision.reset(); }
    rawSetRows(next);
  };
  const [open, setOpen] = createSignal<number | null>(null, { name: 'server-backup-config:open' });
  const saver = useConfigSave(() => props.snapshot, () => config.value(), () => config.refresh());
  const baseRows = createMemo(() => base()?.profiles.map(toRow) ?? [], { name: 'server-backup-config:base-rows' });
  const current = () => {
    const draft = rows();
    if (!draft || !originalRows) return baseRows();
    const latest = baseRows();
    const merged = draft.flatMap(row => {
      const original = originalRows!.find(entry => entry.key === row.key);
      if (!original) return [row];
      const saved = latest.find(entry => entry.profile.name === original.profile.name);
      if (!saved) return JSON.stringify(row) === JSON.stringify(original) ? [] : [row];
      return [{ ...refreshUnedited(original, row, saved), key: row.key }];
    });
    return [...merged, ...latest.filter(row => !originalRows!.some(entry => entry.profile.name === row.profile.name) && !merged.some(entry => entry.profile.name === row.profile.name))];
  };
  const profiles = () => current().map(fromRow);
  const savedNames = () => new Set(base()?.profiles.map((profile) => profile.name) ?? []);
  const diff = createMemo(() => draftDiff(base()?.profiles ?? [], profiles()), { name: 'server-backup-config:diff' });
  const count = () => (rows() ? diffCount(diff()) : 0);
  const others = (key: number) => current().filter((row) => row.key !== key).map(fromRow);
  const valid = () => current().every((row) => profileProblems(fromRow(row), others(row.key)).length === 0);
  const edit = (key: number, patch: Partial<Row>) => setRows(current().map((row) => (row.key === key ? { ...row, ...patch } : row)));
  const add = () => {
    const row = toRow(withRetention({ ...suggestedProfile(), name: nextProfileName(profiles().map((profile) => profile.name)) }, { newest: 10, daily: 0, weekly: 0 }));
    setRows([...current(), row]);
    setOpen(row.key);
  };
  const remove = (key: number) => { setRows(current().filter((row) => row.key !== key)); setOpen(null); };
  const discard = () => { setRows(null); setOpen(null); };
  const save = async () => {
    const value = base();
    if (!value || !valid() || editRevision.conflict()) return;
    if (await saver.save({ ...value, profiles: profiles() })) {
      toast.show({ title: t('servers.backup-setup.saved'), tone: 'success' });
      setRows(null); setOpen(null);
    }
  };
  const state = (row: Row): 'new' | 'edited' | null => {
    const name = fromRow(row).name;
    if (!savedNames().has(name)) return 'new';
    return diff().changed.includes(name) ? 'edited' : null;
  };
  const renamed = (row: Row) => {
    const original = baseRows().find((entry) => entry.key === row.key)?.profile.name;
    return original && original !== row.profile.name ? original : null;
  };
  // Rows keep their key across a reload so an open editor stays open; a fresh base re-keys them.
  return (
    <section data-vesta="settings-panel" data-server-panel="backup-profiles">
      <header data-vesta="server-panel-head">
        <div><h3>{t('servers.backups.profiles')}</h3></div>
        <div data-vesta="server-panel-head-action">
          <Button size="sm" variant="ghost" icon={<Icon name="icons/actions/add" />} disabled={current().length >= MAX_PROFILES || !base()} onClick={add}>
            {t('servers.backup-setup.add-profile')}
          </Button>
        </div>
      </header>
      <div data-vesta="settings-panel-body">
        <ServerErrorNote error={saver.error() ?? config.error()} onRetry={() => void config.refresh()} />
        <EditConflictNotice id={connection()} resource="backup-config" show={editRevision.conflict()} current={config.value()} onReview={editRevision.review} />
        <Show when={saver.stale()}><p data-vesta="server-callout" data-tone="warning" role="status">{t('servers.backup-setup.stale')}</p></Show>
        <Show when={saver.uncertain()}>
          <div data-vesta="server-callout" data-tone="warning" role="status">
            <p>{t('servers.backup-setup.uncertain')}</p>
            <Button size="sm" variant="outline" disabled={saver.saving()} onClick={() => void save()}>{t('servers.backup-setup.retry')}</Button>
          </div>
        </Show>
        <Show when={base()} fallback={<Show when={!config.error()}><Skeleton height={64} radius={10} /></Show>}>
          <Show when={current().length} fallback={<p data-vesta="server-callout" data-tone="warning">{t('servers.backup-setup.disable-warning')}</p>}>
            <For each={current()} keyed={(row) => row.key}>
              {(row) => {
                const saved = () => savedNames().has(row().profile.name) && state(row()) !== 'new';
                const isOpen = () => open() === row().key;
                return (
                  <div data-vesta="server-backup-profile" data-open={isOpen() ? '' : undefined}>
                    <div data-vesta="setting-row">
                      <div data-vesta="setting-row-copy">
                        <span data-vesta="setting-row-label">
                          {row().profile.name || '—'}
                          <Badge size="sm" variant="soft" tone="neutral">{t(row().profile.mode === 'online' ? 'servers.backups.mode-online' : 'servers.backups.mode-stopped')}</Badge>
                          <Show when={state(row())}>
                            {(kind) => <Badge size="sm" variant="soft" tone="warning">{t(kind() === 'new' ? 'servers.backup-setup.badge-new' : 'servers.backup-setup.badge-edited')}</Badge>}
                          </Show>
                        </span>
                        <span data-vesta="setting-row-description">{retentionText(row().profile)}</span>
                        <Show when={!isOpen() && !!row().profile.maxCollectionBytes && usageOf(row().profile.name)}>
                          {(usage) => <ProfileUsage used={usage().collectionBytes} limit={row().profile.maxCollectionBytes ?? null} />}
                        </Show>
                      </div>
                      <div data-vesta="setting-row-control">
                        <Show when={saved() && !count()}>{props.actions(row().profile.name)}</Show>
                        <Button size="sm" variant={isOpen() ? 'outline' : 'ghost'} icon={<Icon name="icons/actions/edit" />} aria-expanded={isOpen() ? 'true' : 'false'}
                          onClick={() => setOpen(isOpen() ? null : row().key)}>
                          {t(isOpen() ? 'servers.backup-setup.done' : 'servers.backup-setup.edit')}
                        </Button>
                      </div>
                    </div>
                    <Show when={isOpen()}>
                      <div data-vesta="settings-reveal">
                        <ProfileFields connectionId={props.snapshot.connection.id} row={row()} others={others(row().key)} usage={usageOf(renamed(row()) ?? row().profile.name)} onChange={(patch) => edit(row().key, patch)} />
                        <Show when={renamed(row())}>
                          {(old) => <p data-vesta="server-callout" data-tone="neutral">{t('servers.backup-setup.rename-note', { name: old() })}</p>}
                        </Show>
                        <div data-vesta="backup-form-actions">
                          <span data-vesta="backup-location">{t('servers.backup-setup.remove-help')}</span>
                          <Button size="sm" variant="ghost" tone="danger" icon={<Icon name="icons/actions/delete" />} onClick={() => remove(row().key)}>
                            {t('servers.backup-setup.remove')}
                          </Button>
                        </div>
                      </div>
                    </Show>
                    <Show when={saved() && !isOpen()}>{props.details?.(row().profile.name)}</Show>
                  </div>
                );
              }}
            </For>
          </Show>
          <div data-vesta="backup-form-actions"><StorageNote configuration={config.value()!} /></div>
        </Show>
      </div>
      <SaveBar show={count() > 0 || saver.uncertain()} label={t('servers.backup-setup.unsaved', { count: count() })} busy={saver.saving()} disabled={editRevision.conflict() || !valid()}
        onDiscard={discard} onSave={() => void save()} />
    </section>
  );
}

/** Retention as one sentence, e.g. "Keeps the newest 7 and one per day for 14 days". */
/** The retention policy at a glance ("Newest 7 · 7 daily · 4 weekly · max 30"); the sentence is its tooltip. */
export function retentionSummary(profile: Retention) {
  if (keepsEverything(profile)) return t('servers.backups.keep-all');
  return ([
    [profile.keepLast, 'servers.backups.short-newest'],
    [profile.keepHourly ?? 0, 'servers.backups.short-hourly'],
    [profile.keepDaily, 'servers.backups.short-daily'],
    [profile.keepWeekly, 'servers.backups.short-weekly'],
    [profile.keepMonthly, 'servers.backups.short-monthly'],
    [profile.keepTotal ?? 0, 'servers.backups.short-total'],
  ] as const).filter(([count]) => count > 0).map(([count, message]) => t(message, { count })).join(' · ');
}

export function retentionText(profile: Retention) {
  if (keepsEverything(profile)) return t('servers.backups.keep-all');
  const parts = ([
    [profile.keepLast, 'servers.backups.keep-newest'],
    [profile.keepHourly ?? 0, 'servers.backups.keep-hourly'],
    [profile.keepDaily, 'servers.backups.keep-daily'],
    [profile.keepWeekly, 'servers.backups.keep-weekly'],
    [profile.keepMonthly, 'servers.backups.keep-monthly'],
    [profile.keepTotal ?? 0, 'servers.backups.keep-total'],
  ] as const).filter(([count]) => count > 0).map(([count, message]) => t(message, { count }));
  return t('servers.backups.keeps', { list: formatList(parts) });
}
