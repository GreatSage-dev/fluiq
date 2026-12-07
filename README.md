# Fluiq

![License: MIT](https://img.shields.io/badge/License-MIT-black)
![Program: pm--AMM Devnet](https://img.shields.io/badge/Solana_Devnet-EvWE8LG...75yV-14F195)

**Trade 20x directional moves on Solana with zero mid-trade liquidation wicks, zero borrow-fee creep, and 1-click instant cash-out.**

Solana perpetual futures traders routinely get wiped out by momentary liquidation wicks, continuous pool borrow fees that pull liquidation prices toward spot, and stop-losses that fail to execute ahead of liquidations during congestion.

Fluiq converts rolling short-horizon **PREDICT `pm-AMM`** Gaussian binary pools (`EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV`) into a live 2D price-time strike grid. Every position carries capped risk (`Liquidation Price: NONE`, `$0.00` borrow fee), 1-click atomic mid-round cash-out (`swap` + `sell_outcome_tokens`), a live Pro-Rata Solvency Gauge, and a shareable **Fade Me** counterparty link.

```
[DexScreener Live SOL Feed] ──► [Black-Scholes Digital Strike Pricer]
                                              │
                                              ▼
  [1-Click Entry: buy_outcome_tokens + swap] ◄──► [Solana Devnet pm-AMM Pool]
                                              │
                                              ▼
  [1-Click Cash-Out: swap + sell_outcome_tokens] ──► [Instant USD Payout + 2x LP Fees]
```

## Technical Architecture

- **Program ID (Solana Devnet):** `EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV`
- **Pricing Engine:** Gaussian `pm-AMM` invariant $(y-x)\Phi((y-x)/L) + L\phi((y-x)/L) - y = 0$ paired with Black-Scholes digital fair odds $P = \Phi(\ln(S_0/K)/(\sigma\sqrt{T}))$.
- **Static Pool Choice (`remove_liquidity.rs:95`):** Because `pm-AMM` locks LP tokens until `market.resolved == true` (`LpLockedUntilResolution`), Fluiq deploys Static `pm-AMM` pools (`is_dynamic = false`) guarded by a real-time Pro-Rata Solvency Governor (`collateral / max(yes_circ, no_circ)`).
