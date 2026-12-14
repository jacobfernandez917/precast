'use client';

import { Button } from '@astryxdesign/core/Button';
import { Text } from '@astryxdesign/core/Text';
import { authClient } from './lib/auth-client';

/** Who is signed in, with sign-out. */
export function AccountBar({ email, compact = false }: { email: string; compact?: boolean }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 break-words">
      <Text type="supporting" className={compact ? 'sr-only sm:not-sr-only' : undefined}>
        Signed in as {email}
      </Text>
      <Button label="Sign out" variant="ghost" onClick={() => void authClient.signOut()} />
    </div>
  );
}
