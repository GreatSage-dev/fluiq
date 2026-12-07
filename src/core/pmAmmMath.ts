// Core deterministic math for Fluiq on PREDICT pm-AMM (EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV).
// Mirrors programs/pm_amm/src/math/{gaussian,invariant}.rs (SCALE = 1e12, 6-decimal tokens).

export const SCALE = 1_000_000_000_000n;
export const TOKEN_UNIT = 1_000_000;

function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const poly =
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
  return sign * (1 - poly * Math.exp(-ax * ax));
}

export function phi(z: number): number {
  if (z <= -8) return 0;
  if (z >= 8) return 1;
  return 0.5 * (1 + erf(z / Math.SQRT2));
}

export function pdf(z: number): number {
  if (Math.abs(z) >= 8) return 0;
  return Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
}

// Acklam inverse normal CDF approximation (relative error < 1.15e-9).
export function invPhi(p: number): number {
  if (p <= 0 || p >= 1) throw new RangeError(`Probability must be in (0, 1), got ${p}`);
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const pLow = 0.02425;
  const pHigh = 1 - pLow;
  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p <= pHigh) {
    const q = p - 0.5;
    const r = q * q;
    return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  const q = Math.sqrt(-2 * Math.log(1 - p));
  return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
    ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
}

// Liquidity L on-chain is stored as u128 = raw_micro_tokens * 1e12.
function liquidityToTokens(liquidityRaw: bigint): number {
  return Number(liquidityRaw / SCALE) / TOKEN_UNIT;
}

export function pmAmmPriceYes(yesReserveRaw: number, noReserveRaw: number, liquidityRaw: bigint): number {
  if (liquidityRaw <= 0n) return 0.5;
  const L = liquidityToTokens(liquidityRaw);
  if (L <= 0) return 0.5;
  const x = yesReserveRaw / TOKEN_UNIT;
  const y = noReserveRaw / TOKEN_UNIT;
  return phi((y - x) / L);
}

export function computeReservesForPrice(priceYes: number, liquidityTokens: number): { yesTokens: number; noTokens: number } {
  if (priceYes <= 0 || priceYes >= 1 || liquidityTokens <= 0) {
    throw new RangeError('priceYes must be in (0,1) and liquidityTokens > 0');
  }
  const z = invPhi(priceYes);
  const common = z * priceYes + pdf(z);
  const noTokens = Math.max(0, liquidityTokens * common);
  const yesTokens = Math.max(0, noTokens - liquidityTokens * z);
  return { yesTokens, noTokens };
}

// Newton-Raphson solver for (y - x)*Phi((y - x)/L) + L*phi((y - x)/L) - y = 0.
export function simSwapOut(
  yesReserveRaw: number,
  noReserveRaw: number,
  liquidityRaw: bigint,
  amountInRaw: number,
  isYesToNo: boolean,
): number {
  if (amountInRaw <= 0 || liquidityRaw <= 0n) return 0;
  const x = yesReserveRaw / TOKEN_UNIT;
  const y = noReserveRaw / TOKEN_UNIT;
  const L = liquidityToTokens(liquidityRaw);
  const dIn = amountInRaw / TOKEN_UNIT;
  if (L <= 0) return 0;

  if (isYesToNo) {
    const xN = x + dIn;
    let yN = Math.max(0, y - dIn * 0.5);
    for (let i = 0; i < 40; i++) {
      const diff = yN - xN;
      const z = diff / L;
      const F = diff * phi(z) + L * pdf(z) - yN;
      const dF = phi(z) - 1;
      if (Math.abs(F) < 1e-11 || Math.abs(dF) < 1e-12) break;
      yN = Math.max(0, yN - F / dF);
    }
    return Math.max(0, Math.floor((y - yN) * TOKEN_UNIT));
  }

  const yN = y + dIn;
  let xN = Math.max(0, x - dIn * 0.5);
  for (let i = 0; i < 40; i++) {
    const diff = yN - xN;
    const z = diff / L;
    const F = diff * phi(z) + L * pdf(z) - yN;
    const dF = -phi(z);
    if (Math.abs(F) < 1e-11 || Math.abs(dF) < 1e-12) break;
    xN = Math.max(0, xN - F / dF);
  }
  return Math.max(0, Math.floor((x - xN) * TOKEN_UNIT));
}

export interface EntryQuote {
  collateralInRaw: number;
  lpFeeRaw: number;
  mintedPairsRaw: number;
  swappedOutRaw: number;
  totalSharesOutRaw: number;
  avgEntryPrice: number;
  impliedMultiple: number;
  postPriceYes: number;
  newYesReserveRaw: number;
  newNoReserveRaw: number;
}

