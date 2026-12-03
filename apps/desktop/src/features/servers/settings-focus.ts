// Focus a settings row after the nav search jumps to its section.
import { createSignal } from 'solid-js';

const [pendingKey, setPendingKey] = createSignal<string | null>(null, { name: 'server-settings:focus' });

/** Ask the open property section to scroll to and flash this file key. */
export function requestSettingFocus(key: string) {
  setPendingKey(key);
}

/** The key the current section should highlight, if any. */
export const focusedSettingKey = pendingKey;

/** Clears the pending focus after the section has handled it. */
export function clearSettingFocus() {
  setPendingKey(null);
}

/** A view inside a section (Access: People, Roles, Invitations, Join rules) the search asked for. */
const [pendingView, setPendingView] = createSignal<string | null>(null, { name: 'server-settings:view' });

export function requestSettingView(view: string | null) {
  setPendingView(view);
}

export const requestedSettingView = pendingView;

export function clearSettingView() {
  setPendingView(null);
}
