import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

// Single-line truncation must clip only the inline axis. `overflow: hidden` also clips the
// block axis, and with our tight line heights (1.2 to 1.35) Segoe UI's descenders (g, p, y)
// sit just below the line box, so every ellipsis label lost the bottom of those letters.
// `overflow: clip visible` keeps the ellipsis and lets descenders paint. `clip` does not make a
// scroll container, so the rule also needs `min-inline-size: 0` to keep shrinking in flex and grid.

function cssFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : cssFiles(file);
    return entry.name.endsWith('.css') ? [file] : [];
  });
}

const rules = () => [...cssFiles('ui'), ...cssFiles('src'), ...cssFiles('workbench')].flatMap((absolute) => {
  const file = relative('.', absolute).replaceAll('\\', '/');
  const css = readFileSync(absolute, 'utf8');
  return [...css.matchAll(/\{([^{}]*)\}/g)].map((match) => ({
    at: `${file}:${css.slice(0, match.index).split('\n').length}`,
    body: match[1],
  }));
});

test('ellipsis text never clips descenders with overflow: hidden', () => {
  const violations = rules()
    .filter(({ body }) => /text-overflow:\s*ellipsis/.test(body) && !/line-clamp/.test(body))
    .filter(({ body }) => /(^|[\s;])overflow(-y)?:\s*(hidden|clip)\s*;/.test(body))
    .map(({ at }) => at);
  expect(violations).toEqual([]);
});

test('clip-only truncation can still shrink', () => {
  const violations = rules()
    .filter(({ body }) => /text-overflow:\s*ellipsis/.test(body) && /overflow:\s*clip visible/.test(body))
    .filter(({ body }) => !/min-(inline-size|width)\s*:/.test(body))
    .map(({ at }) => at);
  expect(violations).toEqual([]);
});
