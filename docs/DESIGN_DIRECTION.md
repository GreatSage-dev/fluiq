# Fluiq — Design Direction (`UI_CRAFT_WORKFLOW.md` Phase 1 Lock)

1. **Reference Source:** Extracted frame-by-frame (`00:00–00:46`) from the user's `Clarasight` (`designdetails.io`) screen recording (inner web UI only, outer presentation backdrop excluded).
2. **Product & Physical Metaphor:** A 2D price-time strike grid for Solana directional traders; physical metaphor = **precision optical horizon & detachable pit ticket stub** (calm daylight workspace below a deep indigo-to-lavender atmospheric horizon).
3. **Color Tokens (Extracted Ramp):**
   - Hero Sky Gradient (`y = 0` bleed): `#090B2B` -> `#28298A` -> `#6361E8` -> `#C2C6FA` -> `#FFFFFF` with subtle dotted hemisphere horizon.
   - Daylight Chrome (`92%` neutral): Ground `#FFFFFF`, subtle panel `#F6F7FB`, hairline `#E5E7F0` (`1px`), primary ink `#0D1021`, secondary `#4A5068`, muted `#7B819A`.
   - Primary Accent (`< 5%` viewport): Royal Indigo `#463ADD` (hover `#392EC4`, soft tint `#EEF0FF`); semantic emerald `#0F8A5F` (solvent / survived) & crimson `#D92D20` (20x perp liquidation line / refusal).
   - High-Contrast Proof Slab: Deep Midnight `#0B0D26` (`rounded-3xl`) for verified Devnet metrics & receipts.
4. **Typography & Anti-Slop Contract:**
   - Single geometric neo-grotesk sans (`Plus Jakarta Sans` via `next/font/google`, weights `400`, `500`, `600`), display tracking `-0.035em`, sentence case everywhere, `font-variant-numeric: tabular-nums` on all prices, multiples, timers, and solvency ratios.
   - Strict bans: zero pre-heading eyebrow kickers, zero decorative non-interactive chips/badges, zero em-dashes, zero `< 13px` text above the fold, zero `transition: all`.
5. **Motion Choreography (`animate` + `prompt-motion-craft`):**
   - Header morphs via GPU/scroll threshold from borderless transparent bar over indigo hero into floating translucent frosted pill (`max-w-5xl`, `rounded-full`).
   - Pinned scroll-convergence stage: 6 status-quo perp failure cards (`-4.5% Wick`, `Borrow Creep`, `Non-FIFO Stop`, `ADL Haircut`, `CPMM LVR`, `Expiry Cliff`) converge smoothly (`translate3d` + `opacity`) into the central `#463ADD` Fluiq Wick-Clamp squircle (`prefers-reduced-motion` safe).
   - Interactive controls use `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)` (`160–220ms`) and `:active { transform: scale(0.97) }`.