// Quotes 1-click atomic entry: buy_outcome_tokens(collateralIn) -> swap(unwanted -> side).
export function quoteEntry(
  yesReserveRaw: number,
  noReserveRaw: number,
  liquidityRaw: bigint,
  collateralInRaw: number,
  feeBps: number,
  side: 'yes' | 'no',
): EntryQuote {
  if (collateralInRaw <= 0) throw new RangeError('collateralInRaw must be > 0');
  const lpFeeRaw = Math.floor((collateralInRaw * feeBps) / 10_000);
  const mintedPairsRaw = collateralInRaw - lpFeeRaw;
  const isYesToNo = side === 'no';
  const swappedOutRaw = simSwapOut(yesReserveRaw, noReserveRaw, liquidityRaw, mintedPairsRaw, isYesToNo);
  const totalSharesOutRaw = mintedPairsRaw + swappedOutRaw;
  const newYesReserveRaw = isYesToNo ? yesReserveRaw + mintedPairsRaw : yesReserveRaw - swappedOutRaw;
  const newNoReserveRaw = isYesToNo ? noReserveRaw - swappedOutRaw : noReserveRaw + mintedPairsRaw;
  const avgEntryPrice = totalSharesOutRaw > 0 ? collateralInRaw / totalSharesOutRaw : 1;
  const impliedMultiple = collateralInRaw > 0 ? totalSharesOutRaw / collateralInRaw : 1;
  const postPriceYes = pmAmmPriceYes(newYesReserveRaw, newNoReserveRaw, liquidityRaw);
  return {
    collateralInRaw,
    lpFeeRaw,
    mintedPairsRaw,
    swappedOutRaw,
    totalSharesOutRaw,
    avgEntryPrice,
    impliedMultiple,
    postPriceYes,
    newYesReserveRaw,
    newNoReserveRaw,
  };
}

export interface CashOutQuote {
  swapInRaw: number;
  swapOutOppositeRaw: number;
  mergePairsRaw: number;
  lpFeeRaw: number;
  payoutNetRaw: number;
}

// Solves exact split k in [0, sharesHeld] so swapping k -> opposite yields (sharesHeld - k) matched pairs
// for atomic swap + sell_outcome_tokens mid-round cash-out.
export function solveCashOutSplit(
  yesReserveRaw: number,
  noReserveRaw: number,
  liquidityRaw: bigint,
  sharesHeldRaw: number,
  feeBps: number,
  sellingYes: boolean,
): CashOutQuote {
  if (sharesHeldRaw <= 0) {
    return { swapInRaw: 0, swapOutOppositeRaw: 0, mergePairsRaw: 0, lpFeeRaw: 0, payoutNetRaw: 0 };
  }
  let lo = 0;
  let hi = sharesHeldRaw;
  for (let i = 0; i < 52; i++) {
    const mid = (lo + hi) / 2;
    const out = simSwapOut(yesReserveRaw, noReserveRaw, liquidityRaw, mid, sellingYes);
    if (out < sharesHeldRaw - mid) lo = mid;
    else hi = mid;
  }
  const swapInRaw = Math.floor((lo + hi) / 2);
  const swapOutOppositeRaw = simSwapOut(yesReserveRaw, noReserveRaw, liquidityRaw, swapInRaw, sellingYes);
  const mergePairsRaw = Math.max(0, Math.min(sharesHeldRaw - swapInRaw, swapOutOppositeRaw));
  const lpFeeRaw = Math.floor((mergePairsRaw * feeBps) / 10_000);
  const payoutNetRaw = Math.max(0, mergePairsRaw - lpFeeRaw);
  return { swapInRaw, swapOutOppositeRaw, mergePairsRaw, lpFeeRaw, payoutNetRaw };
}

// Black-Scholes zero-drift digital fair probability P(S_T > K) = Phi(ln(S0/K) / (sigma * sqrt(T))).
// Clamped to [150, 9850] bps so initialize_pool never hits degenerate bounds.
export function digitalStrikeProbBps(
  spot: number,
  strike: number,
  annualVol: number,
  secondsToExpiry: number,
): number {
  if (spot <= 0 || strike <= 0) throw new RangeError('spot and strike must be > 0');
  const yearSeconds = 365.25 * 24 * 3600;
  const tYears = Math.max(60, secondsToExpiry) / yearSeconds;
  const vol = Math.max(0.15, annualVol);
  const denom = vol * Math.sqrt(tYears);
  const d2 = Math.log(spot / strike) / denom - 0.5 * denom;
  const rawBps = Math.round(phi(d2) * 10_000);
  return Math.min(9850, Math.max(150, rawBps));
}

