import { resolveThemeTokens, themeDefinition, themeFrame, type ThemeValues } from './theme-model';
import { recipeTweakKeys, type RecipeTweakKey } from './theme-tweaks';
import { frameChoice, type Finish, type ThemeColors, type ThemeRecipe, type ThemeVariant } from './theme-roles';

export type PortableTheme = ThemeRecipe & { type: 'vesta-theme'; formatVersion: 2; name: string };

const roles = {
  frame: 'canvas', paper: 'surface', ink: 'text', accent: 'accent',
} as const;

let probe: HTMLSpanElement | undefined;

/**
 * One hidden probe, kept in the document. Re-styling it only restyles itself; adding and removing
 * a fresh element under <body> on every read invalidated far more of the page.
 */
function themeProbe(): HTMLSpanElement {
  if (!probe?.isConnected) {
    probe = document.createElement('span');
    probe.hidden = true;
    probe.dataset.vestaThemeProbe = '';
    document.body.append(probe);
  }
  return probe;
}

/** Convert the current built-in or legacy base palette to the public v2 color roles. */
export function portableTheme(base: ThemeValues, name: string, fixedMode: boolean): PortableTheme {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Theme colors could not be exported.');
  const sample = themeProbe();
  sample.removeAttribute('style');
  sample.dataset.vestaAccent = themeDefinition(base.id).accentChroma.dark === 0 ? 'neutral' : 'hue';
  for (const [key, value] of Object.entries(resolveThemeTokens(base))) sample.style.setProperty(key, value);

  const read = (mode: 'light' | 'dark'): ThemeColors => {
    sample.dataset.vestaScheme = mode;
    return Object.fromEntries(Object.entries(roles).map(([role, property]) => {
      sample.style.color = 'var(--vesta-color-' + property + ')';
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = getComputedStyle(sample).color;
      context.fillRect(0, 0, 1, 1);
      const rgb = context.getImageData(0, 0, 1, 1).data.slice(0, 3);
      return [role, '#' + Array.from(rgb, (channel) => channel.toString(16).padStart(2, '0')).join('')];
    })) as unknown as ThemeColors;
  };

  const defaultMode = base.mode === 'light' ? 'light' : 'dark';
  const modes = fixedMode && base.mode !== 'system' ? defaultMode : 'both';
  const variant: ThemeVariant = { colors: read('light') };
  const definition = themeDefinition(base.id);
  return {
    type: 'vesta-theme', formatVersion: 2, name, modes, defaultMode,
    colors: read(modes === 'light' ? 'light' : 'dark'),
    ...(modes === 'both' ? { light: variant } : {}),
    finish: base.material as Finish,
    ...(definition.stylePack ? { stylePack: definition.stylePack } : {}),
    // What the built-in offers and a file can carry. A CSS theme declares nothing of its own.
    ...(fixedMode ? {} : { settings: definition.settings.filter((key): key is RecipeTweakKey => recipeTweakKeys.includes(key as RecipeTweakKey)) }),
    shape: {
      border: Math.min(base.borderWidth, 3),
      corners: definition.radius < 0.5 ? 'square' : definition.radius > 1 ? 'round' : 'soft',
      bevel: definition.bevel ?? (definition.shadows === 'crisp' ? 'flat' : 'soft'),
      // Written out in full: "auto" is the theme's own frame, which the file would not know.
      rail: frameChoice(themeFrame(base, definition)),
    },
    ...(base.material === 'frosted' && base.grain > 0 ? { roles: { 'frame-pattern': 'grain' } } : {}),
  };
}
