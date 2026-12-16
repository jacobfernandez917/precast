import { loader } from 'fumadocs-core/source';
import { defineDocs } from 'fumadocs-mdx/macro';
import { z } from 'zod/v4';

const docs = defineDocs({
  dir: 'content/docs',
  docs: {
    async: false,
    schema: z.object({ title: z.string(), description: z.string().optional() }),
  },
  meta: {
    schema: z.object({ title: z.string().optional(), pages: z.array(z.string()).optional() }),
  },
});

export const docsSource = loader(docs.toFumadocsSource(), { baseUrl: '/docs' });
