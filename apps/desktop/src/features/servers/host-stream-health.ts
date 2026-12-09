// Whether each Host's events stream is live. Pollers read this to slow down to a
// safety interval while the stream tells them about changes, and to go back to
// their normal pace as soon as it drops.
import { createSignal } from 'solid-js';

export type HostStreamHealth = 'connecting' | 'live' | 'down' | 'unsupported';

const [health, setHealth] = createSignal<Record<string, HostStreamHealth>>({}, { name: 'vestaHostStreamHealth' });

export const hostStreamHealth = (hostId: string): HostStreamHealth | undefined => health()[hostId];
export const hostStreamLive = (hostId: string) => health()[hostId] === 'live';

export function setHostStreamHealth(hostId: string, next: HostStreamHealth | undefined) {
  setHealth((current) => {
    if (current[hostId] === next) return current;
    const copy = { ...current };
    if (next === undefined) delete copy[hostId];
    else copy[hostId] = next;
    return copy;
  });
}
