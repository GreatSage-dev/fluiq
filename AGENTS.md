# Fluiq — Engineering Guardrails & Invariants

## Mission
Wick-proof 20x directional strike grids on Solana `pm-AMM` (`EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV`) with zero mid-trade liquidation wicks, zero borrow-fee creep, 1-click atomic mid-round cash-out, and shareable Fade-Me counterparty links.

## Hard Protocol Invariants (Verified Against `EwanSpark/pmAMM` Rust Source)
1. **Deployed Program ID (Devnet):** `EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV`
2. **Static Liquidity Only (`is_dynamic = false`):** `remove_liquidity.rs:95` enforces `require!(market.resolved, PmAmmError::LpLockedUntilResolution)`. Never run `is_dynamic = true` pools without resolution unlock; use Static `pm-AMM` pools + Pro-Rata Solvency Guard.
3. **Atomic 1-Click Entry:** `buy_outcome_tokens(amount)` + `swap(unwanted_side -> target_side)` in one Solana transaction.
4. **Atomic 1-Click Mid-Round Cash-Out:** Solve Gaussian invariant for exact split `k` where `amount - k == swap_out(k)` -> `swap(k)` + `sell_outcome_tokens(pair_amount)` in one Solana transaction (pays collateral back immediately before expiry and generates a second LP fee).
5. **Pro-Rata Solvency Governor:** `redeem.rs` falls back to pro-rata payout if `circulating_winning > collateral_reserve`. Always compute and surface `solvencyRatio = collateral / max(yes_circ, no_circ)` and refuse unsafe orders (`50/50` Two-Stroke Governor).
6. **Zero-Mock & Ponytail Mandate:** Zero fake data arrays, zero `// TODO` stubs, zero dead handlers, smallest clean diff that solves the full problem (`npm run verify` must exit `0`).
