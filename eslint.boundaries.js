import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Architectural import rules (CLAUDE.md §4.1), checked by ESLint instead of trusted:
 *
 * - `workspace`: an app never imports another app, and a package never imports an app. Apps meet
 *   over A2A; shared code lives in packages/*.
 * - `client-server`: a `'use client'` module never imports a server-only module (secrets, tokens,
 *   the A2A client, the database). Type-only imports are erased at build time, so they are allowed.
 *   Only direct imports are checked.
 */
const ROOT = dirname(fileURLToPath(import.meta.url));
const APP_PACKAGES = /^@precast\/(web|agents)(\/|$)/;

/** `apps/web`, `packages/shared`, … for a path inside the repo, else null. */
function workspaceOf(file) {
  const parts = relative(ROOT, file).split(sep);
  return (parts[0] === 'apps' || parts[0] === 'packages') && parts[1]
    ? `${parts[0]}/${parts[1]}`
    : null;
}

const SERVER_ONLY = [
  /^node:/,
  /^(pg|pino|kysely|better-auth)$/,
  /^next\/(headers|server)$/,
  /(^|\/)lib\/(a2a-client|agent-context|agentbase-auth|agentbase-discovery|auth|deployment-environment|logger|prd-records|rate-limit)(\.ts)?$/,
];

function sources(visit) {
  const of = (node) => node.source && visit(node, node.source.value);
  return {
    ImportDeclaration: of,
    ExportNamedDeclaration: of,
    ExportAllDeclaration: of,
    ImportExpression: (node) => node.source.type === 'Literal' && visit(node, node.source.value),
  };
}

const typeOnly = (node) =>
  node.importKind === 'type' ||
  node.exportKind === 'type' ||
  (node.specifiers?.length > 0 &&
    node.specifiers.every((s) => s.importKind === 'type' || s.exportKind === 'type'));

export default {
  rules: {
    workspace: {
      meta: {
        type: 'problem',
        messages: {
          app: '{{from}} imports {{to}}. Apps never import each other or get imported by packages: share code through packages/*, and talk to the agents over A2A.',
        },
        schema: [],
      },
      create(context) {
        const from = workspaceOf(context.filename);
        if (!from) return {};
        return sources((node, source) => {
          if (typeof source !== 'string') return;
          let to = null;
          if (APP_PACKAGES.test(source)) to = `apps/${APP_PACKAGES.exec(source)[1]}`;
          else if (source.startsWith('.'))
            to = workspaceOf(resolve(dirname(context.filename), source));
          if (to?.startsWith('apps/') && to !== from) {
            context.report({ node, messageId: 'app', data: { from, to } });
          }
        });
      },
    },
    'client-server': {
      meta: {
        type: 'problem',
        messages: {
          server:
            "'{{source}}' is server-only and this is a 'use client' module. Call it from a route handler or a server component, or import only its types (`import type`).",
        },
        schema: [],
      },
      create(context) {
        const client = context.sourceCode.ast.body.some(
          (n) => n.type === 'ExpressionStatement' && n.directive === 'use client',
        );
        if (!client) return {};
        return sources((node, source) => {
          if (typeof source !== 'string' || typeOnly(node)) return;
          if (SERVER_ONLY.some((re) => re.test(source))) {
            context.report({ node, messageId: 'server', data: { source } });
          }
        });
      },
    },
  },
};
