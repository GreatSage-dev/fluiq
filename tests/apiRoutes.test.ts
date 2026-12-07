import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { POST as faucetPost } from '../src/app/api/faucet/route';
import { POST as rollPost } from '../src/app/api/keeper/roll/route';
import { POST as judgeTradePost } from '../src/app/api/judge/trade/route';

function jsonReq(url: string, payload: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

describe('Phase 1 API Route Trust-Boundary Validation', () => {
  it('1. POST /api/faucet rejects missing or malformed wallet pubkey with 422', async () => {
    const r1 = await faucetPost(jsonReq('http://localhost:3000/api/faucet', {}));
    assert.equal(r1.status, 422);
    const r2 = await faucetPost(jsonReq('http://localhost:3000/api/faucet', { wallet: 'not-a-solana-key' }));
    assert.equal(r2.status, 422);
  });

  it('2. POST /api/faucet rejects out-of-bounds drip amounts (>5000 or <=0) with 422', async () => {
    const validPk = 'EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV';
    const r1 = await faucetPost(jsonReq('http://localhost:3000/api/faucet', { wallet: validPk, amountUsd: -5 }));
    assert.equal(r1.status, 422);
    const r2 = await faucetPost(jsonReq('http://localhost:3000/api/faucet', { wallet: validPk, amountUsd: 99999 }));
    assert.equal(r2.status, 422);
  });

  it('3. POST /api/keeper/roll rejects sub-120s or >86400s durations with 422', async () => {
    const r1 = await rollPost(jsonReq('http://localhost:3000/api/keeper/roll', { durationSec: 15 }));
    assert.equal(r1.status, 422);
    const r2 = await rollPost(jsonReq('http://localhost:3000/api/keeper/roll', { durationSec: 999999 }));
    assert.equal(r2.status, 422);
  });

  it('4. POST /api/judge/trade rejects invalid marketId or side with 422', async () => {
    const r1 = await judgeTradePost(jsonReq('http://localhost:3000/api/judge/trade', { marketId: 0, side: 'yes' }));
    assert.equal(r1.status, 422);
    const r2 = await judgeTradePost(jsonReq('http://localhost:3000/api/judge/trade', { marketId: 1, side: 'long' }));
    assert.equal(r2.status, 422);
  });
});
