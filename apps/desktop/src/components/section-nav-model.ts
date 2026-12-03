// Pure layout rules for the narrow section bar (section-nav.tsx).

/**
 * Which sections show in the row: every one when they fit, else the leading ones that fit
 * beside the More button, plus the current one wherever it is. Order is kept.
 */
export function prioritySplit(widths: readonly number[], gap: number, more: number, available: number, current: number): boolean[] {
  const slack = 0.5;
  const all = widths.reduce((sum, width) => sum + width, 0) + gap * Math.max(widths.length - 1, 0);
  if (all <= available + slack) return widths.map(() => true);
  const shown = widths.map((_, index) => index === current);
  let used = more + (current >= 0 ? widths[current]! + gap : 0);
  for (let index = 0; index < widths.length; index++) {
    if (index === current) continue;
    if (used + widths[index]! + gap > available + slack) break;
    shown[index] = true;
    used += widths[index]! + gap;
  }
  return shown;
}
