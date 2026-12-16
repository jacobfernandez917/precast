import { createFromSource } from 'fumadocs-core/search/server';
import { docsSource } from '../../../docs/source';

export const { GET } = createFromSource(docsSource);
