import { evaluateSolvency, quoteEntry, TOKEN_UNIT } from './pmAmmMath';

export interface TradeGateInput {
  collateralInRaw: number;
  side: 'yes' | 'no';
  feeBps: number;
  liquidityRaw: bigint;
  collateralReserveRaw: number;
  yesReserveRaw: number;
  noReserveRaw: number;
  yesSupplyRaw: number;
  noSupplyRaw: number;
  dexLiquidityUsd: number;
  secondsToExpiry: number;
}

export interface TradeGateResult {
  allowed: boolean;
  code: 'OK' | 'LOW_DEX_LIQUIDITY' | 'EXPIRED_POOL' | 'SOLVENCY_GUARD_CLAMP' | 'SIZE_TOO_LARGE';
  reason?: string;
  projectedSolvencyRatio: number;
  impliedMultiple: number;
}

export const MIN_DEX_LIQUIDITY_USD = 250_000;
export const MIN_SOLVENCY_RATIO = 0.98;

// Two-Stroke Governor: blocks whale-manipulable illiquid pairs, expired pools, and swaps that dilute pro-rata redeem payouts,
// while letting valid trades execute in 1 click.
export function evaluateTradeGovernor(input: TradeGateInput): TradeGateResult {
  if (input.secondsToExpiry <= 5) {
    return {
      allowed: false,
      code: 'EXPIRED_POOL',
      reason: 'Strike window closing (<5s to expiry); roll to active ladder',
      projectedSolvencyRatio: 1,
      impliedMultiple: 0,
    };
  }
  if (input.dexLiquidityUsd < MIN_DEX_LIQUIDITY_USD) {
    return {
      allowed: false,
      code: 'LOW_DEX_LIQUIDITY',
      reason: `Underlying DEX liquidity $${Math.round(input.dexLiquidityUsd).toLocaleString()} below $${MIN_DEX_LIQUIDITY_USD.toLocaleString()} anti-wick floor`,
      projectedSolvencyRatio: 1,
      impliedMultiple: 0,
    };
  }
  if (input.collateralInRaw > input.collateralReserveRaw * 2) {
    return {
      allowed: false,
      code: 'SIZE_TOO_LARGE',
      reason: 'Order exceeds 200% of pool reserve depth',
      projectedSolvencyRatio: 0,
      impliedMultiple: 0,
    };
  }

  const quote = quoteEntry(
    input.yesReserveRaw,
    input.noReserveRaw,
    input.liquidityRaw,
    input.collateralInRaw,
    input.feeBps,
    input.side,
  );

  // Post-entry state: buy_outcome_tokens adds full collateralInRaw to collateral_reserve and mints mintedPairsRaw to both supplies
  const postCollateral = input.collateralReserveRaw + input.collateralInRaw;
  const postYesSupply = input.yesSupplyRaw + quote.mintedPairsRaw;
  const postNoSupply = input.noSupplyRaw + quote.mintedPairsRaw;
  const postVerdict = evaluateSolvency(
    postCollateral,
    postYesSupply,
    quote.newYesReserveRaw,
    postNoSupply,
    quote.newNoReserveRaw,
    MIN_SOLVENCY_RATIO,
  );

  if (!postVerdict.ok) {
    return {
      allowed: false,
      code: 'SOLVENCY_GUARD_CLAMP',
      reason: postVerdict.reason,
      projectedSolvencyRatio: postVerdict.solvencyRatio,
      impliedMultiple: quote.impliedMultiple,
    };
  }

  return {
    allowed: true,
    code: 'OK',
    projectedSolvencyRatio: postVerdict.solvencyRatio,
    impliedMultiple: quote.impliedMultiple,
  };
}

export interface FadeMeParams {
  marketId: number;
  counterSide: 'yes' | 'no';
  suggestedStakeUsd: number;
  makerMultiple?: number;
}

export function buildFadeMeQuery(marketId: number, makerSide: 'yes' | 'no', stakeUsd: number, makerMultiple?: number): string {
  const counterSide = makerSide === 'yes' ? 'no' : 'yes';
  const params = new URLSearchParams({
    fade: '1',
    market: String(marketId),
    side: counterSide,
    stake: stakeUsd.toFixed(2),
  });
  if (makerMultiple && Number.isFinite(makerMultiple)) {
    params.set('makerMult', makerMultiple.toFixed(2));
  }
  return `?${params.toString()}`;
}

export function parseFadeMeQuery(search: string): FadeMeParams | null {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  if (params.get('fade') !== '1') return null;
  const marketId = Number(params.get('market'));
  const side = params.get('side');
  const stake = Number(params.get('stake'));
  if (!Number.isInteger(marketId) || marketId <= 0) return null;
  if (side !== 'yes' && side !== 'no') return null;
  if (!Number.isFinite(stake) || stake <= 0 || stake > 100_000) return null;
  const makerMult = Number(params.get('makerMult'));
  return {
    marketId,
    counterSide: side,
    suggestedStakeUsd: stake,
    makerMultiple: Number.isFinite(makerMult) && makerMult > 0 ? makerMult : undefined,
  };
}

export function usdToRaw(usd: number): number {
  return Math.round(usd * TOKEN_UNIT);
}
