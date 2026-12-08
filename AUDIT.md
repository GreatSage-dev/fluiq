# Fluiq — Second-Pass Staff-Engineer Audit Ledger

Conducted prior to final submission freeze across Security (`S`), State & Settlement (`B`), and Media / Honesty Compliance (`M`).

| Finding ID | Category | Issue Found | Fix Applied | Verification Test |
| :--- | :---: | :--- | :--- | :--- |
| **S-1** | Security | `next@15.2.4` flagged by Vercel build security gate (`CVE-2025-66478`), and local `.keys/` auto-create would throw `EROFS` on Vercel serverless if `FLUIQ_AUTHORITY_SECRET` is unset. | Upgraded `next` to `15.5.12` and added explicit `process.env.VERCEL` guard in `src/core/devnetAuthority.ts`. | `npm run build` + Vercel clean deploy |
| **S-2** | Security | Unvalidated or malformed JSON bodies sent to `POST /api/faucet` or `POST /api/judge/trade` must never return `500` or mint uncapped faucet collateral. | Enforced `400` on invalid JSON, `422` on malformed Solana pubkeys, and hard `$5,000` faucet drip cap. | `tests/auditRegressions.test.ts` (`S-2`) + `tests/apiRoutes.test.ts` |
| **B-1** | State / Math | Pass-1 UI mid-round cash-out preview scaled reserves off-curve (`* 0.52 / * 1.48`), producing an artificially low `$1.99` estimate on a `$10` ticket. | Replaced off-curve scaling with exact `computeReservesForPrice(shiftedProbYes, L)` on the Gaussian invariant before calling `solveCashOutSplit`. | `tests/auditRegressions.test.ts` (`B-1`) + Pass-2 Playwright screenshot |
| **B-2** | Settlement | `EwanSpark/pmAMM` `remove_liquidity.rs:95` locks LPs until `market.resolved == true` (`LpLockedUntilResolution`), and `redeem.rs` falls back to pro-rata dilution when `circulating_winning > collateral`. | Enforced `is_dynamic = false` (Static `pm-AMM`) across all pools and gated entries with `evaluateTradeGovernor` (`>= 98%` projected solvency, `>= $250k` DEX liquidity). | `tests/auditRegressions.test.ts` (`B-2`) + `tests/governor.test.ts` |
| **M-1** | Honesty / Media | `resolve_market.rs` uses single-signer `market.authority` rather than an on-chain Pyth/Chainlink CPI. | Explicitly disclosed in README Radical Honesty Table and hashed every DexScreener resolution snapshot (`attestationSha256`) in `ladderStore.ts`. | `npm run check:words` (`exit 0`) |