// Compares pm-AMM Gaussian entry slippage vs an equivalent xy = k CPMM pool at identical initial odds and TVL.
export function compareCpmmSlippage(
  yesReserveRaw: number,
  noReserveRaw: number,
  liquidityRaw: bigint,
  collateralInRaw: number,
  feeBps: number,
  side: 'yes' | 'no',
): { pmAmmSharesRaw: number; cpmmSharesRaw: number; pmAmmSlippagePct: number; cpmmSlippagePct: number } {
  const spotYes = pmAmmPriceYes(yesReserveRaw, noReserveRaw, liquidityRaw);
  const spotSide = side === 'yes' ? spotYes : 1 - spotYes;
  const pmQuote = quoteEntry(yesReserveRaw, noReserveRaw, liquidityRaw, collateralInRaw, feeBps, side);

  // Equivalent CPMM pool with same total token depth and marginal price P = y_cpmm / (x_cpmm + y_cpmm)
  const totalDepth = yesReserveRaw + noReserveRaw;
  const cpmmNo = Math.max(1, totalDepth * spotYes);
  const cpmmYes = Math.max(1, totalDepth * (1 - spotYes));
  const netIn = collateralInRaw - Math.floor((collateralInRaw * feeBps) / 10_000);
  const k = cpmmYes * cpmmNo;
  const cpmmSwapOut =
    side === 'yes'
      ? cpmmYes - k / (cpmmNo + netIn)
      : cpmmNo - k / (cpmmYes + netIn);
  const cpmmSharesRaw = Math.floor(netIn + Math.max(0, cpmmSwapOut));

  const pmAvg = collateralInRaw / Math.max(1, pmQuote.totalSharesOutRaw);
  const cpmmAvg = collateralInRaw / Math.max(1, cpmmSharesRaw);
  return {
    pmAmmSharesRaw: pmQuote.totalSharesOutRaw,
    cpmmSharesRaw,
    pmAmmSlippagePct: Math.max(0, ((pmAvg - spotSide) / Math.max(1e-6, spotSide)) * 100),
    cpmmSlippagePct: Math.max(0, ((cpmmAvg - spotSide) / Math.max(1e-6, spotSide)) * 100),
  };
}

export interface SolvencyVerdict {
  ok: boolean;
  solvencyRatio: number;
  maxPayoutPerWinningShare: number;
  circulatingYesRaw: number;
  circulatingNoRaw: number;
  reason?: string;
}

// Two-Stroke Pro-Rata Solvency Governor mirroring redeem.rs payout logic.
export function evaluateSolvency(
  collateralReserveRaw: number,
  yesSupplyRaw: number,
  yesReserveRaw: number,
  noSupplyRaw: number,
  noReserveRaw: number,
  minRatio: number = 0.98,
): SolvencyVerdict {
  const circulatingYesRaw = Math.max(0, yesSupplyRaw - yesReserveRaw);
  const circulatingNoRaw = Math.max(0, noSupplyRaw - noReserveRaw);
  const maxCirculating = Math.max(circulatingYesRaw, circulatingNoRaw);
  if (maxCirculating === 0) {
    return {
      ok: true,
      solvencyRatio: 1,
      maxPayoutPerWinningShare: 1,
      circulatingYesRaw,
      circulatingNoRaw,
    };
  }
  const solvencyRatio = collateralReserveRaw / maxCirculating;
  const maxPayoutPerWinningShare = Math.min(1, solvencyRatio);
  if (solvencyRatio < minRatio) {
    return {
      ok: false,
      solvencyRatio,
      maxPayoutPerWinningShare,
      circulatingYesRaw,
      circulatingNoRaw,
      reason: `Solvency ratio ${(solvencyRatio * 100).toFixed(1)}% below ${(minRatio * 100).toFixed(1)}% pro-rata guard`,
    };
  }
  return {
    ok: true,
    solvencyRatio,
    maxPayoutPerWinningShare,
    circulatingYesRaw,
    circulatingNoRaw,
  };
}

export function perpWickComparison(
  entrySpot: number,
  lowWick: number,
  highWick: number,
  exitSpot: number,
  leverage: number = 20,
  isLong: boolean = true,
  hoursHeld: number = 0.25,
  hourlyBorrowRate: number = 0.00012,
  maintenanceMargin: number = 0.005,
): {
  liqPrice: number;
  liquidated: boolean;
  borrowDragPct: number;
  perpReturnPct: number;
} {
  // Continuous borrow fee on full notional pulls liquidation threshold closer to entry
  const borrowDragPct = leverage * hourlyBorrowRate * hoursHeld * 100;
  const effectiveBuffer = Math.max(0.001, 1 / leverage - maintenanceMargin - (borrowDragPct / 100) / leverage);
  const liqPrice = isLong ? entrySpot * (1 - effectiveBuffer) : entrySpot * (1 + effectiveBuffer);
  const liquidated = isLong ? lowWick <= liqPrice : highWick >= liqPrice;
  if (liquidated) {
    return { liqPrice, liquidated: true, borrowDragPct, perpReturnPct: -100 };
  }
  const rawMove = isLong ? (exitSpot - entrySpot) / entrySpot : (entrySpot - exitSpot) / entrySpot;
  return {
    liqPrice,
    liquidated: false,
    borrowDragPct,
    perpReturnPct: rawMove * leverage * 100 - borrowDragPct,
  };
}
