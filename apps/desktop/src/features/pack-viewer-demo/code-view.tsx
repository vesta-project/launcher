// DEMO (VES-241): read-only code view with line numbers and light syntax highlighting for
// json/mcmeta, glsl/fsh/vsh, and .properties/.lang (OptiFine, CIT, legacy lang). Lines are
// virtualised and tokenised only when they scroll into view, so large files stay cheap.
import { For, Show, createMemo, createSignal } from 'solid-js';
import { SegmentedControl } from '@vesta/ui';
import { VirtualList } from '../../components/virtual-list';
import type { PackSession } from './api';
import { useLoaded } from './use-loaded';

export type CodeLanguage = 'json' | 'glsl' | 'properties' | 'plain';
type Token = [cls: string, text: string];

export const textLike = /\.(json|mcmeta|txt|lang|properties|vsh|fsh|glsl|json5|md|cfg|toml|jem|jpm)$/i;

export function languageFor(path: string): CodeLanguage {
  const ext = path.toLowerCase().split('.').at(-1) ?? '';
  if (['json', 'mcmeta', 'json5', 'jem', 'jpm'].includes(ext)) return 'json';
  if (['vsh', 'fsh', 'glsl'].includes(ext)) return 'glsl';
  if (['properties', 'lang', 'cfg'].includes(ext)) return 'properties';
  return 'plain';
}

const jsonRe = /("(?:[^"\\]|\\.)*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false|null)\b|([{}[\],:])/g;
const glslKeywords = 'if|else|for|while|do|return|break|continue|discard|struct|uniform|in|out|inout|attribute|varying|const|layout|precision|highp|mediump|lowp|flat|smooth|switch|case|default';
const glslTypes = 'void|bool|int|uint|float|double|[biud]?vec[234]|mat[234](?:x[234])?|sampler[123]D|samplerCube|sampler2DArray|sampler2DShadow|isampler2D|usampler2D';
const glslRe = new RegExp(
  `(//.*$)|(/\\*)|(^\\s*#.*$)|("(?:[^"\\\\]|\\\\.)*")|(\\b\\d+(?:\\.\\d*)?(?:[eE][+-]?\\d+)?[fFuU]?\\b|\\.\\d+\\b)|\\b(${glslKeywords})\\b|\\b(${glslTypes})\\b|(\\b[A-Za-z_]\\w*(?=\\s*\\())`,
  'g',
);

