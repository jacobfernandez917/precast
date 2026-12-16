import { headers } from 'next/headers';
import Image from 'next/image';
import { redirect } from 'next/navigation';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { configuredSocialSignIns, getSignedInUser, signInStatus } from '../lib/auth';
import { SignInForm } from './SignInForm';

export const dynamic = 'force-dynamic';

export default async function SignInPage() {
  const status = signInStatus();
  const canSignIn = status === 'ready' || status === 'starting';
  if (canSignIn && (await getSignedInUser(await headers()))) redirect('/');

  return (
    <main className="grid min-h-dvh lg:grid-cols-2">
      <div className="flex min-w-0 flex-col px-6 py-7 sm:px-10 lg:px-12">
        <Text weight="semibold">Precast</Text>
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-10">
          {canSignIn ? (
            <SignInForm socialProviders={configuredSocialSignIns()} />
          ) : (
            <div className="flex flex-col gap-2">
              <Heading level={1}>Sign-in is not set up yet</Heading>
              <Text type="supporting">
                This server cannot sign anyone in until its setup is finished. If this is your
                project, say “show it to me” in Claude Code and it will finish the setup.
              </Text>
            </div>
          )}
        </div>
      </div>
      <div className="relative hidden bg-surface lg:block" aria-hidden="true">
        <Image
          src="/sign-in-placeholder.webp"
          alt=""
          fill
          sizes="50vw"
          unoptimized
          className="object-cover"
        />
      </div>
    </main>
  );
}
