import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * AGT-061: chat agents answer in prose. An agent constructed with a structured-output schema in
 * its default options answers EVERY turn, "Hey" included, with that object. Mastra's A2A server
 * sends it as a text part holding the JSON string (plus a data part), and both AgentBase Studio's
 * chat and this project's web app show the text part, so people see raw JSON with every field
 * null. Structured results go in a card (`show_card`) or come from a tool or workflow; a one-off
 * `agent.generate(…, { structuredOutput })` inside a tool is fine and is not checked here.
 */
const SRC = fileURLToPath(new URL('..', import.meta.url));
const DEFAULTS = new Set([
  'defaultOptions',
  'defaultGenerateOptionsLegacy',
  'defaultStreamOptionsLegacy',
]);
const FORCED_OUTPUT = new Set(['structuredOutput', 'output', 'experimental_output']);

function sources(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) sources(full, acc);
    else if (/\.tsx?$/.test(name) && !/\.(spec|test)\.tsx?$/.test(name)) acc.push(full);
  }
  return acc;
}

function propertyName(p: ts.ObjectLiteralElementLike, src: ts.SourceFile): string | null {
  return p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))
    ? p.name.getText(src).replace(/['"]/g, '')
    : null;
}

/** Every key named in a default-options value: an object literal, or what an arrow function returns. */
function forcedKeys(node: ts.Node, src: ts.SourceFile): string[] {
  const found: string[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isObjectLiteralExpression(n)) {
      for (const p of n.properties) {
        const name = propertyName(p, src);
        if (name && FORCED_OUTPUT.has(name)) found.push(name);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
  return found;
}

/** `new Agent({ defaultOptions: { structuredOutput … } })` and the legacy equivalents, per file. */
function forcedOutputIn(file: string, text = readFileSync(file, 'utf8')): string[] {
  const src = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const hits: string[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isNewExpression(node) &&
      /Agent$/.test(node.expression.getText(src)) &&
      node.arguments?.[0] &&
      ts.isObjectLiteralExpression(node.arguments[0])
    ) {
      for (const p of node.arguments[0].properties) {
        const name = propertyName(p, src);
        if (name && DEFAULTS.has(name)) {
          for (const key of forcedKeys(p, src)) {
            const { line } = src.getLineAndCharacterOfPosition(p.getStart(src));
            hits.push(`${relative(SRC, file)}:${line + 1} ${name}.${key}`);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(src);
  return hits;
}

describe('chat agents answer in prose', () => {
  it('no agent forces structured output on every reply', () => {
    const files = sources(SRC);
    expect(files.some((f) => f.endsWith('agents/example-agent.ts'))).toBe(true);
    const hits = files.flatMap((f) => forcedOutputIn(f));
    expect(
      hits,
      'answer in prose; put structured results in a show_card card or a tool (CLAUDE.md §4.1)',
    ).toEqual([]);
  });

  it('catches the shapes that do, and leaves a per-call schema inside a tool alone', () => {
    const check = (code: string) => forcedOutputIn(join(SRC, 'probe.ts'), code);
    expect(
      check(`new Agent({ id: 'a', defaultOptions: { structuredOutput: { schema } } });`),
    ).toEqual(['probe.ts:1 defaultOptions.structuredOutput']);
    expect(
      check(
        `new Agent({ defaultOptions: () => ({ maxSteps: 3, structuredOutput: { schema } }) });`,
      ),
    ).toEqual(['probe.ts:1 defaultOptions.structuredOutput']);
    expect(check(`new Agent({ defaultGenerateOptionsLegacy: { output: schema } });`)).toEqual([
      'probe.ts:1 defaultGenerateOptionsLegacy.output',
    ]);
    expect(check(`new Agent({ defaultOptions: { maxSteps: 5 } });`)).toEqual([]);
    expect(
      check(
        `const a = new Agent({ id: 'a' }); await a.generate(p, { structuredOutput: { schema } });`,
      ),
    ).toEqual([]);
  });
});
