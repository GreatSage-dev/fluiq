import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFadeMeQuery,
  evaluateTradeGovernor,
  parseFadeMeQuery,
} from '../src/core/governor';
import { computeReservesForPrice, SCALE, TOKEN_UNIT } from '../src/core/pmAmmMath';

describe('Two-Stroke Governor & Fade-Me Counterparty Links', () => {
  const L = 500;
  const { yesTokens, noTokens } = computeReservesForPrice(0.15, L);
  const baseInput = {
    collateralInRaw: 10 * TOKEN_UNIT,
    side: 'yes' as const,
    feeBps: 100,
    liquidityRaw: BigInt(L * TOKEN_UNIT) * SCALE,
    collateralReserveRaw: 500 * TOKEN_UNIT,
    yesReserveRaw: Math.round(yesTokens * TOKEN_UNIT),
    noReserveRaw: Math.round(noTokens * TOKEN_UNIT),
    yesSupplyRaw: Math.round(yesTokens * TOKEN_UNIT) + 50 * TOKEN_UNIT,
    noSupplyRaw: Math.round(noTokens * TOKEN_UNIT) + 50 * TOKEN_UNIT,
    dexLiquidityUsd: 12_500_000,
    secondsToExpiry: 600,
  };

  it('1. allows healthy trade on deep-liquidity asset with >=98% solvency', () => {
    const res = evaluateTradeGovernor(baseInput);
    assert.equal(res.allowed, true);
    assert.equal(res.code, 'OK');
    assert.ok(res.projectedSolvencyRatio >= 0.98);
    assert.ok(res.impliedMultiple > 5);
  });

  it('2. blocks thinly-traded manipulable token below $250k DEX liquidity floor', () => {
    const res = evaluateTradeGovernor({ ...baseInput, dexLiquidityUsd: 42_000 });
    assert.equal(res.allowed, false);
    assert.equal(res.code, 'LOW_DEX_LIQUIDITY');
  });

  it('3. blocks last-second front-running inside 5s expiry window', () => {
    const res = evaluateTradeGovernor({ ...baseInput, secondsToExpiry: 3 });
    assert.equal(res.allowed, false);
    assert.equal(res.code, 'EXPIRED_POOL');
  });

  it('4. blocks oversized trade that would breach pro-rata solvency guard', () => {
    const res = evaluateTradeGovernor({
      ...baseInput,
      collateralReserveRaw: 120 * TOKEN_UNIT,
      yesSupplyRaw: baseInput.yesReserveRaw + 160 * TOKEN_UNIT,
      collateralInRaw: 25 * TOKEN_UNIT,
    });
    assert.equal(res.allowed, false);
    assert.equal(res.code, 'SOLVENCY_GUARD_CLAMP');
  });

  it('5. blocks whale order >200% of pool reserve depth', () => {
    const res = evaluateTradeGovernor({ ...baseInput, collateralInRaw: 1_200 * TOKEN_UNIT });
    assert.equal(res.allowed, false);
    assert.equal(res.code, 'SIZE_TOO_LARGE');
  });

  it('6. Fade-Me link flips maker side 180 degrees and round-trips cleanly', () => {
    const qs = buildFadeMeQuery(42, 'yes', 15, 14.2);
    const parsed = parseFadeMeQuery(qs);
    assert.deepEqual(parsed, {
      marketId: 42,
      counterSide: 'no',
      suggestedStakeUsd: 15,
      makerMultiple: 14.2,
    });
  });

  it('7. Fade-Me parser rejects malformed or malicious query strings', () => {
    assert.equal(parseFadeMeQuery('?market=42&side=no&stake=10'), null);
    assert.equal(parseFadeMeQuery('?fade=1&market=-1&side=no&stake=10'), null);
    assert.equal(parseFadeMeQuery('?fade=1&market=5&side=maybe&stake=10'), null);
    assert.equal(parseFadeMeQuery('?fade=1&market=5&side=yes&stake=9999999'), null);
  });
});
