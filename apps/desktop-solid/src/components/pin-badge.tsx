import { Match, Switch } from 'solid-js';
import './pin-badge.css';

/**
 * One status language for everything pinned in the sidebar, instances and servers alike.
 * Stopped and idle items carry no badge; everything else shows one corner badge of the same
 * size and place, framed in the tile's own border colour.
 *
 * - running: a plain green badge (instance playing, server online)
 * - busy: a turning arc (starting, waking, stopping, installing)
 * - sleeping: a crescent
 * - attention: an exclamation mark, amber (an install that stopped part way)
 * - problem: an exclamation mark, red (crashed, failed, needs attention)
 * - off: a power mark, muted (turned off, Vesta Server won't start it)
 */
export type PinState = 'running' | 'busy' | 'sleeping' | 'attention' | 'problem' | 'off';

/**
 * The badge itself. Decorative: the pin's label and tooltip name the state in words.
 * `inline` sets it in a line of text (the server header's state) instead of a tile corner.
 */
export function PinBadge(props: { state: PinState | undefined; inline?: boolean }) {
  return (
    <Switch>
      <Match when={props.state}>
        {(state) => (
          <span data-vesta="pin-badge" data-state={state()} data-inline={props.inline ? '' : undefined} aria-hidden="true">
            <Switch>
              <Match when={state() === 'busy'}>
                <svg data-vesta="pin-badge-spinner" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                  <path d="M6 2.5a3.5 3.5 0 0 1 3.5 3.5" />
                </svg>
              </Match>
              <Match when={state() === 'sleeping'}>
                {/* Moved, not re-cropped: the outer edge reaches x 21, so the box must stay 2 to 22. */}
                <svg viewBox="2 2 20 20" fill="currentColor"><path transform="translate(12 12) scale(0.72) translate(-12 -12) translate(0.39 -0.3)" d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" /></svg>
              </Match>
              <Match when={state() === 'problem' || state() === 'attention'}>
                <svg viewBox="0 -0.35 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                  <path d="M6 2.75v3.75M6 9.25h0" />
                </svg>
              </Match>
              <Match when={state() === 'off'}>
                <svg viewBox="0 0.32 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                  <path d="M6 2.25V6M3.6 3.9a3.4 3.4 0 1 0 4.8 0" />
                </svg>
              </Match>
            </Switch>
          </span>
        )}
      </Match>
    </Switch>
  );
}
