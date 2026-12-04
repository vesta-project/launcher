import { t } from '../../localization';
import { clampContrast } from './theme-colors';
import { createThemeStylesheet } from './theme-stylesheet';
import styles from './theme-preview-prompt.css?raw';

/**
 * The theme's own colours, read where its styles cannot reach. They are checked against each other,
 * so a theme that hides its text cannot hide the way back. Unreadable ones leave the fixed palette.
 */
function themeColours(root: ShadowRoot): Record<string, string> {
  const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!context) return {};
  const probe = document.createElement('i');
  probe.hidden = true;
  root.append(probe);
  const read = (name: string) => {
    probe.style.color = '';
    probe.style.color = `color(from var(--vesta-color-${name}) srgb r g b / 1)`;
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = getComputedStyle(probe).color;
    context.fillRect(0, 0, 1, 1);
    return '#' + Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3), (channel) => channel.toString(16).padStart(2, '0')).join('');
  };
  const surface = read('overlay');
  const accent = read('accent');
  const onAccent = read('on-accent');
  const colours = {
    surface,
    ink: clampContrast(read('text'), 4.5, surface),
    muted: clampContrast(read('text-muted'), 4.5, surface),
    accent: clampContrast(accent, 3, surface),
    raised: read('surface-raised'),
  };
  probe.remove();
  return {
    ...colours,
    'raised-ink': clampContrast(colours.ink, 4.5, colours.raised),
    'on-accent': clampContrast(onAccent, 4.5, colours.accent),
  };
}

/** A non-modal toast in the theme's colours, outside the author theme's style scope. */
export function showThemePreviewPrompt(keep: () => void, undo: () => void) {
  const host = document.createElement('div');
  host.dataset.vestaThemePreviewPrompt = '';
  host.setAttribute('popover', 'manual');
  const shadow = host.attachShadow({ mode: 'open' });
  const style = createThemeStylesheet();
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
  for (const [name, colour] of Object.entries(themeColours(shadow))) host.style.setProperty(`--prompt-${name}`, colour, 'important');
  // Inside the page like a toast, but never pushed off the window by the theme.
  const frame = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--vesta-frame-inset'));
  host.style.setProperty('--prompt-margin', `${16 + Math.min(Math.max(frame || 0, 0), 32)}px`, 'important');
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
