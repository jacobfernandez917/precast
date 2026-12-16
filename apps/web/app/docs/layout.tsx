import type { ReactNode } from 'react';
import { projectBrief } from '@precast/shared';
import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import { RootProvider } from 'fumadocs-ui/provider/next';
import { docsSource } from './source';

export default function DocumentationLayout({ children }: { children: ReactNode }) {
  const title = projectBrief?.title ?? 'Precast';
  return (
    <RootProvider theme={{ enabled: false }} search={{ options: { api: '/api/docs/search' } }}>
      <DocsLayout
        tree={docsSource.getPageTree()}
        nav={{ title, url: '/' }}
        themeSwitch={{ enabled: false }}
      >
        {children}
      </DocsLayout>
    </RootProvider>
  );
}
