'use client';

import { Button } from '@astryxdesign/core/Button';
import { Heading } from '@astryxdesign/core/Heading';
import { Text } from '@astryxdesign/core/Text';
import { AccountBar } from './AccountBar';
import { AssistantHome } from './AssistantHome';
import { authClient } from './lib/auth-client';

/**
 * Sign-in comes first: the chat is shown only to a signed-in person. The route
 * enforces the same rule (401 without a session); this is the page's half.
 */
export function HomeChat() {
  const { data, isPending } = authClient.useSession();

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-3">
        <Heading level={1}>Precast</Heading>
        {data && <AccountBar email={data.user.email} />}
      </header>
      {isPending ? (
        <div className="flex flex-1 items-center justify-center" role="status">
          <Text type="supporting">Checking whether you are signed in…</Text>
        </div>
      ) : data ? (
        <AssistantHome key={data.user.id} userId={data.user.id} name={data.user.name} />
      ) : (
        <section className="mx-auto flex max-w-sm flex-1 flex-col items-center justify-center gap-3 text-center">
          <Heading level={2}>Sign in to chat with your agent</Heading>
          <Text type="supporting">
            Your conversations are kept with your account, so the agent remembers you on any device
            you sign in from.
          </Text>
          <div>
            <Button label="Sign in" variant="primary" href="/sign-in" />
          </div>
        </section>
      )}
    </>
  );
}
