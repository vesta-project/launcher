const entities: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
const breakTag = /^<(?:br\s*\/?|\/(?:p|li|h\d))>$/i;

/**
 * A changelog as plain text for the update preview, which renders it as text (never HTML).
 * HTML is read once, left to right: tags drop out (block ends become line breaks) and each
 * entity decodes once, so text that spells a tag stays text.
 */
export function changelogPlainText(raw: string, format: string): string {
  if (format !== 'html') return raw.trim();
  let text = '';
  let index = 0;
  while (index < raw.length) {
    const char = raw[index]!;
    if (char === '<') {
      const end = raw.indexOf('>', index + 1);
      if (end > index + 1) {
        if (breakTag.test(raw.slice(index, end + 1))) text += '\n';
        index = end + 1;
        continue;
      }
    } else if (char === '&') {
      const end = raw.indexOf(';', index + 1);
      const entity = end > index ? entities[raw.slice(index, end + 1).toLowerCase()] : undefined;
      if (entity !== undefined) {
        text += entity;
        index = end + 1;
        continue;
      }
    }
    text += char;
    index += 1;
  }
  return text.replace(/\n{3,}/g, '\n\n').trim();
}
