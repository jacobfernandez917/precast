/**
 * The chat route accepts text, while Tiptap stores a ProseMirror document.
 * Keep that boundary explicit: serialize the editor's supported rich-text
 * structure to Markdown so formatting reaches the agent without sending HTML.
 */
interface ComposerMark {
  type?: string | undefined;
  attrs?: Record<string, unknown> | undefined;
}

/** Tiptap's `getJSON()` shape, which leaves absent fields as `undefined`. */
export interface ComposerNode {
  type?: string | undefined;
  text?: string | undefined;
  attrs?: Record<string, unknown> | undefined;
  marks?: readonly ComposerMark[] | undefined;
  content?: readonly ComposerNode[] | undefined;
}

// `~` opens a fence or strikethrough and `&` an entity (`&amp;`), so both are escaped too.
const MARKDOWN_PUNCTUATION = /([\\`*_[\]{}#+><|~&])/g;

function escapeMarkdownText(value: string): string {
  return value.replace(MARKDOWN_PUNCTUATION, '\\$1');
}

function safeLinkDestination(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const destination = value.trim();
  // eslint-disable-next-line no-control-regex -- controls can disguise a URL destination
  if (!destination || /[\u0000-\u001f\u007f\s]/.test(destination)) return null;
  return destination.replaceAll('(', '\\(').replaceAll(')', '\\)');
}

function wrapMark(value: string, marker: string): string {
  const match = value.match(/^(\s*)([\s\S]*?)(\s*)$/);
  if (!match?.[2]) return value;
  return `${match[1]}${marker}${match[2]}${marker}${match[3]}`;
}

function serializeText(node: ComposerNode): string {
  const source = node.text ?? '';
  const marks = new Map((node.marks ?? []).map((mark) => [mark.type, mark]));

  if (marks.has('code')) {
    const longestFence = Math.max(
      0,
      ...[...source.matchAll(/`+/g)].map((match) => match[0].length),
    );
    const fence = '`'.repeat(longestFence + 1);
    return `${fence}${source}${fence}`;
  }
  let value = escapeMarkdownText(source);
  if (marks.has('italic')) value = wrapMark(value, '_');
  if (marks.has('bold')) value = wrapMark(value, '**');
  if (marks.has('strike')) value = wrapMark(value, '~~');

  const href = safeLinkDestination(marks.get('link')?.attrs?.href);
  if (href) value = `[${value}](${href})`;
  return value;
}

function serializeInline(nodes: readonly ComposerNode[] = []): string {
  return nodes.reduce((value, node) => {
    if (node.type === 'text') return value + serializeText(node);
    if (node.type === 'hardBreak') return `${value.trimEnd()}  \n`;
    return value + serializeInline(node.content);
  }, '');
}

function indentContinuation(value: string, indentation: string): string {
  return value
    .split('\n')
    .map((line, index) => (index === 0 ? line : `${indentation}${line}`))
    .join('\n');
}

function serializeList(node: ComposerNode, depth: number): string {
  const ordered = node.type === 'orderedList';
  const configuredStart = Number(node.attrs?.start);
  const start = Number.isSafeInteger(configuredStart) && configuredStart > 0 ? configuredStart : 1;
  const indentation = '  '.repeat(depth);

  return (node.content ?? [])
    .filter((item) => item.type === 'listItem')
    .map((item, index) => {
      const prefix = ordered ? `${start + index}. ` : '- ';
      const blocks = item.content ?? [];
      const firstParagraph = blocks.findIndex((block) => block.type === 'paragraph');
      const lines: string[] = [];

      blocks.forEach((block, blockIndex) => {
        if (block.type === 'bulletList' || block.type === 'orderedList') {
          lines.push(serializeList(block, depth + 1));
          return;
        }

        const text = serializeBlock(block, depth + 1);
        if (blockIndex === firstParagraph) {
          lines.push(`${indentation}${prefix}${indentContinuation(text, `${indentation}  `)}`);
        } else if (text) {
          lines.push(`${indentation}  ${indentContinuation(text, `${indentation}  `)}`);
        }
      });

      return lines.join('\n');
    })
    .join('\n');
}

function serializeBlock(node: ComposerNode, depth = 0): string {
  switch (node.type) {
    case 'paragraph': {
      const value = serializeInline(node.content);
      return value.replace(
        // A list marker (`- `, `+ `, `1. `, `1) `) or a `---` rule would stop being text.
        /^(\s*)(?:(\d+)([.)])(?=\s|$)|([-+])(?=[\s-]|$))/,
        (
          _match,
          whitespace: string,
          number: string | undefined,
          delimiter: string | undefined,
          bullet: string | undefined,
        ) => (number ? `${whitespace}${number}\\${delimiter}` : `${whitespace}\\${bullet}`),
      );
    }
    case 'heading': {
      const configuredLevel = Number(node.attrs?.level);
      const level = Math.min(
        6,
        Math.max(1, Number.isSafeInteger(configuredLevel) ? configuredLevel : 1),
      );
      return `${'#'.repeat(level)} ${serializeInline(node.content)}`;
    }
    case 'bulletList':
    case 'orderedList':
      return serializeList(node, depth);
    case 'blockquote':
      return serializeBlocks(node.content)
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n');
    case 'codeBlock': {
      const language =
        typeof node.attrs?.language === 'string' ? node.attrs.language.replace(/[^\w+-]/g, '') : '';
      const code = (node.content ?? []).map((child) => child.text ?? '').join('');
      const fence = code.includes('```') ? '````' : '```';
      return `${fence}${language}\n${code}\n${fence}`;
    }
    case 'horizontalRule':
      return '---';
    default:
      return serializeBlocks(node.content);
  }
}

function serializeBlocks(nodes: readonly ComposerNode[] = []): string {
  return nodes
    .map((node) => serializeBlock(node))
    .filter(Boolean)
    .join('\n\n');
}

/** Serialize a Tiptap JSON document into the text sent through A2A. */
export function composerDocumentToMarkdown(document: ComposerNode): string {
  return serializeBlocks(document.content).trim();
}
