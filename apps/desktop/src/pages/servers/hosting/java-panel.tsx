import { Metadata } from '../../../components/metadata';
import { Button, IconButton, Progress, Select, Skeleton, TextField, toast, type SelectOption } from '@vesta/ui';
import { Show, createMemo, createSignal } from 'solid-js';
import { SettingRow } from '../../../components/setting-row';
import { Icon } from '../../../components/icon';
import { t } from '../../../localization';
import { gameStopped, jobActive } from '../../../features/servers/hosting-model';
import type { SoftwareJob } from '../../../features/servers/hosting-native';
import { IntentMemo } from '../../../features/servers/model';
import type { ServerCommandError, ServerSnapshot } from '../../../features/servers/native';
import type { ServerJavaInventory } from '../../../features/servers/native-java';
import {
  CUSTOM_CHOICE, customPathProblem, javaChoices, javaJobMessage, javaRejection, javaRowMessage, runtimeChoice,
} from '../../../features/servers/server-java-model';
import { serverCommand } from '../../../features/servers/store';
import { SettingsPanel } from '../settings-parts';
import '../../library/instance/settings-tab.css';
import { HostingError } from './parts';
import './java-panel.css';

/** Starts a Java selection or managed download and hands the accepted job to the page to follow. */
export function useJavaActions(snapshot: () => ServerSnapshot, onAccepted: (job: SoftwareJob) => void) {
  const [busy, setBusy] = createSignal<string | null>(null, { name: 'server-java:busy' });
  const intents = new IntentMemo();
  const run = async (key: string, payload: unknown, call: (intentId: string) => Promise<SoftwareJob>) => {
    setBusy(key);
    const intentId = intents.idFor(payload);
    try {
      const job = await call(intentId);
      intents.settle();
      onAccepted(job);
      return true;
    } catch (reason) {
      const failure = reason as ServerCommandError;
      intents.settle(failure);
      toast.show({ title: t(javaRejection(failure.code, failure.reason)), tone: 'danger' });
      return false;
    } finally { setBusy(null); }
  };
  const id = () => snapshot().connection.id;
  return {
    busy,
    select: (runtimeId: string) => run(`select:${runtimeId}`, { select: runtimeId }, (intentId) => serverCommand((client) => client.javaSelect(id(), runtimeId, null, intentId))),
    custom: (path: string) => run('custom', { custom: path }, (intentId) => serverCommand((client) => client.javaSelect(id(), null, path, intentId))),
    download: (major: number) => run(`download:${major}`, { download: major }, (intentId) => serverCommand((client) => client.javaDownload(id(), major, intentId))),
  };
}

export type JavaActions = ReturnType<typeof useJavaActions>;

/**
 * Settings → Software → Java: the same Java row as an instance's settings. One picker lists the
 * runtimes on the server computer, managed downloads it doesn't have yet and a custom path; a
 * custom path opens below it like an instance's custom executable.
 */
