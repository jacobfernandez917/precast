import { NextResponse } from 'next/server';
import { signInStatus } from '../../lib/auth';

export const dynamic = 'force-dynamic';

export function GET() {
  const ready = signInStatus() === 'ready';
  return NextResponse.json({ ready }, { status: ready ? 200 : 503 });
}
