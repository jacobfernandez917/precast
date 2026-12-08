import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * WEB-051: two CLAUDE.md §4.0/§4.1 rules, checked instead of trusted.
 *
 * 1. No literal colours outside `app/theme/`. A hex or `rgb()` value looks right in one APC
 *    theme and wrong in the other six, and ignores dark mode; components use semantic roles.
 * 2. Copy a person can read has no placeholder text (`TODO`, `FIXME`, lorem ipsum) and no
 *    environment-variable names: the UI talks about what something does, never how it is
 *    configured.
 *
 * Both read the TypeScript syntax tree, so comments (where variable names belong) never count.
 */
const APP = fileURLToPath(new URL('../app', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const LITERAL_COLOUR = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch)\(/;
const PLACEHOLDER = /\b(?:TODO|FIXME|XXX)\b|lorem ipsum/i;
const COPY_ATTRIBUTES = new Set([
  'label',
  'title',
  'placeholder',
  'aria-label',
  'alt',
  'description',
  'text',
  'heading',
  'emptyText',
]);
const ENV_NAMES = [
  ...new Set(
    [...readFileSync(join(REPO_ROOT, '.env.example'), 'utf8').matchAll(/^#? ?([A-Z][A-Z0-9_]+)=/gm)]
      .map((m) => m[1])
      .filter((name): name is string => Boolean(name)),
  ),
];
const ENV_NAME = new RegExp(`\\b(?:${ENV_NAMES.join('|')})\\b`);

function files(dir: string, ext: RegExp, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) files(full, ext, acc);
    else if (ext.test(name)) acc.push(full);
  }
  return acc;
}

/** Every string and JSX text in a file, with whether a person reads it on screen. */
function strings(file: string): Array<{ text: string; copy: boolean }> {
  const src = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const out: Array<{ text: string; copy: boolean }> = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node)) {
      if (node.text.trim()) out.push({ text: node.text, copy: true });
    } else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      const parent = node.parent;
      const attr =
        parent && ts.isJsxAttribute(parent)
          ? parent
          : parent?.parent && ts.isJsxAttribute(parent.parent)
            ? parent.parent
            : null;
      const copy =
        (attr !== null && COPY_ATTRIBUTES.has(attr.name.getText(src))) ||
        (parent !== undefined && ts.isJsxExpression(parent) && ts.isJsxElement(parent.parent));
      out.push({ text: node.text, copy });
    } else if (ts.isTemplateExpression(node)) {
      out.push({ text: node.head.text, copy: false });
      for (const span of node.templateSpans) out.push({ text: span.literal.text, copy: false });
    }
    ts.forEachChild(node, visit);
  };
  visit(src);
  return out;
}

const sources = files(APP, /\.(ts|tsx)$/).filter((f) => !relative(APP, f).startsWith('theme'));
const stylesheets = files(APP, /\.css$/).filter((f) => !relative(APP, f).startsWith('theme'));

describe('UI rules', () => {
  it('finds the web app source to check', () => {
    expect(sources.length).toBeGreaterThan(10);
    expect(ENV_NAMES).toContain('DATABASE_URL');
  });

  it('writes no literal colour outside app/theme/', () => {
    const hits: string[] = [];
    for (const file of sources) {
      for (const { text } of strings(file)) {
        if (LITERAL_COLOUR.test(text)) hits.push(`${relative(APP, file)}: "${text.trim()}"`);
      }
    }
    for (const file of stylesheets) {
      const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const line of css.split('\n')) {
        if (LITERAL_COLOUR.test(line)) hits.push(`${relative(APP, file)}: ${line.trim()}`);
      }
    }
    expect(hits, 'use a semantic colour role (bg-surface, text-primary, …) instead').toEqual([]);
  });

  it('shows no placeholder text or environment-variable names in UI copy', () => {
    const hits: string[] = [];
    for (const file of sources.filter((f) => f.endsWith('.tsx'))) {
      for (const { text, copy } of strings(file)) {
        if (copy && (PLACEHOLDER.test(text) || ENV_NAME.test(text))) {
          hits.push(`${relative(APP, file)}: "${text.trim()}"`);
        }
      }
    }
    expect(hits, 'UI copy says what something does, never how it is configured').toEqual([]);
  });
});
