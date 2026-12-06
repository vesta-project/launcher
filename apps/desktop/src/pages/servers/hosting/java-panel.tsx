import { Button, Progress, Skeleton, TextField, toast } from '@vesta/ui';
import { For, Show, createMemo, createSignal } from 'solid-js';
import { SettingRow } from '../../../components/setting-row';
import { Icon } from '../../../components/icon';
import { t } from '../../../localization';
import { jobActive } from '../../../features/servers/hosting-model';
import type { SoftwareJob } from '../../../features/servers/hosting-native';
import { IntentMemo, lifecycleControls } from '../../../features/servers/model';
import type { ServerCommandError, ServerSnapshot } from '../../../features/servers/native';
import type { ServerJavaInventory } from '../../../features/servers/native-java';
import {
  customPathProblem, javaGroupStatus, javaJobMessage, javaRejection, javaSections, javaSourceMessage, type JavaGroup, type JavaRow,
} from '../../../features/servers/server-java-model';
import { serverCommand } from '../../../features/servers/store';
import { useLifecycle } from '../lifecycle';
import '../../library/instance/settings-tab.css';
import '../../settings/sections/java.css';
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
 * Settings → Java, laid out like the launcher's Settings → Java: one card per Java version with
 * the runtimes the server computer has, and a download where a version is missing. The server
 * uses exactly one runtime, so the radios pick across every card. Changing it needs Minecraft
 * stopped; the bar on top says so and offers the stop.
 */
export function JavaPanel(props: {
  snapshot: ServerSnapshot;
  inventory: ServerJavaInventory | undefined;
  error: ServerCommandError | null | undefined;
  loading: boolean;
  /** Minecraft is stopped, so Java can change. */
  stopped: boolean;
  requiredMajor: number | null;
  minecraft: string | null;
  job: SoftwareJob | undefined;
  jobRunning: boolean;
  actions: JavaActions;
  onRefresh: () => Promise<unknown>;
}) {
  const sections = createMemo(() => (props.inventory ? javaSections(props.inventory, props.requiredMajor) : []), { name: 'server-java:sections' });
  const [customOpen, setCustomOpen] = createSignal(false, { name: 'server-java:custom-open' });
  // The Host runs every runtime when it scans (that is where version and vendor come from), so a
  // test rescans. A runtime that no longer starts drops out of the list; one still listed ran.
  const [tests, setTests] = createSignal<Readonly<Record<string, TestState>>>({}, { name: 'server-java:tests' });
  const test = async (runtimeId: string) => {
    setTests((all) => ({ ...all, [runtimeId]: 'busy' }));
    try { await props.onRefresh(); } catch { /* the error shows above the cards */ }
    setTests((all) => ({ ...all, [runtimeId]: 'done' }));
  };
  const lifecycle = useLifecycle(() => props.snapshot);
  const canStop = () => !props.jobRunning && (lifecycleControls(props.snapshot).stop || lifecycleControls(props.snapshot).primary === 'stop');
  const locked = () => props.jobRunning || !!props.actions.busy() || !props.stopped;
  const mismatch = () => {
    const current = props.inventory?.selected;
    return !!current && props.requiredMajor !== null && !!props.minecraft && current.major !== props.requiredMajor;
  };
  const status = (group: JavaGroup) => group.required && !group.inUse && props.minecraft
    ? t('server-java.needed-by', { version: props.minecraft })
    : t(javaGroupStatus(group));

  return (
    <>
      <div data-vesta="prefs-java-toolbar">
        <Show when={!props.stopped}>
          <p data-vesta="server-java-stop" role="note">
            <Icon name="icons/status/info" size={14} />
            <span>{t('server-java.stop-to-change')}</span>
            <Show when={canStop()}>
              <Button size="sm" variant="outline" icon={<Icon name="icons/actions/stop" />}
                disabled={!!lifecycle.busy() || lifecycle.pending('stop')} onClick={() => void lifecycle.submit('stop')}>
                {t('servers.lifecycle.stop')}
              </Button>
            </Show>
          </p>
        </Show>
        <div data-vesta="server-java-actions">
          <Button variant="ghost" disabled={!props.inventory || customOpen()} onClick={() => setCustomOpen(true)}>{t('server-java.custom')}</Button>
          <Button variant="outline" icon={<Icon name="icons/actions/refresh" />} disabled={props.loading} onClick={() => void props.onRefresh()}>
            {props.loading ? t('prefs.java.scanning') : t('prefs.java.rescan')}
          </Button>
        </div>
      </div>
      <HostingError error={props.error} onRetry={props.onRefresh} />
      <Show when={props.job}>
        {(job) => (
          <Show when={jobActive(job())} fallback={
            <p data-vesta="settings-feedback" data-tone={job().state === 'succeeded' ? 'success' : 'danger'} role="status">{t(javaJobMessage(job()))}</p>
          }>
            <div data-vesta="server-java-progress"><Progress size="sm" label={t(javaJobMessage(job()))} /></div>
          </Show>
        )}
      </Show>
      <Show when={mismatch()}>
        <p data-vesta="settings-feedback" data-tone="danger" role="status">
          {t('server-java.runtime-mismatch', { version: props.minecraft!, major: String(props.requiredMajor) })}
        </p>
      </Show>
      <Show when={customOpen()}>
        <CustomPath allowed={!!props.inventory?.customPathsAllowed} disabled={locked()} actions={props.actions} onDone={() => setCustomOpen(false)} />
      </Show>
      <Show when={props.inventory} fallback={<Show when={!props.error}><Skeleton height={132} radius={12} /><Skeleton height={132} radius={12} /></Show>}>
        <div data-vesta="server-java-sections" role="radiogroup" aria-label={t('server-java.runtime')}>
          <For each={sections()}>
            {(group) => (
              <section data-vesta="prefs-java" data-using={group.inUse ? '' : undefined} aria-label={t('server-java.group-title', { major: String(group.major) })}>
                <header>
                  <div>
                    <h3>{t('server-java.group-title', { major: String(group.major) })}</h3>
                    <p>{status(group)}</p>
                  </div>
                </header>
                <ul role="none">
                  <Show when={!group.missing} fallback={
                    <li role="none">
                      <div><code>{t('server-java.not-installed')}</code></div>
                      <Button size="sm" variant="outline" icon={<Icon name="icons/actions/download" />} disabled={locked()}
                        onClick={() => void props.actions.download(group.major)}>
                        {props.actions.busy() === `download:${group.major}` ? t('server-java.starting') : t('server-java.download', { version: String(group.major) })}
                      </Button>
                    </li>
                  }>
                    <For each={group.rows}>
                      {(row) => <RuntimeRow row={row} locked={locked()} switching={props.actions.busy() === `select:${row.runtime.id}`}
                        test={tests()[row.runtime.id]} onTest={() => void test(row.runtime.id)}
                        onPick={() => void props.actions.select(row.runtime.id)} />}
                    </For>
                  </Show>
                </ul>
              </section>
            )}
          </For>
        </div>
      </Show>
    </>
  );
}

