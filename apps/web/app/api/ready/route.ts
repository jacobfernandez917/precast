import { NextResponse } from 'next/server';
import { appOrigin } from '../../lib/app-origin';
import { signInStatus } from '../../lib/auth';

export const dynamic = 'force-dynamic';

export function GET() {
  const address = appOrigin();
  const status = address.origin === null ? address.reason : signInStatus();
  return status === 'ready'
    ? NextResponse.json({ ready: true })
    : NextResponse.json({ ready: false, reason: status }, { status: 503 });
}
