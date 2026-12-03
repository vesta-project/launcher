import { readFile, writeFile } from 'node:fs/promises';

const marker = "[data-vesta-theme-example='windows-2000']";

/** Convert our trusted fixture to document scope, not an untrusted-CSS sanitizer. */
function documentScope(css) {
  if (!css.includes(marker)) throw new Error('Classic fixture scope has changed.');
  return css.replace(/\r\n?/g, '\n').replaceAll(marker, ':root');
}

/** Move the classic palette and geometry to v2 fields. Keep exact classic part styling. */
export function classicAuthorTheme(css) {
  const roles = {
    well: '#fff', raised: '#d4d0c8', 'raised-hover': '#dfdfdf', card: '#d4d0c8',
    track: '#d4d0c8', thumb: '#d4d0c8', hover: '#d4d0c8', placeholder: '#c0c0c0',
    selected: '#eae8e4', 'selected-ink': '#000', 'selected-border': 'transparent',
    line: '#808080', 'line-strong': '#808080', 'board-edge': '#808080 #fff #fff #808080',
    'ink-muted': '#333', 'ink-faint': '#555', 'rail-ink': '#333', 'frame-ink': '#000',
    'accent-hover': '#153b8a', 'accent-ink': '#0a246a', 'on-accent': '#fff', focus: '#000',
    overlay: '#d4d0c8', tooltip: '#ffffe1', danger: '#a00000', 'danger-ink': '#a00000',
    'on-danger': '#fff', success: '#145214', 'success-ink': '#145214', warning: '#654500',
    'warning-ink': '#654500', 'info-ink': '#0a246a', 'frame-pattern': 'none', 'art-backdrop': 'off',
  };
  const represented = new Set([
    'color-scheme', '--vesta-font-sans', '--vesta-theme-background', '--vesta-theme-grain-opacity',
    '--vesta-theme-overlay-blur', '--vesta-border-width', '--vesta-board-edge-width',
    '--vesta-art-backdrop-opacity', '--vesta-color-frame', '--vesta-color-chrome',
    '--vesta-color-panel', '--vesta-color-surface', '--vesta-color-surface-raised',
    '--vesta-color-surface-sunken', '--vesta-color-fill', '--vesta-color-fill-hover',
    '--vesta-color-text', '--vesta-color-text-muted', '--vesta-color-text-subtle',
    '--vesta-color-border', '--vesta-color-border-strong', '--vesta-color-accent',
    '--vesta-color-accent-hover', '--vesta-color-accent-text', '--vesta-color-accent-border',
    '--vesta-color-on-accent', '--vesta-color-focus', '--vesta-color-overlay', '--vesta-color-overlay-text',
    '--vesta-color-tooltip', '--vesta-color-tooltip-text', '--vesta-color-danger',
    '--vesta-color-danger-text', '--vesta-color-danger-border', '--vesta-color-on-danger',
    '--vesta-color-success', '--vesta-color-success-text', '--vesta-color-warning',
    '--vesta-color-warning-text', '--vesta-color-info-text', '--vesta-color-placeholder',
    '--vesta-color-board-edge', '--vesta-color-selected', '--vesta-color-selected-text',
    '--vesta-color-selected-border',
  ]);
  const scoped = documentScope(css).replace(/^\s*\/\*[\s\S]*?\*\/\s*/, '');
  const v2Css = scoped.replace(/(:root \{\n)([\s\S]*?)(\n  \})/, (_, open, root, close) => {
    const declarations = root.split('\n').filter((line) => {
      const property = line.trimStart().split(':', 1)[0];
      return !represented.has(property) && !property.startsWith('--vesta-radius-');
    }).join('\n').replaceAll(/\n    \/\*[\s\S]*?\*\/\n/g, '\n').replaceAll(/\n{3,}/g, '\n\n').trim();
    return `${open}    --vesta-frame-gutter: #d4d0c8;
    --vesta-color-fill-hover: var(--vesta-color-raised-hover);
    --vesta-color-on-warning: oklch(0.24 0.05 80);
    --vesta-color-on-success: oklch(0.99 0 0);
    ${declarations}${close}`;
  }).replace(
    "  :root :where([data-vesta='titlebar'], [data-vesta='rail']) {\n    background: #d4d0c8;\n    color: #000;",
    "  :root :where([data-vesta='titlebar'], [data-vesta='rail']) {\n"
      + '    --vesta-color-text: var(--vesta-color-ink);\n'
      + '    --vesta-color-text-muted: var(--vesta-color-ink-muted);\n'
      + '    --vesta-color-text-subtle: var(--vesta-color-ink-faint);\n'
      + '    color: var(--vesta-color-text);',
  );
  return {
    type: 'vesta-theme',
    formatVersion: 2,
    name: 'Windows 2000',
    modes: 'light',
    colors: { frame: '#d4d0c8', paper: '#d4d0c8', ink: '#000', accent: '#0a246a' },
    shape: { corners: 'square', bevel: 'classic', rail: 'content' },
    finish: 'flat',
    roles,
    fonts: { ui: 'tahoma' },
    css: v2Css,
  };
}

/**
 * The plain stylesheet form authors are expected to write: a `@vesta-theme` header comment,
 * then ordinary CSS. Only the settings that differ from the defaults are listed.
 */
export function classicStylesheet(css) {
  const base = { mode: 'light', material: 'flat', translucency: 0, grain: 0, gradient: false };
  return [
    '/* @vesta-theme',
    ' * name: Windows 2000',
    ' * contract: 1',
    ` * base: ${JSON.stringify(base)}`,
    ' */',
    // The fixture's own note describes the workbench story, not this file.
    documentScope(css).replace(/^\s*\/\*[\s\S]*?\*\/\s*/, '').trim(),
    '',
  ].join('\n');
}

if (import.meta.main) {
  const fixture = await readFile(new URL('../src/styles/themes/windows-2000.css', import.meta.url), 'utf8');
  await writeFile(new URL('../examples/windows-2000.vestatheme', import.meta.url), `${JSON.stringify(classicAuthorTheme(fixture), null, 2)}\n`);
  await writeFile(new URL('../examples/windows-2000.css', import.meta.url), classicStylesheet(fixture));
}
