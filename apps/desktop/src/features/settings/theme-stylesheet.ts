export function createThemeStylesheet(): HTMLStyleElement {
  const style = document.createElement('style');
  // Tauri adds a nonce to the packaged cascade stylesheet. WebKit requires
  // that nonce on runtime styles too. The nonce property exposes its value.
  const nonce = document.head.querySelector<HTMLStyleElement>('style[data-vesta-theme-cascade]')?.nonce;
  if (nonce) style.nonce = nonce;
  return style;
}
