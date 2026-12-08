# Contributing to Fluiq

## Local Setup
```bash
git clone https://github.com/GreatSage-dev/fluiq.git
cd fluiq
npm install
npm run verify
npm run dev
```

## Engineering Invariants
- Keep `npm run verify` (`check:words && tsc --noEmit && npm test`) exiting `0` on every pull request.
- Never commit `.keys/` or `.env.local` secrets.
- Every new mathematical or API rule must include a deterministic unit test under `tests/`.
