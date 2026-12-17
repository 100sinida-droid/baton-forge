/**
 * adf.js
 *
 * Jira Cloud REST v3 returns rich text (descriptions, comments) as Atlassian
 * Document Format. Baton needs plain text so it can be classified, quoted and
 * rendered in a UI Kit view, so this walks the document and collects the text.
 */

/** Flatten an ADF document (or a plain string) into readable text. */
export function adfToText(node, depth = 0) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map((child) => adfToText(child, depth)).join('');

  const parts = [];
  const walk = (current) => {
    if (!current || typeof current !== 'object') return;
    if (current.type === 'text' && typeof current.text === 'string') {
      parts.push(current.text);
    }
    if (current.type === 'mention') {
      parts.push(current.attrs?.text ? `@${current.attrs.text}` : '@someone');
    }
    if (current.type === 'hardBreak') parts.push('\n');
    if (current.type === 'inlineCard' && current.attrs?.url) parts.push(current.attrs.url);
    if (Array.isArray(current.content)) current.content.forEach(walk);
    if (
      ['paragraph', 'heading', 'listItem', 'codeBlock', 'blockquote', 'panel'].includes(
        current.type
      )
    ) {
      parts.push('\n');
    }
  };
  walk(node);
  return parts
    .join('')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Build the smallest ADF document that still looks like a document: one
 * paragraph per line. Used when Baton writes a handover brief back into Jira.
 */
export function textToAdf(text) {
  const paragraphs = String(text || '')
    .split('\n')
    .map((line) => line.trimEnd());
  const content = [];
  for (const line of paragraphs) {
    if (line.length === 0) continue;
    const heading = line.match(/^(#{1,3})\s+(.*)$/);
    if (heading) {
      content.push({
        type: 'heading',
        attrs: { level: Math.min(3, heading[1].length) + 1 },
        content: [{ type: 'text', text: heading[2] }]
      });
      continue;
    }
    content.push({
      type: 'paragraph',
      content: [{ type: 'text', text: line }]
    });
  }
  if (content.length === 0) {
    content.push({ type: 'paragraph', content: [{ type: 'text', text: '(empty)' }] });
  }
  return { type: 'doc', version: 1, content };
}
