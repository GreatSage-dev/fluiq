# Fluiq — Sprint Plan & Cut Order (`2026-12-08 21:00 UTC` Hard Cutoff)

## Build Phases
- **Phase 0 (Core Math & Live Devnet Spike):** Guardrails, `check:words` linter, Gaussian `pm-AMM` invariant + digital strike pricer + cash-out split solver + solvency math (`>= 20` deterministic tests), and live Devnet atomic entry/cash-out/resolve/recycle spike on `EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV`.
- **Phase 1 (Ladder, Faucet & Governor APIs):** Live DexScreener SOL/JUP/BTC feed with disk-cached `<10ms` fallback (`GET /api/ladder`), Token-2022 Devnet faucet (`POST /api/faucet`), automated round roller (`POST /api/keeper/roll`), pro-rata solvency governor, and Fade-Me deep-link parser.
- **Phase 2 (2D Strike Grid UI & `/judge` Cockpit):** Full-viewport SOL candlestick + 4-band strike grid, 20x Perp Liquidation Line overlay, 1-click entry/cash-out ticket, `pm-AMM` vs CPMM diagnostics strip, zero-wallet `/judge` route, and Playwright desktop/mobile audit.
- **Phase 3 & 4 (Deploy, Devnet Traction, `AUDIT.md` & Video):** Live Vercel deploy, multi-wallet Devnet trade volume, second-pass `AUDIT.md`, 65s split-screen video, and `submit-audit.mjs` (`exit 0`).

## Cut Order If Behind
1. **Cut 1st:** Secondary asset tabs (`BTC` / `JUP`) — keep `SOL` 4-strike grid rock-solid.
2. **Cut 2nd:** Dual collateral mint UI switcher — default UI to instant-faucet Token-2022 `fUSD` on `EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV` while retaining `USDG` (`4F6PM96JJxngmHnZLBh9n58RH4aTVNWvDs2nuwrT5BP7`) 187-byte SDK support.
3. **Never Cut:** Real Devnet atomic `buy+swap` entry, atomic `swap+sell` mid-round cash-out, 2D Strike Grid with 20x Perp Liquidation overlay, zero-wallet `/judge` sandbox, and verified Devnet receipts.
