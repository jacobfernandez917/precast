import Link from 'next/link';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { HomeChat } from './HomeChat';
import { projectBrief } from '@precast/shared';
import { PrdWorkspace } from './PrdWorkspace';

export default function Home() {
  if (projectBrief)
    return (
      <main className="mx-auto flex min-h-dvh max-w-6xl flex-col gap-6 p-6 lg:p-10">
        <header className="flex flex-col gap-2">
          <Heading level={1}>{projectBrief.title}</Heading>
          <Text type="supporting">{projectBrief.mission}</Text>
          <Link href="/docs" className="self-start text-sm underline underline-offset-4">
            Documentation
          </Link>
        </header>
        <PrdWorkspace brief={projectBrief} />
      </main>
    );
  return (
    <main className="mx-auto flex h-dvh min-h-0 w-full max-w-[100rem] flex-col px-3 py-3 sm:px-5 sm:py-4">
      <HomeChat />
    </main>
  );
}
