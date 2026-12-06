// DEMO (VES-241): tiny keyed async loader. The result carries the key it was
// loaded for, so a stale result is simply ignored instead of reset.
import { createEffect, createSignal } from 'solid-js';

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
