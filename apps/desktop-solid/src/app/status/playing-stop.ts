import { toast } from '@vesta/ui';
import { createSignal } from 'solid-js';
import { findInstance, playInstance } from '../../features/instances/catalog';
import { t } from '../../localization';
import type { PlayingEntry } from './playing-model';

// Stopping a game from the activity panel waits out an Undo window, like turning a server off:
// a stray click next to a running game should never cost unsaved progress.
const [stopping, setStopping] = createSignal<ReadonlySet<string>>(new Set(), { name: 'activityStopping' });
const undos = new Map<string, () => void>();
export { stopping };

function settle(id: string) {
  undos.delete(id);
  setStopping((current) => {
    const next = new Set(current);
    next.delete(id);
    return next;
  });
}

export function stopPlaying(entry: PlayingEntry) {
  if (undos.has(entry.id)) return;
  const undo = toast.undo({
    title: t('activity.stopping', { title: entry.name }),
    undoLabel: t('common.undo'),
    apply: () => setStopping((current) => new Set([...current, entry.id])),
    rollback: () => settle(entry.id),
    commit: async () => {
      settle(entry.id);
      // The card's toggle is the stop path everywhere else; only call it if still running.
      if (findInstance(entry.id)?.state.kind === 'running') playInstance(entry.id);
    },
    onError: () => undefined,
  });
  undos.set(entry.id, undo);
}

/** Takes back a stop still in its Undo window (also closes its toast). */
export function undoStop(id: string) {
  undos.get(id)?.();
}
