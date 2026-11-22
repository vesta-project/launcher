import type { toast } from '@vesta/ui';

type UndoCallbacks = Pick<Parameters<typeof toast.undo>[0], 'apply' | 'rollback' | 'commit' | 'onError'>;
type PowerChange =
  | { enabled: boolean; phase: 'undo'; cancel: () => void }
  | { enabled: boolean; phase: 'writing' };

/** Shared by every control for the same server, including while a view is closed. */
export function createPowerChanges(onChange = () => {}) {
  const changes = new Map<string, PowerChange>();
  const active = (id: string) => changes.get(id);
  const update = (id: string, change?: PowerChange) => {
    if (change) changes.set(id, change);
    else changes.delete(id);
    onChange();
  };

  return {
    active,
    switchTo(id: string, enabled: boolean, current: boolean, defer: (callbacks: UndoCallbacks) => () => void,
      write: () => Promise<void>, onError: (reason: unknown) => void) {
      const pending = active(id);
      if (pending) {
        if (pending.phase === 'undo' && pending.enabled !== enabled) pending.cancel();
        return;
      }
      if (current === enabled) return;
      let cancel: () => void;
      cancel = defer({
        apply: () => update(id, { enabled, phase: 'undo', cancel: () => cancel() }),
        rollback: () => update(id),
        commit: async () => {
          update(id, { enabled, phase: 'writing' });
          await write();
          update(id);
        },
        onError,
      });
    },
  };
}
