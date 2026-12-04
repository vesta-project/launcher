import { flush } from 'solid-js';
import { detectPlatform } from '../../app/platform';
import { ownViewTransition } from '../../app/view-transition';

let latest: symbol | undefined;

/** Paint once, with element transitions held off through the new colours' first frame. */
export async function swapTheme<T>(apply: () => T): Promise<T> {
  if (typeof document === 'undefined') return apply();
  const root = document.documentElement;
  const swap = Symbol();
  let resolveResult!: (value: T) => void;
  let rejectResult!: (error: unknown) => void;
  const result = new Promise<T>((resolve, reject) => {
    resolveResult = resolve;
    rejectResult = reject;
  });
  let transition: ViewTransition | undefined;
  let applied = false;
  let ended = false;
  const run = () => {
    if (applied) return;
    applied = true;
    try {
      const value = apply();
      flush();
      resolveResult(value);
    } catch (error) {
      rejectResult(error);
      transition?.skipTransition();
    }
  };
  const end = () => {
    if (ended) return;
    ended = true;
    release();
    const clear = () => {
      if (latest !== swap) return;
      root.removeAttribute('data-vesta-theme-swap');
      latest = undefined;
    };
    if (typeof requestAnimationFrame === 'function' && !document.hidden) {
      requestAnimationFrame(() => requestAnimationFrame(clear));
    } else {
      setTimeout(clear, 32);
    }
  };
  const release = ownViewTransition(() => {
    transition?.skipTransition();
    // Skipping a View Transition still invokes its update callback later.
    run();
    end();
  });
  latest = swap;
  root.setAttribute('data-vesta-theme-swap', '');
  // The attribute, not reducedMotion(): that module imports config, which needs author-themes first.
  // Apply directly in WKWebView so the palette change cannot wait on a window snapshot.
  if (document.startViewTransition && !document.hidden && !root.hasAttribute('data-vesta-reduced-motion') && detectPlatform() !== 'macos') {
    try {
      transition = document.startViewTransition(run);
      void transition.ready.catch(() => undefined);
      void transition.finished.then(end, end);
      return result;
    } catch {
      // A failed capture can still apply the theme immediately.
    }
  }
  run();
  end();
  return result;
}
