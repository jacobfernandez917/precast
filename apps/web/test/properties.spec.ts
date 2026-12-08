import fc from 'fast-check';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { describe, expect, it } from 'vitest';
import { RETIRED_ENV, dropRetiredEnv } from '../../../scripts/retired-env.mjs';
import { PORT_RANGE, pickConsecutivePorts } from '../../../scripts/set-ports.mjs';
import { buildThreadId, sanitizeConversationId } from '../app/lib/agent-context';
import { composerDocumentToMarkdown, type ComposerNode } from '../app/lib/composer-markdown';

/**
 * WEB-055: properties over generated input, for the functions whose correctness everything
 * downstream leans on: the conversation id a browser sends, the Markdown the composer sends the
 * agent, the `.env` cleaner bootstrap runs, and the port picker.
 */

describe('sanitizeConversationId', () => {
  it('returns null or 1-64 safe characters, whatever the browser sends', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 200 }), (raw) => {
        const id = sanitizeConversationId(raw);
        if (id !== null) expect(id).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
      }),
    );
  });

  it('is idempotent and keeps an id that is already safe', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 200 }), (raw) => {
        const once = sanitizeConversationId(raw);
        expect(sanitizeConversationId(once)).toBe(once);
      }),
    );
    fc.assert(
      fc.property(fc.stringMatching(/^[A-Za-z0-9_-]{1,64}$/), (id) => {
        expect(sanitizeConversationId(id)).toBe(id);
      }),
    );
  });

  it('can never reach another account: the thread id keeps its resource prefix', () => {
    fc.assert(
      fc.property(fc.uuid(), fc.string({ maxLength: 200 }), (user, raw) => {
        const id = sanitizeConversationId(raw);
        fc.pre(id !== null);
        const thread = buildThreadId(`account-${user}`, id);
        expect(thread.startsWith(`account-${user}::`)).toBe(true);
        expect(thread.split('::')).toHaveLength(2);
      }),
    );
  });
});

type MdNode = { type: string; value?: string; children?: MdNode[] };

/** The text a Markdown reader sees, in order: text and inline code, nothing else. */
function textOf(node: MdNode): string {
  if (node.type === 'text' || node.type === 'inlineCode') return node.value ?? '';
  return (node.children ?? []).map(textOf).join('');
}

function nodeTypes(node: MdNode, out = new Set<string>()): Set<string> {
  out.add(node.type);
  node.children?.forEach((child) => nodeTypes(child, out));
  return out;
}

const paragraph = (content: ComposerNode[]): ComposerNode => ({
  type: 'doc',
  content: [{ type: 'paragraph', content }],
});
/** Printable text with every Markdown punctuation mark likely, and no line breaks. */
const inlineText = fc
  .array(
    fc.oneof(
      fc.constantFrom(...'\\`*_[]{}()#+-.!<>|~=:&;\'"'.split('')),
      fc.string({ unit: 'grapheme-ascii', minLength: 1, maxLength: 4 }),
    ),
    { minLength: 1, maxLength: 20 },
  )
  .map((parts) => parts.join('').replace(/[\r\n\t]/g, ' '))
  .filter((s) => s.trim().length > 0);
const word = fc.stringMatching(/^[A-Za-z0-9]{1,8}$/);

