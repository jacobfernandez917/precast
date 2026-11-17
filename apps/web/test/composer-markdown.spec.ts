import { describe, expect, it } from 'vitest';
import { composerDocumentToMarkdown, type ComposerNode } from '../app/lib/composer-markdown';

function document(...content: ComposerNode[]): ComposerNode {
  return { type: 'doc', content };
}

describe('Tiptap composer Markdown serialization', () => {
  it('preserves rich inline meaning without sending HTML', () => {
    const result = composerDocumentToMarkdown(
      document({
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Literal #tag and <script>. ' },
          { type: 'text', text: ' important ', marks: [{ type: 'italic' }, { type: 'bold' }] },
          { type: 'hardBreak' },
          { type: 'text', text: 'Use `ticks`', marks: [{ type: 'code' }] },
        ],
      }),
    );

    expect(result).toBe('Literal \\#tag and \\<script\\>.  **_important_**  \n``Use `ticks```');
    expect(result).not.toContain('<strong>');
  });

  it('serializes ordered, bulleted, and nested list structure', () => {
    const result = composerDocumentToMarkdown(
      document({
        type: 'orderedList',
        attrs: { start: 3 },
        content: [
          {
            type: 'listItem',
            content: [
              { type: 'paragraph', content: [{ type: 'text', text: 'First' }] },
              {
                type: 'bulletList',
                content: [
                  {
                    type: 'listItem',
                    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Nested' }] }],
                  },
                ],
              },
            ],
          },
          {
            type: 'listItem',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Second' }] }],
          },
        ],
      }),
    );

    expect(result).toBe('3. First\n  - Nested\n4. Second');
  });

  it('handles pasted StarterKit blocks and safe link syntax', () => {
    const result = composerDocumentToMarkdown(
      document(
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Plan' }] },
        {
          type: 'blockquote',
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: 'Read this',
                  marks: [{ type: 'link', attrs: { href: 'https://example.com/a_(b)' } }],
                },
              ],
            },
          ],
        },
        {
          type: 'codeBlock',
          attrs: { language: 'ts<script>' },
          content: [{ type: 'text', text: 'const x = 1;' }],
        },
      ),
    );

    expect(result).toBe(
      '## Plan\n\n> [Read this](https://example.com/a_\\(b\\))\n\n```tsscript\nconst x = 1;\n```',
    );
  });

  it('escapes paragraph prefixes that would otherwise change meaning', () => {
    expect(
      composerDocumentToMarkdown(
        document(
          { type: 'paragraph', content: [{ type: 'text', text: '- not a list' }] },
          { type: 'paragraph', content: [{ type: 'text', text: '1. not ordered' }] },
        ),
      ),
    ).toBe('\\- not a list\n\n1\\. not ordered');
  });

  it('returns an empty string for an empty editor document', () => {
    expect(composerDocumentToMarkdown(document({ type: 'paragraph' }))).toBe('');
  });
});
