import type { JSX } from '@solidjs/web';
import { Show, createSignal } from 'solid-js';
import { hueOf, initialsOf } from './activity-icon-model';
import type { PlayingEntry } from './playing-model';

/** An instance's art, falling back to tinted initials like activity icons. Decorative. */
export function PlayingArt(props: { entry: PlayingEntry; size?: 'pill' | 'row' }) {
  const [broken, setBroken] = createSignal(false, { name: 'playingArtBroken' });
  return (
    <span
      data-vesta="activity-icon"
      data-size={props.size ?? 'pill'}
      data-fallback={props.entry.image && !broken() ? undefined : ''}
      style={{ '--activity-icon-hue': String(hueOf(props.entry.name)) } as JSX.CSSProperties}
      aria-hidden="true"
    >
      <Show
        when={props.entry.image && !broken() ? props.entry.image : undefined}
        fallback={<b data-vesta="activity-icon-initials">{initialsOf({ title: props.entry.name })}</b>}
      >
        {(src) => <img src={src()} alt="" draggable="false" onError={() => setBroken(true)} />}
      </Show>
    </span>
  );
}
