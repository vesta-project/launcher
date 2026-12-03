import type { JSX } from '@solidjs/web';
import { onSettled, untrack } from 'solid-js';
import './board.css';

/** Where each remembered board was scrolled to, for as long as the launcher runs. */
const scrolled = new Map<string, number>();

/**
 * The scene's content surface: a recessed panel that scrolls on its own.
 * Pages have no header; the titlebar already says where you are.
 */
export function Board(props: {
  children?: JSX.Element;
  class?: string;
  /** Children manage their own scrolling; the board itself does not scroll. */
  fixed?: boolean;
  /** A card field (the library grid): a lighter tint, so an applied window effect shows through. */
  showcase?: boolean;
  /** Keeps its scroll position under this name while the page is away. */
  remember?: string;
}) {
  let board!: HTMLDivElement;
  const key = untrack(() => props.remember);
  onSettled(() => { if (key) board.scrollTop = scrolled.get(key) ?? 0; });
  return (
    <div data-vesta="board-frame">
      <div
        ref={board}
        data-vesta="board"
        data-fixed={props.fixed ? '' : undefined}
        data-showcase={props.showcase ? '' : undefined}
        class={props.class}
        onScroll={() => { if (key) scrolled.set(key, board.scrollTop); }}
      >
        {props.children}
      </div>
    </div>
  );
}
