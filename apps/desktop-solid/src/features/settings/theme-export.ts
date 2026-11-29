import { resolveThemeTokens, themeDefinition, type ThemeValues } from './theme-model';
import type { Finish, ThemeColors, ThemeRecipe, ThemeVariant } from './theme-roles';

export type PortableTheme = ThemeRecipe & { type: 'vesta-theme'; formatVersion: 2; name: string };

const roles = {
  frame: 'canvas', paper: 'surface', ink: 'text', accent: 'accent',
} as const;

/** Convert the current built-in or legacy base palette to the public v2 color roles. */
export function portableTheme(base: ThemeValues, name: string, fixedMode: boolean): PortableTheme {
  const sample = document.createElement('span');
  sample.hidden = true;
  sample.dataset.vestaAccent = themeDefinition(base.id).accentChroma.dark === 0 ? 'neutral' : 'hue';
  for (const [key, value] of Object.entries(resolveThemeTokens(base))) sample.style.setProperty(key, value);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Theme colors could not be exported.');
  document.body.append(sample);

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

  try {
    const defaultMode = base.mode === 'light' ? 'light' : 'dark';
    const modes = fixedMode && base.mode !== 'system' ? defaultMode : 'both';
    const variant: ThemeVariant = { colors: read('light') };
    const definition = themeDefinition(base.id);
    return {
      type: 'vesta-theme', formatVersion: 2, name, modes, defaultMode,
      colors: read(modes === 'light' ? 'light' : 'dark'),
      ...(modes === 'both' ? { light: variant } : {}),
      finish: base.material as Finish,
      shape: {
        border: Math.min(base.borderWidth, 3),
        corners: definition.radius < 0.5 ? 'square' : definition.radius > 1 ? 'round' : 'soft',
        bevel: definition.shadows === 'crisp' ? 'flat' : 'soft',
        rail: definition.seeThrough ? 'transparent' : 'solid',
      },
      ...(base.material === 'frosted' && base.grain > 0 ? { roles: { 'frame-pattern': 'grain' } } : {}),
    };
  } finally {
    sample.remove();
  }
}
