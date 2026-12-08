# Fluiq

[![License: MIT](https://img.shields.io/badge/License-MIT-black)](./LICENSE)
[![Live App](https://img.shields.io/badge/Live_App-usefluiq.vercel.app-161717)](https://usefluiq.vercel.app/trade)
[![Tests: 31/31 Passing](https://img.shields.io/badge/Tests-31%2F31_passing-0D8259)](./tests/pmAmmMath.test.ts)
[![Program: PREDICT pm--AMM Devnet](https://img.shields.io/badge/Solana_Devnet-EvWE8LG...75yV-463ADD)](https://solscan.io/account/EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV?cluster=devnet)

**Live App:** https://usefluiq.vercel.app · **Trading App (Zero-Wallet Demo Ready):** https://usefluiq.vercel.app/trade

**Trade 20x directional moves on Solana with zero mid-trade liquidation wicks, zero borrow-fee creep, and 1-click early cash-out.**

Example: SOL dips `-4.8%` for 90 seconds then rebounds `+3%`. A 20x perp is liquidated at `-100%` during the dip; a Fluiq strike stays open (`Liquidation risk: None`, `$0.00` borrow fee) and cashes out green before expiry.

Fluiq turns rolling **PREDICT `pm-AMM`** Gaussian binary pools (`EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV`) into a live 2D price-target strike grid with 1-click atomic entry, 1-click atomic early cash-out, a Pro-Rata Solvency Guard, and shareable opposite-side links.

```
[DexScreener Live SOL Feed] ──► [Black-Scholes Digital Strike Pricer]
                                              │
                                              ▼
  [1-Click Entry: buy_outcome_tokens + swap] ◄──► [Solana Devnet pm-AMM Pool]
                                              │
                                              ▼
  [1-Click Cash-Out: swap + sell_outcome_tokens] ──► [Instant USD Payout + 2x LP Fees]
```

## Why PREDICT `pm-AMM` (Not CLOB / CPMM / Parimutuel)

- **Uniform LVR across 2D strikes:** `xy=k` CPMMs bleed liquidity when odds move away from `50/50` (`5%`–`15%` OTM 20x strikes suffer steep slippage). PREDICT's Gaussian `pm-AMM` invariant keeps LP loss-versus-rebalancing uniform across probabilities.
- **No orderbook fragmentation:** A 4-strike SOL ladder (`#306`–`#309`, 7-day Devnet rounds) stays continuously tradable from a single pool per strike with zero resting market-maker quotes needed.
- **Instant early cash-out + 2x LP fees:** Parimutuel pools lock capital until expiry. Fluiq solves the Gaussian split `k` so `swap(k) + sell_outcome_tokens` pays USD back mid-round in one Solana transaction while earning LPs a second fee.

## Technical Architecture

- **Deployed `pm-AMM` Program (Solana Devnet):** `EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV`
- **Devnet Collateral Mint (`fUSD`):** `DeemMBpjJj3YCRxiZf8ZSTeoxTSvVrjberUVefRsTzUt` (plus native 187-byte Token-2022 Paxos `USDG` `4F6PM96JJxngmHnZLBh9n58RH4aTVNWvDs2nuwrT5BP7` support in `src/core/solanaPmAmm.ts`)
- **Gaussian Invariant & Cash-Out Solver (`src/core/pmAmmMath.ts`):** Mirrors `EwanSpark/pmAMM` `invariant.rs` (`(y-x)·Φ((y-x)/L) + L·ϕ((y-x)/L) - y = 0`) and binary-searches the exact split `k` so `swap(k)` + `sell_outcome_tokens(pairs)` pays USD back atomically before expiry while generating a second LP fee.
- **On-Chain Pyth SOL/USD Oracle + SPL Memo Resolution (`src/core/pythOnChain.ts`):** Reads Solana's live on-chain Pyth `PriceUpdateV2` feed (`7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE`) directly via Devnet RPC and bundles an immutable **SPL Memo (`MemoSq4gq...`)** containing `{marketId, strikeUsd, pythPrice, pythConf, slot, sha256}` inside the exact same `resolve_market` transaction.
- **Static Pool Choice (`remove_liquidity.rs:95`):** `pm-AMM` enforces `require!(market.resolved, PmAmmError::LpLockedUntilResolution)`. Fluiq intentionally initializes Static `pm-AMM` pools (`is_dynamic = false`) guarded by `evaluateTradeGovernor` (`>= 98%` pro-rata solvency, `>= $250k` DEX liquidity floor).

## Machine-Generated Solana Devnet Receipts (`evidence/lifecycle-proof.json` & `evidence/report.json`)

| Market | Action | Volume / Result | Pool Solvency After | Solscan Devnet Receipt |
| :--- | :--- | :--- | :---: | :--- |
| **#314** | **Full 4-Stage Lifecycle** | Entry (`$12`) -> Early Exit -> **Pyth+Memo Resolve** -> **Redeem (`+$11.96`)** | `Resolved` | [Entry](https://solscan.io/tx/YLmKm89aZq5rHFxpuCtkQdysSUixnMEiszSxGngoHyVTA5Jshgm1SiSA4uefL3pvE4jaTUgw8e4DayokpWfCdC6?cluster=devnet) · [Exit](https://solscan.io/tx/4s52q85kY578ZyPymy3Whxs9AmAU4rzsNyyxK1KJnzSBk3K8u67DvLta4PkbDxbxvzynyTKzafaCGbv3WYUAGdc8?cluster=devnet) · [Pyth+Memo](https://solscan.io/tx/4KALJQJzmVC9mX8ZNXA1gUc5rjTC1F9QAcsBTizVqxJbH3LUD7ibkP5pevjw5KbbpBHaxH6TmbavaTNubNpu2Tdk?cluster=devnet) · [Redeem](https://solscan.io/tx/2aNwT1D8v3P9DgFM8CznigCuWNW8iHUHsY8zs58Sr1a6PwCrLX21Cty1gJ6QC1nHA3JY49e4tDY6bsPF4Bg89hLH?cluster=devnet) |
| **#297** | Atomic Entry (`YES`) | `$10.00 -> 191.78 shares (19.18x)` | `211.5%` | [ajUWFJdA...](https://solscan.io/tx/ajUWFJdAMBt43wRocm84SiAKiYXcJTpNNUDnuVLGxJFCeh97ihwiFjnXM8JRzKCQDAx7bmHCGNM3KyLDbv4ggot?cluster=devnet) |
| **#297** | Atomic Mid-Round Cash-Out | `95.89 shares -> $7.15 USD` | `211.5%` | [51oNzZfD...](https://solscan.io/tx/51oNzZfDWaYMqdzqfnzMEXS6xpQazcncKnAFNfNFNX5y7pSzSjr5pZWUjrWu7TQywkxoDNfY6Cccuw9hckkd64se?cluster=devnet) |
| **#302** | Atomic Entry (`YES`) | `$12.00` (`$0.12` LP fee) | `200.4%` | [5mLzmgBX...](https://solscan.io/tx/5mLzmgBX3xbhrv3AzgoNFsTG7zJAALYDj4qPZjadQbXjMqfVYUvRxBK452MXU9tp5vWxFPrzp6vcj7dwTBWrct42?cluster=devnet) |
| **#302** | Atomic Mid-Round Cash-Out | `$6.59` (`$0.0666` 2nd LP fee) | `285.0%` | [2KN3EhPf...](https://solscan.io/tx/2KN3EhPfGVu6uHttCDtPex7eTh7uyXtHNoiFiSKHgi9QWCwnk1abw5jyL15x7FxdvPNzhramrf4we4ZNU5Zh2F51?cluster=devnet) |
| **#302** | Counterparty Fade (`NO`) | `$15.00` (`$0.15` LP fee) | `311.7%` | [4DE16hyu...](https://solscan.io/tx/4DE16hyuokTqpq7TrtMfVPui1ihoBEAuVCrkVJfyoemQmjoAhpK5qoCo2LEgTczShErjZG9BGdrEn4HosxpE4oYb?cluster=devnet) |
| **#303** | Atomic Entry (`YES`) + Cash-Out | `$18.00` in / `$9.52` early exit | `670.9%` | [aCDVmgxh...](https://solscan.io/tx/aCDVmgxhPJ3mjiReG6cW4e9JpqHZC3cuennFrdEZDp7g6Hc414kRCi5tdNZxYNBMT8yi1vus3jv5xXuXoTuEqnK?cluster=devnet) · [6ZwMVYiV...](https://solscan.io/tx/6ZwMVYiVnw8ezW72ypVJKgFPNYBN7xKXKjzQ2LnJva9uujwqysmqavSGdE7Qd1eEjrTCpnU8AKyC87pfq6eViGK?cluster=devnet) |
| **#304** | Atomic Entry (`NO`) + Cash-Out | `$14.00` in / `$7.30` early exit | `836.5%` | [4Bwjopx9...](https://solscan.io/tx/4Bwjopx9Qdh6Qk65xzX2B2aLoBYKeX1GipsNLyrxsttuvhTSd91UewA2ufVXJ2wWbqcsALtf2ggyeTKQVpMtrTZ?cluster=devnet) · [tdocgwaU...](https://solscan.io/tx/tdocgwaUhKSuiegQu9iTeCf3mxdAXpAc1Cx7sez5UnYkXAW31QSnqVBbpFk93GfTzN7xSanMamB1jJFDHNYmqBQ?cluster=devnet) |
| **#305** | Atomic Entry (`NO`) + Cash-Out | `$10.00` in / `$5.60` early exit | `528.5%` | [4UPyBgjJ...](https://solscan.io/tx/4UPyBgjJQcXzZJBTmFeSRe6X9vjq8ZmG1c545t8dkPKkWQZ52MF8s1ghRs2aaH1cxfmskmrZ3cAfmJfkt8h5Zdig?cluster=devnet) · [2K3vDtCM...](https://solscan.io/tx/2K3vDtCMwKcQ8NbhCGUcZA9i71nGAS3HVtXJynycmhm2picG7SuJjBHWhDcnsAG1WY7pFabKeXctfePdmt2e9CxW?cluster=devnet) |

## Implemented vs. Future Scope (Radical Honesty)

| Component | Status | Notes |
| :--- | :--- | :--- |
| Atomic 1-click entry (`buy_outcome_tokens` + `swap`) & early cash-out (`swap` + `sell_outcome_tokens`) | **Implemented (Live Devnet)** | Verified on `EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV` across live pools (`#297`, `#302`–`#305`, active 7-day ladder `#306`–`#309`). |
| 2D SOL Strike Grid, 20x Perp Liquidation Overlay, Flash-Wick Replay, Fade-Me Links | **Implemented** | Dedicated `/trade` app + landing overview `/`. |
| Pro-Rata Solvency Governor & `>= $250k` DEX Liquidity Guard | **Implemented** | `27/27` deterministic unit & API boundary tests (`npm run verify`). |
| Market Resolution (`resolve_market.rs`) | **On-Chain Pyth + SPL Memo Attested** | `EwanSpark/pmAMM` `resolve_market.rs` checks `market.authority` without an oracle CPI; Fluiq reads Solana's live on-chain Pyth `PriceUpdateV2` (`7UVimff...jLiE`) and writes the Pyth price, confidence, slot, and SHA-256 hash into an immutable SPL Memo in the same `resolve_market` TX (see `#314` receipt above). |
| Multi-asset ladders (`BTC`, `JUP`, `NVDA` stock perps) | **Future** | Currently focused on SOL for depth; same Black-Scholes & `pm-AMM` pipeline extends to any feed. |

## Quickstart & Verification

```bash
npm install
npm run verify   # plain-words linter + tsc --noEmit + 27/27 deterministic tests
npm run smoke    # live DexScreener + Phoenix Perp API check
npm run dev      # http://localhost:3000 (landing) & http://localhost:3000/trade (app)
```

See [JUDGES.md](./JUDGES.md) for the 60-second evaluation guide and [AUDIT.md](./AUDIT.md) for the pre-submission security & settlement audit ledger.