describe('composerDocumentToMarkdown', () => {
  it('a plain paragraph reads back as exactly the text that was typed', () => {
    fc.assert(
      fc.property(inlineText, (text) => {
        const markdown = composerDocumentToMarkdown(paragraph([{ type: 'text', text }]));
        expect(textOf(fromMarkdown(markdown))).toBe(text.trim());
      }),
      { numRuns: 300 },
    );
  });

  it.each(['-', '---', '- - -', '1.', '1) a', '&amp;', '~~~', '```', '* a', '> a', '# a', '| a |'])(
    'a paragraph of %j stays text, not Markdown structure',
    (text) => {
      const markdown = composerDocumentToMarkdown(paragraph([{ type: 'text', text }]));
      expect(textOf(fromMarkdown(markdown))).toBe(text);
    },
  );

  it('inline code reads back byte for byte, whatever backticks it holds', () => {
    fc.assert(
      fc.property(inlineText, (text) => {
        fc.pre(text.trim() === text && !/^`|`$/.test(text));
        const markdown = composerDocumentToMarkdown(
          paragraph([{ type: 'text', text, marks: [{ type: 'code' }] }]),
        );
        const tree = fromMarkdown(markdown);
        expect(tree.children[0]?.type).toBe('paragraph');
        expect(nodeTypes(tree).has('inlineCode')).toBe(true);
        expect(textOf(tree)).toBe(text);
      }),
      { numRuns: 300 },
    );
  });

  it('bold and italic words keep their text and their emphasis', () => {
    const segment = fc.record({
      text: word,
      marks: fc.subarray([{ type: 'bold' }, { type: 'italic' }]),
    });
    fc.assert(
      fc.property(fc.array(segment, { minLength: 1, maxLength: 6 }), (segments) => {
        const content = segments.flatMap((s, i) => [
          ...(i ? [{ type: 'text', text: ' ' }] : []),
          { type: 'text', text: s.text, marks: s.marks },
        ]);
        const tree = fromMarkdown(composerDocumentToMarkdown(paragraph(content)));
        expect(textOf(tree)).toBe(segments.map((s) => s.text).join(' '));
        const kinds = nodeTypes(tree);
        const marks = new Set(segments.flatMap((s) => s.marks.map((m) => m.type)));
        expect(kinds.has('strong')).toBe(marks.has('bold'));
        expect(kinds.has('emphasis')).toBe(marks.has('italic'));
      }),
      { numRuns: 300 },
    );
  });
});

const envName = fc.stringMatching(/^[A-Z][A-Z0-9_]{0,20}$/);
const envLine = fc.oneof(
  fc.tuple(envName, fc.string({ maxLength: 20 })).map(([k, v]) => `${k}=${v.replace(/\n/g, '')}`),
  fc.constantFrom(...RETIRED_ENV).map((k) => `${k}=old`),
  fc.constantFrom(...RETIRED_ENV).map((k) => `export ${k}=old`),
  fc.string({ maxLength: 30 }).map((c) => `# ${c.replace(/\n/g, '')}`),
  fc.constant(''),
);

describe('dropRetiredEnv', () => {
  it('removes every retired assignment and keeps every other line, in order', () => {
    fc.assert(
      fc.property(fc.array(envLine, { maxLength: 30 }), (lines) => {
        const { text, dropped } = dropRetiredEnv(lines.join('\n'));
        const retired = (line: string) =>
          RETIRED_ENV.some((k) => new RegExp(`^(export\\s+)?${k}=`).test(line));
        expect(text.split('\n')).toEqual(
          lines
            .filter((l) => !retired(l))
            .join('\n')
            .split('\n'),
        );
        expect(dropped).toEqual([
          ...new Set(lines.filter(retired).map((l) => l.replace(/^export\s+/, '').split('=')[0])),
        ]);
      }),
    );
  });

  it('is idempotent', () => {
    fc.assert(
      fc.property(fc.array(envLine, { maxLength: 30 }), (lines) => {
        const once = dropRetiredEnv(lines.join('\n')).text;
        expect(dropRetiredEnv(once)).toEqual({ text: once, dropped: [] });
      }),
    );
  });
});

describe('pickConsecutivePorts', () => {
  it('returns consecutive ports inside the range that skip Postgres and Redis', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 4 }), async (count) => {
        const ports = await pickConsecutivePorts(count);
        expect(ports).toHaveLength(count);
        ports.forEach((p, i) => {
          expect(p).toBe((ports[0] ?? 0) + i);
          expect(p).toBeGreaterThanOrEqual(PORT_RANGE.min);
          expect(p).toBeLessThanOrEqual(PORT_RANGE.max);
          expect([5432, 6379]).not.toContain(p);
        });
      }),
      { numRuns: 15 },
    );
  });
});
