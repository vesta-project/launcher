import { Channel, invoke } from '@tauri-apps/api/core';

/** Cancels native work when its final consumer releases the read. */
export async function invokeServerRead<T>(command: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  if (!signal) return invoke<T>(command, args);
  signal.throwIfAborted();

  let started = false;
  const onStart = new Channel<null>();
  const cancel = () => {
    if (started) void invoke('server_cancel_read', { requestId: onStart.id }).catch(() => {});
  };
  onStart.onmessage = () => {
    started = true;
    if (signal.aborted) cancel();
  };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    return await invoke<T>(command, { ...args, onStart });
  } finally {
    onStart.onmessage = () => {};
    signal.removeEventListener('abort', cancel);
  }
}