type TestState = 'busy' | 'done';

/** One runtime: the whole row picks it (click, or Enter/Space on focus) while Java can change. Test keeps its own click. */
function RuntimeRow(props: { row: JavaRow; locked: boolean; switching: boolean; test: TestState | undefined; onTest: () => void; onPick: () => void }) {
  const pickable = () => !props.row.selected && !props.locked;
  const pick = (event: Event) => {
    if ((event.target as Element).closest('button')) return;
    if (pickable()) props.onPick();
  };
  return (
    <li data-active={props.row.selected ? '' : undefined} data-pickable={pickable() ? '' : undefined}
      role="radio" aria-checked={props.row.selected ? 'true' : 'false'} aria-disabled={pickable() || props.row.selected ? undefined : 'true'}
      tabindex={props.row.selected || pickable() ? 0 : -1} onClick={pick}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        pick(event);
      }}>
      <span data-vesta="prefs-java-radio" aria-hidden="true" />
      <div>
        <span data-vesta="prefs-java-source">
          {t(javaSourceMessage[props.row.source])}
          <Show when={props.row.selected}><small>{t('server-java.in-use')}</small></Show>
          <Show when={props.switching}><small data-state="busy">{t('server-java.starting')}</small></Show>
        </span>
        <code data-tip={props.row.runtime.path}>{props.row.runtime.path}</code>
        <small data-vesta="server-java-runtime-meta">{[props.row.runtime.vendor, props.row.runtime.version].filter(Boolean).join(' · ')}</small>
        <Show when={props.test}>
          {(state) => (
            <small data-state={state() === 'busy' ? 'busy' : 'ok'} role="status">
              {state() === 'busy' ? t('prefs.testing') : t('server-java.test-ok', { version: props.row.runtime.version })}
            </small>
          )}
        </Show>
      </div>
      <Button size="sm" variant="ghost" disabled={props.test === 'busy'} onClick={() => props.onTest()}>{t('prefs.test')}</Button>
    </li>
  );
}

/**
 * A custom path is an arbitrary program, so the host must allowlist its folder first. Where it
 * hasn't, the form says how instead of offering a field that can only be refused.
 */
function CustomPath(props: { allowed: boolean; disabled: boolean; actions: JavaActions; onDone: () => void }) {
  const [path, setPath] = createSignal('', { name: 'server-java:custom-path' });
  const problem = () => (path().trim() ? customPathProblem(path()) : null);
  const submit = async () => {
    if (customPathProblem(path())) return;
    if (await props.actions.custom(path().trim())) { setPath(''); props.onDone(); }
  };
  return (
    <div data-vesta="server-java-custom">
      <Show when={props.allowed} fallback={
        <div data-vesta="server-java-custom-off">
          <p>{t('server-java.custom-off')}</p>
          <Button size="sm" variant="ghost" onClick={() => props.onDone()}>{t('servers.got-it')}</Button>
        </div>
      }>
      <SettingRow label={t('server-java.custom-label')} description={t('server-java.custom-help')}>
        <TextField size="sm" aria-label={t('server-java.custom-label')} placeholder={t('server-java.custom-placeholder')} value={path()} onChange={setPath}
          error={problem() ? t(problem()!) : undefined} spellcheck={false} />
        <Button size="sm" variant="ghost" onClick={() => { setPath(''); props.onDone(); }}>{t('common.cancel')}</Button>
        <Button size="sm" tone="accent" disabled={props.disabled || !!customPathProblem(path())} onClick={() => void submit()}>
          {props.actions.busy() === 'custom' ? t('server-java.starting') : t('server-java.use')}
        </Button>
      </SettingRow>
      </Show>
    </div>
  );
}
