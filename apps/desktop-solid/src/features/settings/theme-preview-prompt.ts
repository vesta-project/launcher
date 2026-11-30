import { t } from '../../localization';
import styles from './theme-preview-prompt.css?raw';

/** A non-modal toast on a fixed palette, outside the author theme's style scope. */
export function showThemePreviewPrompt(keep: () => void, undo: () => void) {
  const host = document.createElement('div');
  host.dataset.vestaThemePreviewPrompt = '';
  host.setAttribute('popover', 'manual');
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = styles;

  const title = document.createElement('strong');
  title.setAttribute('role', 'status');
  const countdown = document.createElement('span');
  const progress = document.createElement('progress');
  progress.max = 15000;
  progress.setAttribute('aria-hidden', 'true');

  const actions = document.createElement('div');
  for (const [label, action] of [[t('prefs.appearance.keep'), keep], [t('prefs.appearance.undo'), undo]] as const) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', action);
    actions.append(button);
  }

  shadow.append(style, title, countdown, progress, actions);
  document.body.append(host);
  host.showPopover?.();
  title.textContent = t('prefs.appearance.keep-theme');
  return {
    remove: () => host.remove(),
    update(remaining: number) {
      progress.value = remaining;
      const label = t('prefs.appearance.preview-seconds', { seconds: Math.ceil(remaining / 1000) });
      if (countdown.textContent !== label) countdown.textContent = label;
    },
  };
}
