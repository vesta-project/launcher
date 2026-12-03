/** Instances being played, as the titlebar activity bar shows them. Pure, so checks can run it. */
export interface PlayingEntry {
  id: string;
  name: string;
  image?: string;
}

interface CatalogEntry {
  instance: { id: string; name: string; image?: string };
  state: { kind: string };
}

/** Newly started ids go first, so the latest game leads; ids that stopped drop out. */
export function nextPlayOrder(order: readonly string[], running: readonly string[]): string[] {
  const kept = order.filter((id) => running.includes(id));
  const started = running.filter((id) => !order.includes(id));
  return [...started, ...kept];
}

/** Running instances, most recently started first. Library groups do not matter here: a member
 * of a group is listed by its own name and art, since the group tile never shows who is playing. */
export function playingEntries(entries: readonly CatalogEntry[], order: readonly string[]): PlayingEntry[] {
  const rank = (id: string) => {
    const index = order.indexOf(id);
    return index < 0 ? order.length : index;
  };
  return entries
    .filter((entry) => entry.state.kind === 'running')
    .map((entry) => ({ id: entry.instance.id, name: entry.instance.name, image: entry.instance.image }))
    .sort((a, b) => rank(a.id) - rank(b.id));
}