export function JavaPanel(props: {
  snapshot: ServerSnapshot;
  inventory: ServerJavaInventory | undefined;
  error: ServerCommandError | null | undefined;
  loading: boolean;
  requiredMajor: number | null;
  minecraft: string | null;
  job: SoftwareJob | undefined;
  jobRunning: boolean;
  actions: JavaActions;
  onRefresh: () => void;
}) {
  const stopped = () => gameStopped(props.snapshot);
  const choices = createMemo(() => (props.inventory ? javaChoices(props.inventory, props.requiredMajor) : []), { name: 'server-java:choices' });
  const [customOpen, setCustomOpen] = createSignal(false, { name: 'server-java:custom-open' });
  const locked = () => props.jobRunning || !!props.actions.busy();
  const selected = () => props.inventory?.selected ?? null;
  const value = () => (customOpen() ? CUSTOM_CHOICE : selected() ? runtimeChoice(selected()!.id) : '');
  const options = createMemo((): SelectOption[] => choices().map((choice) => {
    if (choice.kind === 'runtime') {
      const runtime = choice.row.runtime;
      return {
        value: choice.value,
        label: t(javaRowMessage[choice.row.source], { version: String(runtime.major) }),
        description: <Metadata parts={[runtime.vendor, runtime.version, runtime.path]} />,
      };
    }
    if (choice.kind === 'download') {
      return { value: choice.value, label: t('server-java.download', { version: String(choice.major) }), description: t('server-java.option-download-help') };
    }
    return { value: choice.value, label: t('server-java.option-path'), description: t('server-java.option-path-help') };
  }), { name: 'server-java:options' });
  const pick = (next: string) => {
    const choice = choices().find((entry) => entry.value === next);
    if (!choice) return;
    if (choice.kind === 'custom') { setCustomOpen(true); return; }
    setCustomOpen(false);
    if (choice.kind === 'download') void props.actions.download(choice.major);
    else if (!choice.row.selected) void props.actions.select(choice.row.runtime.id);
  };
  const help = () => {
    if (props.requiredMajor === null || !props.minecraft) return t('server-java.runtime-help');
    return t('server-java.runtime-needs', { version: props.minecraft, major: String(props.requiredMajor) });
  };
  const mismatch = () => {
    const current = selected();
    return !!current && props.requiredMajor !== null && !!props.minecraft && current.major !== props.requiredMajor;
  };

  return (
    <SettingsPanel title={t('server-java.title')} name="java"
      action={<IconButton size="sm" variant="ghost" label={t('server-java.rescan')} icon={<Icon name="icons/actions/refresh" />} disabled={props.loading} onClick={() => props.onRefresh()} />}>
      <HostingError error={props.error} onRetry={props.onRefresh} />
      <Show when={props.inventory} fallback={<Show when={!props.error}><Skeleton height={56} radius={0} /></Show>}>
        <SettingRow label={t('server-java.runtime')} description={help()}>
          <Select size="sm" aria-label={t('server-java.runtime')} placeholder={t('server-java.choose')} value={value()}
            disabled={locked() || !stopped()} options={options()} onChange={pick} />
        </SettingRow>
        <Show when={customOpen()}>
          <CustomPath disabled={locked() || !stopped()} actions={props.actions} onDone={() => setCustomOpen(false)} />
        </Show>
        <Show when={mismatch()}>
          <p data-vesta="settings-feedback" data-tone="danger" role="status">
            {t('server-java.runtime-mismatch', { version: props.minecraft!, major: String(props.requiredMajor) })}
          </p>
        </Show>
        <Show when={!props.inventory?.customPathsAllowed}>
          <p data-vesta="settings-feedback" data-server-java-custom-off>{t('server-java.custom-off')}</p>
        </Show>
      </Show>
      <Show when={props.job}>
        {(job) => (
          <Show when={jobActive(job())} fallback={
            <p data-vesta="settings-feedback" data-tone={job().state === 'succeeded' ? 'success' : 'danger'} role="status">{t(javaJobMessage(job()))}</p>
          }>
            <div data-vesta="server-java-progress"><Progress size="sm" label={t(javaJobMessage(job()))} /></div>
          </Show>
        )}
      </Show>
    </SettingsPanel>
  );
}

/** A custom path is an arbitrary program, so the host must allowlist its folder first. */
function CustomPath(props: { disabled: boolean; actions: JavaActions; onDone: () => void }) {
  const [path, setPath] = createSignal('', { name: 'server-java:custom-path' });
  const problem = () => (path().trim() ? customPathProblem(path()) : null);
  const submit = async () => {
    if (customPathProblem(path())) return;
    if (await props.actions.custom(path().trim())) { setPath(''); props.onDone(); }
  };
  return (
    <div data-vesta="settings-reveal">
      <SettingRow label={t('server-java.custom-label')} description={t('server-java.custom-help')}>
        <TextField size="sm" aria-label={t('server-java.custom-label')} placeholder={t('server-java.custom-placeholder')} value={path()} onChange={setPath}
          error={problem() ? t(problem()!) : undefined} spellcheck={false} />
        <Button size="sm" variant="ghost" onClick={() => { setPath(''); props.onDone(); }}>{t('common.cancel')}</Button>
        <Button size="sm" tone="accent" disabled={props.disabled || !!customPathProblem(path())} onClick={() => void submit()}>
          {props.actions.busy() === 'custom' ? t('server-java.starting') : t('server-java.use')}
        </Button>
      </SettingRow>
    </div>
  );
}
