import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { computeReservesForPrice, quoteEntry, SCALE, solveCashOutSplit, TOKEN_UNIT } from '../src/core/pmAmmMath';
import { evaluateTradeGovernor } from '../src/core/governor';
import { POST as faucetPost } from '../src/app/api/faucet/route';
import { POST as judgeTradePost } from '../src/app/api/judge/trade/route';
import { POST as keeperRollPost } from '../src/app/api/keeper/roll/route';
import { loadOrCreateAuthority } from '../src/core/devnetAuthority';
import { buildResolutionMemoIx, decodePythPriceUpdateV2, SPL_MEMO_PROGRAM_ID } from '../src/core/pythOnChain';
import { Keypair } from '@solana/web3.js';

describe('Second-Pass Staff-Engineer Audit Regression Suite', () => {
  it('S-2: malformed JSON bodies return 400 cleanly instead of 500', async () => {
    const bad1 = new NextRequest('http://localhost:3000/api/faucet', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{invalid-json',
    });
    assert.equal((await faucetPost(bad1)).status, 400);

    const bad2 = new NextRequest('http://localhost:3000/api/judge/trade', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'not-json',
    });
    assert.equal((await judgeTradePost(bad2)).status, 400);
  });

  it('B-1: on-curve Gaussian projection for mid-round cash-out yields profitable exit when odds rise +25%', () => {
    const L = 400;
    const Lraw = BigInt(L * TOKEN_UNIT) * SCALE;
    const init = computeReservesForPrice(0.125, L);
    const entry = quoteEntry(
      Math.round(init.yesTokens * TOKEN_UNIT),
      Math.round(init.noTokens * TOKEN_UNIT),
      Lraw,
      10 * TOKEN_UNIT,
      100,
      'yes',
    );
    const shifted = computeReservesForPrice(0.375, L);
    const cashOut = solveCashOutSplit(
      Math.round(shifted.yesTokens * TOKEN_UNIT),
      Math.round(shifted.noTokens * TOKEN_UNIT),
      Lraw,
      entry.totalSharesOutRaw,
      100,
      true,
    );
    // Regression guard against off-curve scaling bug (which previously returned ~$1.99 on $10 entry)
    assert.ok(cashOut.payoutNetRaw > 18 * TOKEN_UNIT, `expected >$18 mid-round cash-out, got $${cashOut.payoutNetRaw / 1e6}`);
  });

  it('B-2: solvency governor rejects 97% diluted pool and accepts 100%+ pool deterministically', () => {
    const L = 500;
    const { yesTokens, noTokens } = computeReservesForPrice(0.2, L);
    const base = {
      collateralInRaw: 10 * TOKEN_UNIT,
      side: 'yes' as const,
      feeBps: 100,
      liquidityRaw: BigInt(L * TOKEN_UNIT) * SCALE,
      yesReserveRaw: Math.round(yesTokens * TOKEN_UNIT),
      noReserveRaw: Math.round(noTokens * TOKEN_UNIT),
      noSupplyRaw: Math.round(noTokens * TOKEN_UNIT) + 20 * TOKEN_UNIT,
      dexLiquidityUsd: 14_000_000,
      secondsToExpiry: 900,
    };
    const rejected = evaluateTradeGovernor({
      ...base,
      collateralReserveRaw: 100 * TOKEN_UNIT,
      yesSupplyRaw: base.yesReserveRaw + 150 * TOKEN_UNIT,
    });
    assert.equal(rejected.allowed, false);
    assert.equal(rejected.code, 'SOLVENCY_GUARD_CLAMP');

    const accepted = evaluateTradeGovernor({
      ...base,
      collateralReserveRaw: 500 * TOKEN_UNIT,
      yesSupplyRaw: base.yesReserveRaw + 50 * TOKEN_UNIT,
    });
    assert.equal(accepted.allowed, true);
    assert.equal(accepted.code, 'OK');
  });

  it('S-3: malformed FLUIQ_AUTHORITY_SECRET throws sanitized error without echoing secret bytes', () => {
    const prev = process.env.FLUIQ_AUTHORITY_SECRET;
    process.env.FLUIQ_AUTHORITY_SECRET = 'SUPER_SECRET_PREFIX_NOT_JSON';
    try {
      assert.throws(
        () => loadOrCreateAuthority(),
        (err: unknown) => {
          const msg = err instanceof Error ? err.message : '';
          return msg.includes('FLUIQ_AUTHORITY_SECRET is misconfigured') && !msg.includes('SUPER_SECRET');
        },
      );
    } finally {
      if (prev === undefined) delete process.env.FLUIQ_AUTHORITY_SECRET;
      else process.env.FLUIQ_AUTHORITY_SECRET = prev;
    }
  });

  it('S-4: POST /api/keeper/roll rejects unauthorized requests with 401 when FLUIQ_KEEPER_SECRET is set', async () => {
    const prev = process.env.FLUIQ_KEEPER_SECRET;
    process.env.FLUIQ_KEEPER_SECRET = 'test-keeper-token';
    try {
      const req = new NextRequest('http://localhost:3000/api/keeper/roll', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ durationSec: 900 }),
      });
      assert.equal((await keeperRollPost(req)).status, 401);
    } finally {
      if (prev === undefined) delete process.env.FLUIQ_KEEPER_SECRET;
      else process.env.FLUIQ_KEEPER_SECRET = prev;
    }
  });

  it('S-5: POST /api/judge/trade rejects stakeUsd > 250 and non-finite/negative sharesToExit with 422', async () => {
    const bigStake = new NextRequest('http://localhost:3000/api/judge/trade', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'enter', marketId: 306, side: 'yes', stakeUsd: 999 }),
    });
    assert.equal((await judgeTradePost(bigStake)).status, 422);

    const badCashout = new NextRequest('http://localhost:3000/api/judge/trade', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'cashout', marketId: 306, side: 'yes', sharesToExit: 'abc' }),
    });
    assert.equal((await judgeTradePost(badCashout)).status, 422);
  });

  it('O-1: decodePythPriceUpdateV2 parses 134-byte PriceUpdateV2 buffer and builds SPL Memo attestation', () => {
    const buf = Buffer.alloc(134);
    buf.writeBigInt64LE(5996001624n, 73);
    buf.writeBigUInt64LE(1000624n, 81);
    buf.writeInt32LE(-8, 89);
    buf.writeBigInt64LE(1796737915n, 93);
    const parsed = decodePythPriceUpdateV2(buf, 530843512);
    assert.equal(parsed.priceUsd, 59.96);
    assert.equal(parsed.confidenceUsd, 0.01);
    assert.equal(parsed.slot, 530843512);

    const signer = Keypair.generate().publicKey;
    const ix = buildResolutionMemoIx(signer, {
      protocol: 'fluiq',
      marketId: 310,
      strikeUsd: 58.0,
      oracleSource: 'pyth-solana-devnet',
      oracleFeed: '7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE',
      finalSpotUsd: parsed.priceUsd,
      confidenceUsd: parsed.confidenceUsd,
      slot: parsed.slot,
      winningOutcome: 'YES',
      sha256: 'deadbeef12345678',
    });
    assert.ok(ix.programId.equals(SPL_MEMO_PROGRAM_ID));
    assert.ok(ix.data.toString('utf8').includes('"pyth-solana-devnet"'));
  });
});
