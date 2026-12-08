# Fluiq — 60-Second Evaluator Guide (`JUDGES.md`)

## Fast Path (Zero Wallet Extension Required)
1. Open **https://usefluiq.vercel.app** and click **Open trading app** (or go straight to **https://usefluiq.vercel.app/trade**).
2. Click **Preview -5.2% flash wick** to see a 20x linear perp liquidate at the crimson threshold while Fluiq stays open with `Liquidation risk: None`.
3. Keep **Instant Devnet Wallet** selected and click **Place $10 Trade** -> executes a real atomic `buy_outcome_tokens + swap` transaction on Solana Devnet (`EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV`) and outputs a clickable **Solscan Devnet** link.
4. Click **Cash Out Early** -> solves the Gaussian split `k` and executes an atomic `swap + sell_outcome_tokens` transaction, returning USD collateral before expiry and paying LPs a second fee.
5. Expand **Pool math & safety controls** and click **Test Safety Block** -> returns a deterministic `HTTP 422 LOW_DEX_LIQUIDITY` refusal receipt proving both strokes of the Two-Stroke Governor.

## 15-Second CLI Verification
```bash
npm run verify      # plain-words linter + TypeScript strict check + 27 deterministic tests (exit 0)
npm run smoke       # live DexScreener SOL + Phoenix Perp API probe (exit 0)
```

## Live HTTP API Verification (`curl`)
```bash
curl -s https://usefluiq.vercel.app/api/ladder | head -c 400
curl -s -X POST https://usefluiq.vercel.app/api/faucet -H "content-type: application/json" -d '{"wallet":"invalid"}'
# -> HTTP 422 {"ok":false,"error":"Malformed Solana public key"}
```
