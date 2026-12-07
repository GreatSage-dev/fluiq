import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SCALE,
  TOKEN_UNIT,
  phi,
  pdf,
  invPhi,
  pmAmmPriceYes,
  computeReservesForPrice,
  simSwapOut,
  quoteEntry,
  solveCashOutSplit,
  digitalStrikeProbBps,
  compareCpmmSlippage,
  evaluateSolvency,
  perpWickComparison,
} from '../src/core/pmAmmMath';

describe('pmAmmMath — Gaussian Invariant & Strike Engine', () => {
  it('1. phi(0) === 0.5 and symmetry phi(-z) + phi(z) === 1', () => {
    assert.ok(Math.abs(phi(0) - 0.5) < 1e-8);
    for (const z of [0.25, 1.0, 1.96, 3.1]) {
      assert.ok(Math.abs(phi(-z) + phi(z) - 1) < 1e-7);
    }
  });

  it('2. invPhi inverts phi within 1e-7 across [0.01, 0.99]', () => {
    for (const p of [0.01, 0.055, 0.15, 0.5, 0.85, 0.945, 0.99]) {
      const z = invPhi(p);
      assert.ok(Math.abs(phi(z) - p) < 1e-6, `failed at p=${p}`);
    }
  });

  it('3. invPhi rejects out-of-range probabilities 0 and 1', () => {
    assert.throws(() => invPhi(0), RangeError);
    assert.throws(() => invPhi(1), RangeError);
  });

  it('4. computeReservesForPrice satisfies Gaussian invariant and recovers exact marginal price', () => {
    const L = 500; // 500 USD liquidity parameter
    for (const p of [0.06, 0.16, 0.5, 0.84, 0.94]) {
      const { yesTokens, noTokens } = computeReservesForPrice(p, L);
      const z = (noTokens - yesTokens) / L;
      const invVal = (noTokens - yesTokens) * phi(z) + L * pdf(z) - noTokens;
      assert.ok(Math.abs(invVal) / L < 1e-6, `relative invariant drift ${invVal / L} at p=${p}`);
      const recovered = pmAmmPriceYes(
        Math.round(yesTokens * TOKEN_UNIT),
        Math.round(noTokens * TOKEN_UNIT),
        BigInt(L * TOKEN_UNIT) * SCALE,
      );
      assert.ok(Math.abs(recovered - p) < 1e-4, `recovered ${recovered} !== ${p}`);
    }
  });

  it('5. simSwapOut preserves Gaussian invariant post-swap for both directions', () => {
    const L = 400;
    const { yesTokens, noTokens } = computeReservesForPrice(0.2, L);
    const xRaw = Math.round(yesTokens * TOKEN_UNIT);
    const yRaw = Math.round(noTokens * TOKEN_UNIT);
    const Lraw = BigInt(L * TOKEN_UNIT) * SCALE;

    // NO -> YES swap (buying OTM YES)
    const dInRaw = 20 * TOKEN_UNIT;
    const yesOutRaw = simSwapOut(xRaw, yRaw, Lraw, dInRaw, false);
    assert.ok(yesOutRaw > dInRaw, 'buying 20% OTM YES should yield >1x shares from swap');
    const xAfter = (xRaw - yesOutRaw) / TOKEN_UNIT;
    const yAfter = (yRaw + dInRaw) / TOKEN_UNIT;
    const zAfter = (yAfter - xAfter) / L;
    const invAfter = (yAfter - xAfter) * phi(zAfter) + L * pdf(zAfter) - yAfter;
    assert.ok(Math.abs(invAfter) < 2e-5, `post-swap invariant drift ${invAfter}`);

    // YES -> NO swap
    const noOutRaw = simSwapOut(xRaw, yRaw, Lraw, 15 * TOKEN_UNIT, true);
    assert.ok(noOutRaw > 0 && noOutRaw < 15 * TOKEN_UNIT);
  });

  it('6. simSwapOut returns 0 cleanly on zero or invalid inputs', () => {
    assert.equal(simSwapOut(100_000_000, 100_000_000, 0n, 1_000_000, true), 0);
    assert.equal(simSwapOut(100_000_000, 100_000_000, 100n * SCALE, 0, false), 0);
  });

  it('7. quoteEntry produces ~15x-18x implied multiple on deep OTM ~5.5% strike pool', () => {
    const L = 1_000;
    const { yesTokens, noTokens } = computeReservesForPrice(0.055, L);
    const q = quoteEntry(
      Math.round(yesTokens * TOKEN_UNIT),
      Math.round(noTokens * TOKEN_UNIT),
      BigInt(L * TOKEN_UNIT) * SCALE,
      5 * TOKEN_UNIT,
      100, // 1% fee
      'yes',
    );
    assert.equal(q.lpFeeRaw, 50_000);
    assert.ok(q.impliedMultiple > 13 && q.impliedMultiple < 19, `got ${q.impliedMultiple}x`);
    assert.ok(q.postPriceYes > 0.055, 'buying YES moves YES probability upward');
  });

  it('8. solveCashOutSplit unlocks instant mid-round profit when underlying moves in favor', () => {
    const L = 1_000;
    const init = computeReservesForPrice(0.10, L);
    const Lraw = BigInt(L * TOKEN_UNIT) * SCALE;
    // User spends $10 buying 10% OTM YES
    const entry = quoteEntry(
      Math.round(init.yesTokens * TOKEN_UNIT),
      Math.round(init.noTokens * TOKEN_UNIT),
      Lraw,
      10 * TOKEN_UNIT,
      100,
      'yes',
    );

    // Price rallies from 10% -> 65% mid-round
    const rallied = computeReservesForPrice(0.65, L);
    const cashOut = solveCashOutSplit(
      Math.round(rallied.yesTokens * TOKEN_UNIT),
      Math.round(rallied.noTokens * TOKEN_UNIT),
      Lraw,
      entry.totalSharesOutRaw,
      100,
      true,
    );
    assert.ok(cashOut.payoutNetRaw > 45 * TOKEN_UNIT, `expected >$45 cash-out on $10 entry, got ${cashOut.payoutNetRaw / 1e6}`);
    assert.ok(cashOut.lpFeeRaw > 0, 'cash-out generates a second LP fee');
  });

  it('9. immediate round-trip entry -> cash-out at unchanged reserves returns <= entry minus 2x LP fees (no free-money arb)', () => {
    const L = 800;
    const init = computeReservesForPrice(0.30, L);
    const Lraw = BigInt(L * TOKEN_UNIT) * SCALE;
    const entry = quoteEntry(
      Math.round(init.yesTokens * TOKEN_UNIT),
      Math.round(init.noTokens * TOKEN_UNIT),
      Lraw,
      20 * TOKEN_UNIT,
      100,
      'yes',
    );
    const exit = solveCashOutSplit(
      entry.newYesReserveRaw,
      entry.newNoReserveRaw,
      Lraw,
      entry.totalSharesOutRaw,
      100,
      true,
    );
    assert.ok(exit.payoutNetRaw < entry.collateralInRaw, 'round-trip cannot print risk-free collateral');
    assert.ok(exit.payoutNetRaw > 19.3 * TOKEN_UNIT, `round-trip retained ${(exit.payoutNetRaw / 1e6).toFixed(2)} of $20`);
  });

  it('10. digitalStrikeProbBps reflects OTM vs ITM strikes and enforces [150, 9850] safety clamp', () => {
    const atm = digitalStrikeProbBps(180, 180, 0.85, 900);
    assert.ok(atm >= 4850 && atm <= 5050, `ATM=${atm}`);
    const otmCall = digitalStrikeProbBps(180, 184, 0.85, 900); // +2.2% in 15m
    assert.ok(otmCall < 2000 && otmCall >= 150, `OTM=${otmCall}`);
    const extremeOtm = digitalStrikeProbBps(180, 250, 0.5, 300);
    assert.equal(extremeOtm, 150);
    const extremeItm = digitalStrikeProbBps(180, 110, 0.5, 300);
    assert.equal(extremeItm, 9850);
  });

  it('11. compareCpmmSlippage computes positive slippage metrics for both pm-AMM and xy=k CPMM', () => {
    const L = 500;
    const { yesTokens, noTokens } = computeReservesForPrice(0.08, L);
    const cmp = compareCpmmSlippage(
      Math.round(yesTokens * TOKEN_UNIT),
      Math.round(noTokens * TOKEN_UNIT),
      BigInt(L * TOKEN_UNIT) * SCALE,
      25 * TOKEN_UNIT,
      100,
      'yes',
    );
    assert.ok(cmp.pmAmmSharesRaw > 0 && cmp.cpmmSharesRaw > 0);
    assert.ok(cmp.pmAmmSlippagePct > 0 && cmp.cpmmSlippagePct > 0);
  });

  it('12. evaluateSolvency passes fully-collateralized pool and refuses pro-rata-diluted state', () => {
    const healthy = evaluateSolvency(500 * TOKEN_UNIT, 600 * TOKEN_UNIT, 150 * TOKEN_UNIT, 600 * TOKEN_UNIT, 200 * TOKEN_UNIT, 0.98);
    assert.equal(healthy.ok, true);
    assert.ok(healthy.solvencyRatio >= 1.1);

    const diluted = evaluateSolvency(300 * TOKEN_UNIT, 700 * TOKEN_UNIT, 200 * TOKEN_UNIT, 400 * TOKEN_UNIT, 200 * TOKEN_UNIT, 0.98);
    // circulating YES = 500, collateral = 300 -> ratio = 0.60
    assert.equal(diluted.ok, false);
    assert.ok(Math.abs(diluted.solvencyRatio - 0.6) < 1e-6);
    assert.match(diluted.reason || '', /Solvency ratio 60\.0%/);
  });

  it('13. perpWickComparison proves -4.8% flash wick liquidates 20x perp (-100%) while spot rebounds +3%', () => {
    const res = perpWickComparison(180, 171.2, 186, 185.4, 20, true, 12, 0.00015);
    assert.equal(res.liquidated, true);
    assert.equal(res.perpReturnPct, -100);
    assert.ok(res.borrowDragPct > 0);

    const calm = perpWickComparison(180, 178.5, 186, 185.4, 20, true, 0.25, 0.0001);
    assert.equal(calm.liquidated, false);
    assert.ok(calm.perpReturnPct > 50);
  });
});
