// DEMO (VES-241): language table (.json since 1.13, key=value .lang before) and sound playback.
import { For, Show, createMemo, createSignal } from 'solid-js';
import { IconButton, TextField } from '@vesta/ui';
import { Icon } from '../../components/icon';
import { VirtualList } from '../../components/virtual-list';
import { createSearchQuery } from '../../components/search-query';
import type { PackEntry, PackSession } from './api';
import { useLoaded } from './use-loaded';

export function parseLang(path: string, text: string): [string, string][] {
  if (path.toLowerCase().endsWith('.json')) {
    const data = JSON.parse(text) as Record<string, unknown>;
    return Object.entries(data).map(([key, value]) => [key, typeof value === 'string' ? value : JSON.stringify(value)]);
  }
  // Pre-1.13 .lang: key=value per line, # comments, first '=' splits.
  return text.split(/\r?\n/).flatMap((line) => {
    const at = line.indexOf('=');
    return line.startsWith('#') || at < 1 ? [] : [[line.slice(0, at), line.slice(at + 1)] as [string, string]];
  });
}

export function LangTable(props: { session: PackSession; path: string }) {
  const [el, setEl] = createSignal<HTMLDivElement>();
  const search = createSearchQuery('pack-lang:query');
  const rows = useLoaded(() => props.path, async (path) => parseLang(path, await props.session.text(path)), 'pack-lang:rows');
  const visible = createMemo(() => {
    const q = search.applied().toLowerCase();
    const all = rows.value() ?? [];
    return q ? all.filter(([k, v]) => k.toLowerCase().includes(q) || v.toLowerCase().includes(q)) : all;
  });
  return (
    <div class="pv-detail">
      <div class="pv-toolbar">
        <TextField size="sm" class="pv-search" placeholder="Search keys and text" value={search.text()} onChange={search.set}
          icon={<Icon name="icons/content/search" />} aria-label="Search translations" />
        <span class="pv-muted">{visible().length} of {rows.value()?.length ?? 0} strings</span>
      </div>
      <Show when={rows.error()}>{(error) => <p class="pv-error">Could not read this language file: {error()}</p>}</Show>
      <div class="pv-scroll" ref={setEl}>
        <VirtualList items={visible()} key={(row) => row[0]} rowHeight={30} scrollElement={el()}>
          {(row) => (
            <div class="pv-lang-row">
              <code class="pv-lang-key" title={row()[0]}>{row()[0]}</code>
              <span class="pv-lang-value" title={row()[1]}>{row()[1]}</span>
            </div>
          )}
        </VirtualList>
      </div>
    </div>
  );
}

/** One shared <audio>: starting a sound stops the previous one. */
const audio = typeof Audio === 'undefined' ? undefined : new Audio();
const [playing, setPlaying] = createSignal<string>();
audio?.addEventListener('ended', () => setPlaying(undefined));
/** Pauses and lets go of the current sound's object URL. */
function release() {
  if (!audio) return;
  audio.pause();
  if (audio.src.startsWith('blob:')) { URL.revokeObjectURL(audio.src); audio.removeAttribute('src'); audio.load(); }
}
export async function playSound(session: PackSession, path: string) {
  if (!audio) return;
  if (playing() === path) { release(); setPlaying(undefined); return; }
  release();
  audio.src = await session.url(path);
  setPlaying(path);
  await audio.play().catch((error: unknown) => { setPlaying(undefined); throw error; });
}
export const stopSound = () => { release(); setPlaying(undefined); };

export function PlayButton(props: { session: PackSession; path: string }) {
  const [error, setError] = createSignal<string>();
  return (
    <IconButton size="sm" variant="ghost" label={error() ?? (playing() === props.path ? 'Stop' : `Play ${props.path.split('/').at(-1)}`)}
      icon={<Icon name={playing() === props.path ? 'icons/actions/stop' : 'icons/actions/play'} />}
      onClick={() => { setError(undefined); playSound(props.session, props.path).catch((e: unknown) => setError(`Cannot play: ${String(e)}`)); }} />
  );
}

interface SoundEvent { key: string; subtitle?: string; files: string[] }

/** sounds.json events with their files, then any .ogg not referenced by an event. */
export function SoundsView(props: { session: PackSession; entries: PackEntry[] }) {
  const events = useLoaded(
    () => props.entries.filter((e) => e.path.endsWith('sounds.json')).map((e) => e.path).join('|') || undefined,
    async (key) => {
      const all: SoundEvent[] = [];
      for (const path of key.split('|')) {
        const ns = path.split('/')[1];
        const data = await props.session.json<Record<string, { subtitle?: string; sounds?: (string | { name: string; type?: string })[] }>>(path);
        for (const [event, def] of Object.entries(data ?? {})) {
          const files = (def?.sounds ?? []).flatMap((s) => {
            const sound = typeof s === 'string' ? { name: s } : s;
            if (sound.type === 'event') return [];
            const [space, name] = sound.name.includes(':') ? sound.name.split(':') : [ns, sound.name];
            return [`assets/${space}/sounds/${name}.ogg`];
          });
          all.push({ key: `${ns}:${event}`, subtitle: def?.subtitle, files });
        }
      }
      return all;
    },
    'pack-sounds:events',
  );
  const oggs = createMemo(() => props.entries.filter((e) => e.path.endsWith('.ogg')));
  return (
    <div class="pv-detail pv-scroll-y">
      <Show when={events.value()?.length}>
        <h3 class="pv-heading">Sound events</h3>
        <For each={events.value()}>
          {(event) => (
            <div class="pv-sound-event">
              <code>{event.key}</code>
              <Show when={event.subtitle}><span class="pv-muted">{event.subtitle}</span></Show>
              <div class="pv-sound-files">
                <For each={event.files}>
                  {(file) => (
                    <span class="pv-sound-file" data-missing={props.session.has(file) ? undefined : ''} title={props.session.has(file) ? file : `${file} (not in this pack, vanilla or another pack)`}>
                      <Show when={props.session.has(file)} fallback={<span class="pv-muted">not in pack</span>}>
                        <PlayButton session={props.session} path={file} />
                      </Show>
                      {file.split('/sounds/').at(-1)}
                    </span>
                  )}
                </For>
              </div>
            </div>
          )}
        </For>
      </Show>
      <Show when={events.error()}><p class="pv-error">sounds.json is malformed: {events.error()}</p></Show>
      <h3 class="pv-heading">Sound files ({oggs().length})</h3>
      <For each={oggs().slice(0, 2000)} keyed={false}>
        {(entry) => (
          <div class="pv-sound-row">
            <PlayButton session={props.session} path={entry().path} />
            <span>{entry().path}</span>
          </div>
        )}
      </For>
    </div>
  );
}