/** Splits a line into [class, text] runs. `comment` = the line starts inside a block comment. */
function tokenize(line: string, language: CodeLanguage, comment: boolean): Token[] {
  if (language === 'plain') return [['', line]];
  if (language === 'properties') {
    if (/^\s*[#!]/.test(line)) return [['com', line]];
    const at = line.search(/[=:]/);
    if (at < 0) return [['', line]];
    return [['key', line.slice(0, at)], ['punct', line[at]], ['str', line.slice(at + 1)]];
  }
  const out: Token[] = [];
  let rest = line;
  if (language === 'glsl' && comment) {
    const end = line.indexOf('*/');
    if (end < 0) return [['com', line]];
    out.push(['com', line.slice(0, end + 2)]);
    rest = line.slice(end + 2);
  }
  const re = language === 'json' ? jsonRe : glslRe;
  re.lastIndex = 0;
  let last = 0;
  for (let m = re.exec(rest); m; m = re.exec(rest)) {
    if (m.index > last) out.push(['', rest.slice(last, m.index)]);
    if (language === 'json') {
      if (m[1]) { out.push([m[2] ? 'key' : 'str', m[1]]); if (m[2]) out.push(['punct', m[2]]); }
      else out.push([m[3] ? 'num' : m[4] ? 'kw' : 'punct', m[0]]);
    } else if (m[2]) {
      // Block comment opening: runs to its close on this line, or to the end of the line.
      const end = rest.indexOf('*/', m.index + 2);
      const stop = end < 0 ? rest.length : end + 2;
      out.push(['com', rest.slice(m.index, stop)]);
      re.lastIndex = stop;
      last = stop;
      continue;
    } else {
      out.push([m[1] ? 'com' : m[3] ? 'pre' : m[4] ? 'str' : m[5] ? 'num' : m[6] ? 'kw' : m[7] ? 'type' : 'fn', m[0]]);
    }
    last = m.index + m[0].length;
    if (m[0].length === 0) re.lastIndex++;
  }
  if (last < rest.length) out.push(['', rest.slice(last)]);
  return out;
}

/** For glsl: whether each line starts inside a block comment (one cheap pass over the text). */
function commentStarts(lines: string[], language: CodeLanguage) {
  const starts = new Uint8Array(lines.length);
  if (language !== 'glsl') return starts;
  let inside = false;
  lines.forEach((line, i) => {
    starts[i] = inside ? 1 : 0;
    // Good enough for shaders: ignores /* inside strings and // comments.
    let at = 0;
    for (;;) {
      if (inside) { const end = line.indexOf('*/', at); if (end < 0) break; inside = false; at = end + 2; }
      else { const lineComment = line.indexOf('//', at); const open = line.indexOf('/*', at); if (open < 0 || (lineComment >= 0 && lineComment < open)) break; inside = true; at = open + 2; }
    }
  });
  return starts;
}

export function CodeBlock(props: { text: string; language: CodeLanguage; class?: string }) {
  const [scroller, setScroller] = createSignal<HTMLDivElement>();
  const lines = createMemo(() => props.text.split(/\r?\n/));
  const starts = createMemo(() => commentStarts(lines(), props.language));
  const rows = createMemo(() => lines().map((_, i) => i));
  const gutter = () => `${String(lines().length).length + 1}ch`;
  return (
    <div class={['pv-code pv-codeview', props.class]} ref={setScroller} style={{ '--pv-gutter-chars': gutter() }}>
      <VirtualList items={rows()} key={(i) => i} rowHeight={18} scrollElement={scroller()} overscan={20}>
        {(index) => (
          <div class="pv-code-line">
            <span class="pv-code-no">{index() + 1}</span>
            <span class="pv-code-text">
              <For each={tokenize(lines()[index()], props.language, starts()[index()] === 1)}>{(token) => (token[0] ? <span class={`pv-tok-${token[0]}`}>{token[1]}</span> : token[1])}</For>
            </span>
          </div>
        )}
      </VirtualList>
    </div>
  );
}

/** A pack text file in the code view; JSON can switch between pretty-printed and as written. */
export function TextView(props: { session: PackSession; path: string; size: number; class?: string }) {
  const [mode, setMode] = createSignal<'pretty' | 'raw'>('pretty', { name: 'pack-code:mode' });
  const language = () => languageFor(props.path);
  const text = useLoaded(
    () => (textLike.test(props.path) ? props.path : undefined),
    async (p) => {
      const raw = await props.session.text(p);
      let pretty: string | undefined;
      let error: string | undefined;
      if (languageFor(p) === 'json') {
        try { pretty = JSON.stringify(JSON.parse(raw), null, 2); } catch (e) { error = String(e); }
      }
      return { raw, pretty, error };
    },
    'pack-code:text',
  );
  const shown = () => {
    const t = text.value();
    if (!t) return '';
    const body = mode() === 'pretty' && t.pretty !== undefined ? t.pretty : t.raw;
    // 4 MB of text is plenty for a viewer; bigger files are cut rather than freezing the dialog.
    return body.length > 4_000_000 ? `${body.slice(0, 4_000_000)}\n… (cut at 4 MB)` : body;
  };
  return (
    <Show when={textLike.test(props.path)} fallback={<p class="pv-muted pv-pad">{(props.size / 1024).toFixed(1)} KB binary file. No preview in this demo.</p>}>
      <Show when={!text.error()} fallback={<p class="pv-error pv-pad">{text.error()}</p>}>
        <div class={['pv-code-wrap', props.class]}>
          <div class="pv-toolbar pv-code-bar">
            <span class="pv-muted">
              {language() === 'plain' ? 'Text' : language().toUpperCase()} · {shown().split('\n').length} lines
              <Show when={text.value()?.error}> · <span class="pv-error">Not valid JSON: {text.value()!.error}</span></Show>
            </span>
            <Show when={text.value()?.pretty !== undefined}>
              <SegmentedControl size="sm" value={mode()} onChange={(v) => setMode(v as 'pretty' | 'raw')}
                options={[{ value: 'pretty', label: 'Pretty' }, { value: 'raw', label: 'As written' }]} />
            </Show>
          </div>
          <CodeBlock text={shown()} language={language()} />
        </div>
      </Show>
    </Show>
  );
}
