// DEMO (VES-241): tiny keyed async loader. The result carries the key it was
// loaded for, so a stale result is simply ignored instead of reset.
import { createEffect, createSignal, onSettled } from 'solid-js';

/**
 * False until the component's first frame has painted and the browser is idle (at most ~120 ms
 * later). For controls nobody uses in the first frame (selects, sliders) whose build would
 * otherwise delay that frame; render a same-size placeholder until then.
 */
export function useAfterPaint(name: string) {
  const [ready, setReady] = createSignal(false, { name });
  onSettled(() => {
    let idle = 0;
    const frame = requestAnimationFrame(() => { idle = requestIdleCallback(() => setReady(true), { timeout: 120 }); });
    return () => { cancelAnimationFrame(frame); cancelIdleCallback(idle); };
  });
  return ready;
}

type Loaded<T> = { key: string; value?: T; error?: string };

export function useLoaded<T>(key: () => string | undefined, load: (key: string) => Promise<T>, name: string) {
  const [state, setState] = createSignal<Loaded<T> | undefined>(undefined, { name });
  createEffect(key, (current) => {
    if (current === undefined) return;
    let alive = true;
    load(current).then(
      (value) => alive && setState({ key: current, value }),
      (error: unknown) => alive && setState({ key: current, error: String(error) }),
    );
    return () => { alive = false; };
  });
  const current = () => { const s = state(); return s && s.key === key() ? s : undefined; };
  return {
    value: () => current()?.value,
    error: () => current()?.error,
    loading: () => key() !== undefined && !current(),
  };
}
