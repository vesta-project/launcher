type PowerChange = { enabled: boolean; phase: 'writing' };

/** Shared by every control for the same server, including while a view is closed. A switch is
 * sent at once: there is no Undo window, so turning off never waits. */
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
    async switchTo(id: string, enabled: boolean, current: boolean, write: () => Promise<void>,
      onError: (reason: unknown) => void, onDone: () => void = () => {}) {
      // One write at a time per server; a second click while it is on its way does nothing.
      if (active(id) || current === enabled) return;
      update(id, { enabled, phase: 'writing' });
      try {
        await write();
      } catch (reason) {
        update(id);
        onError(reason);
        return;
      }
      update(id);
      onDone();
    },
  };
}
