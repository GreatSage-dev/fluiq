import { NextRequest, NextResponse } from 'next/server';
import { rollStrikeLadder } from '@/core/ladderStore';

export async function POST(req: NextRequest) {
  const expectedSecret = process.env.FLUIQ_KEEPER_SECRET;
  if (process.env.VERCEL && !expectedSecret) {
    return NextResponse.json(
      { ok: false, error: 'Keeper rolling is restricted to authorized operators' },
      { status: 403 },
    );
  }
  if (expectedSecret && req.headers.get('x-keeper-secret') !== expectedSecret) {
    return NextResponse.json({ ok: false, error: 'Unauthorized keeper request' }, { status: 401 });
  }

  let durationSec = 900;
  try {
    const body = await req.json();
    if (body?.durationSec !== undefined) {
      const parsed = Number(body.durationSec);
      if (!Number.isFinite(parsed) || parsed < 120 || parsed > 86_400) {
        return NextResponse.json({ ok: false, error: 'durationSec must be between 120 and 86400' }, { status: 422 });
      }
      durationSec = Math.floor(parsed);
    }
  } catch {
    // Empty POST body uses default 900s (15-minute) round
  }

  try {
    const { state, feed } = await rollStrikeLadder(durationSec);
    return NextResponse.json({ ok: true, state, spotUsd: feed.spotUsd }, { status: 200 });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to roll strike ladder';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
