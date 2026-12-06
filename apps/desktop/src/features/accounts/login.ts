import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { createSignal } from 'solid-js';
import { LoginSession, type AuthEvent, type LoginState } from './login-session';

const [loginState, setLoginState] = createSignal<LoginState>({ open: false, phase: 'starting' }, { name: 'accountLogin' });
/** Independent sessions share the native transport without publishing dialog state. */
export function createAccountLoginSession(publish: (state: LoginState) => void, complete: () => void) {
  return new LoginSession({
    listen: async (receive) => {
      if (!isTauri()) throw new Error('Microsoft sign-in is available in the desktop app.');
      return listen<AuthEvent>('vesta://auth', (event) => receive(event.payload));
    },
    start: (sessionOnly) => invoke('start_login', { sessionOnly }),
    cancel: () => invoke('cancel_login'),
    complete: () => {
      window.dispatchEvent(new Event('vesta:account-login-complete'));
      complete();
    },
  }, publish);
}
const session = createAccountLoginSession(setLoginState, () => {});

export { loginState };
let focusOrigin: HTMLElement | undefined;
export function startAccountLogin(sessionOnly = false) {
  if (!loginState().open && typeof document !== 'undefined') {
    focusOrigin = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
  }
  return session.start(sessionOnly);
}
export function restoreLoginFocus() {
  const target = focusOrigin?.isConnected && focusOrigin !== document.body ? focusOrigin
    : [...document.querySelectorAll<HTMLElement>('[data-vesta="profile-button"]')].find((button) => button.getBoundingClientRect().width > 0);
  target?.focus();
}
export const closeAccountLogin = () => session.close();
