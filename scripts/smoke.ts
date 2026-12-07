import assert from 'node:assert/strict';
import { fetchLiveAssetFeed } from '../src/core/marketData';
import { buildFadeMeQuery, evaluateTradeGovernor, parseFadeMeQuery } from '../src/core/governor';
import { computeReservesForPrice, SCALE, TOKEN_UNIT } from '../src/core/pmAmmMath';

async function main() {
  const t0 = Date.now();
  const feed = await fetchLiveAssetFeed('SOL');
  assert.ok(feed.spotUsd > 0, 'SOL spotUsd must be > 0');
  assert.ok(feed.dexLiquidityUsd > 0, 'SOL dexLiquidityUsd must be > 0');

  const { yesTokens, noTokens } = computeReservesForPrice(0.12, 500);
  const gate = evaluateTradeGovernor({
    collateralInRaw: 10 * TOKEN_UNIT,
    side: 'yes',
    feeBps: 100,
    liquidityRaw: BigInt(500 * TOKEN_UNIT) * SCALE,
    collateralReserveRaw: 500 * TOKEN_UNIT,
    yesReserveRaw: Math.round(yesTokens * TOKEN_UNIT),
    noReserveRaw: Math.round(noTokens * TOKEN_UNIT),
    yesSupplyRaw: Math.round(yesTokens * TOKEN_UNIT),
    noSupplyRaw: Math.round(noTokens * TOKEN_UNIT),
    dexLiquidityUsd: feed.dexLiquidityUsd,
    secondsToExpiry: 900,
  });
  assert.equal(gate.allowed, true);

  const fade = parseFadeMeQuery(buildFadeMeQuery(7, 'yes', 25, gate.impliedMultiple));
  assert.equal(fade?.counterSide, 'no');

  console.log(
    `SMOKE PASS in ${Date.now() - t0}ms | SOL=$${feed.spotUsd.toFixed(2)} | Liq=$${Math.round(feed.dexLiquidityUsd).toLocaleString()} | PhoenixTVL=$${Math.round(feed.phoenixPerpTvlUsd).toLocaleString()} | Implied=${gate.impliedMultiple.toFixed(2)}x`,
  );
}

main().catch((err) => {
  console.error('SMOKE FAIL:', err);
  process.exit(1);
});
