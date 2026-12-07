import { NextResponse } from 'next/server';
import { getLiveLadderView } from '@/core/ladderStore';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const view = await getLiveLadderView();
    return NextResponse.json({ ok: true, ...view }, { status: 200 });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to load live ladder';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
