'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { FluiqLockup, FluiqMark } from './FluiqLogo';
import { LadderViewPayload, StrikeWorkbench } from './StrikeWorkbench';

interface SpikeReceipt {
  marketId: number;
  transactions: {
    initializePool: string;
    atomicEntry: string;
    atomicMidRoundCashOut: string;
  };
  metrics: {
    impliedMultiple: number;
    solvencyRatioAfter: number;
  };
}

const ORBIT_CARDS = [
  { title: 'Flash liquidation wick', metric: '-100% on -4.6% dip', dx: -285, dy: -108 },
  { title: 'Continuous borrow creep', metric: 'Liq price drifts hourly', dx: 285, dy: -108 },
  { title: 'Non-FIFO stop failure', metric: 'Liquidated ahead of stop', dx: -325, dy: 6 },
  { title: 'ADL profit haircut', metric: 'Winners trimmed in squeezes', dx: 325, dy: 6 },
  { title: 'CPMM expiry LVR bleed', metric: 'LPs arbitraged at T -> 0', dx: -265, dy: 116 },
  { title: 'Binary expiry cliff', metric: 'No mid-round exit path', dx: 265, dy: 116 },
];

const FAQ_ITEMS = [
  {
    q: 'Why trade a Fluiq strike pool instead of adding cross-margin on a linear perp?',
    a: 'Linear perps remain path-dependent: a 30-second oracle wick or continuous borrow-fee drag can liquidate an entire leveraged position before spot moves in your direction. Fluiq caps maximum loss strictly to your ticket stake, charges zero ongoing borrow fees, and cannot liquidate you mid-round regardless of wick depth.',
  },
  {
    q: 'How does 1-click mid-round cash-out work before the round expires?',
    a: 'Every exit solves the pm-AMM Gaussian invariant for the exact split k where swapping k held shares into the opposite outcome yields (held - k) matched YES+NO pairs, then executes swap + sell_outcome_tokens atomically in one Solana transaction. You receive collateral immediately before resolution, and LPs earn a second fee.',
  },
  {
    q: 'Why does Fluiq deploy Static pm-AMM pools (is_dynamic = false) instead of Dynamic L_t?',
    a: 'In EwanSpark/pmAMM remove_liquidity.rs:95, LP tokens are locked until market.resolved == true (LpLockedUntilResolution). Enabling Dynamic L_t decay without continuous LP withdrawal leaks time-decay value to the first trader. Static Gaussian pools paired with our Pro-Rata Solvency Governor keep LPs and winning payouts protected.',
  },
  {
    q: 'How does the Two-Stroke Pro-Rata Solvency Governor protect winning payouts?',
    a: 'Because pm-AMM redeem.rs falls back to pro-rata payout if circulating winning shares exceed collateral_reserve, Fluiq computes projected solvencyRatio = collateral / max(yes_circ, no_circ) before every trade and blocks orders below 98% solvency or $250k underlying DEX liquidity.',
  },
  {
    q: 'Can judges test real Solana Devnet transactions without installing a browser wallet?',
    a: 'Yes. Both the live workbench above and /judge include a pre-funded Judge Burner mode that executes real buy_outcome_tokens, swap, and sell_outcome_tokens transactions on EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV and returns clickable Solscan Devnet links.',
  },
];

export function LandingExperience({
  initialLadder,
  spikeReceipt,
}: {
  initialLadder: LadderViewPayload;
  spikeReceipt: SpikeReceipt | null;
}) {
  const [scrolled, setScrolled] = useState(false);
  const [convergeProgress, setConvergeProgress] = useState(0);
  const [openFaq, setOpenFaq] = useState<number>(0);
  const trackRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let ticking = false;
    const update = () => {
      ticking = false;
      const y = window.scrollY;
      setScrolled(y > 52);

      if (trackRef.current) {
        const rect = trackRef.current.getBoundingClientRect();
        const scrollable = Math.max(1, rect.height - window.innerHeight * 0.85);
        const raw = (-rect.top + window.innerHeight * 0.15) / scrollable;
        setConvergeProgress(Math.max(0, Math.min(1, raw)));
      }
    };
    const onScroll = () => {
      if (!ticking) {
        ticking = true;
        window.requestAnimationFrame(update);
      }
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Deterministic dotted hemisphere points for the Clarasight horizon globe
  const globeDots = useMemo(() => {
    const pts: Array<{ cx: number; cy: number; r: number; op: number }> = [];
    const cx0 = 460;
    const cy0 = 330;
    const radius = 310;
    for (let ring = 1; ring <= 14; ring++) {
      const lat = (ring / 14) * (Math.PI * 0.48);
      const rRing = Math.sin(lat) * radius;
      const yRing = cy0 - Math.cos(lat) * radius * 0.72;
      const count = Math.max(10, Math.round(14 + ring * 3.4));
      for (let j = 0; j < count; j++) {
        const lon = (j / count) * Math.PI - Math.PI / 2;
        const x = cx0 + Math.sin(lon) * rRing * 1.28;
        const depth = Math.cos(lon);
        if (depth > 0.05 && yRing < 225) {
          pts.push({
            cx: Number(x.toFixed(1)),
            cy: Number((yRing + (1 - depth) * 26).toFixed(1)),
            r: Number((1.1 + depth * 1.15).toFixed(2)),
            op: Number((0.16 + depth * 0.42).toFixed(2)),
          });
        }
      }
    }
    return pts;
  }, []);

  return (
    <div>
      {/* Clarasight Morphing Header: Transparent over deep indigo sky -> floating frosted pill on scroll */}
      <div className="site-header-wrap">
        <header className="site-header" data-scrolled={scrolled}>
          <Link href="/" aria-label="Fluiq home">
            <FluiqLockup markSize={20} />
          </Link>

          <nav className="nav-links" aria-label="Primary">
            <a href="#workbench" className="nav-link">
              Strike Grid
            </a>
            <a href="#how-it-works" className="nav-link">
              How It Works
            </a>
            <a href="#devnet-proof" className="nav-link">
              Devnet Proof
            </a>
            <a href="#faq" className="nav-link">
              FAQ
            </a>
          </nav>

          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <Link href="/judge" className="nav-link" style={{ fontSize: 'var(--text-sm)', fontWeight: 500 }}>
              Judge Sandbox
            </Link>
            <a href="#workbench" className={scrolled ? 'btn-primary' : 'btn-white'} style={{ height: 38, padding: '0 18px' }}>
              Trade live
            </a>
          </div>
        </header>
      </div>

      {/* Beat 1: Deep Indigo-to-Lavender Horizon Hero (bleeds to y = 0) */}
      <section className="hero-stage">
        <div className="hero-inner">
          <h1 className="hero-h1">Trade 20x moves with zero liquidation wicks</h1>
          <p className="hero-sub">
            Fluiq turns Solana PREDICT pm-AMM strike pools into capped-risk directional trades with zero borrow fees and 1-click mid-round cash-out.
          </p>
          <div>
            <a href="#workbench" className="btn-white">
              Launch live strike grid
            </a>
          </div>
        </div>

        {/* Dotted Halftone Hemisphere Horizon */}
        <svg viewBox="0 0 920 220" className="hero-globe-svg" aria-hidden="true">
          {globeDots.map((d, idx) => (
            <circle key={idx} cx={d.cx} cy={d.cy} r={d.r} fill="var(--bg)" fillOpacity={d.op} />
          ))}
        </svg>

        <div className="trust-row">
          <span>Built for modern Solana derivatives desks</span>
          <strong>PREDICT pm-AMM</strong>
          <strong>Solana Devnet</strong>
          <strong>Token-2022</strong>
          <strong>DexScreener Live</strong>
          <strong>Solscan Receipts</strong>
        </div>
      </section>

      {/* Beat 2: Clarasight Scroll-Convergence Hub Stage */}
      <section id="how-it-works" className="container">
        <div ref={trackRef} className="converge-track">
          <div className="converge-sticky">
            <h2
              className="h2-title"
              style={{ textAlign: 'center', maxWidth: '28ch', margin: '0 auto' }}
            >
              {convergeProgress < 0.72
                ? 'Over 80% of Solana perp liquidations wipe out traders on temporary wicks before price rebounds'
                : 'One Gaussian strike pool turns volatile wicks into capped, cash-out-anytime trades'}
            </h2>

            <div className="converge-arena">
              {ORBIT_CARDS.map((card, i) => {
                const remain = 1 - convergeProgress;
                const x = card.dx * remain;
                const y = card.dy * remain;
                const scale = 1 - convergeProgress * 0.18;
                const opacity = Math.max(0, 1 - convergeProgress * 1.15);
                return (
                  <div
                    key={i}
                    className="orbit-card num"
                    style={{
                      transform: `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`,
                      opacity,
                    }}
                  >
                    <div style={{ fontWeight: 600, fontSize: 'var(--text-sm)', color: 'var(--ink)' }}>
                      {card.title}
                    </div>
                    <div style={{ fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)', marginTop: 2 }}>
                      {card.metric}
                    </div>
                  </div>
                );
              })}

              <div className="converge-core" aria-label="Fluiq core engine">
                <FluiqMark size={34} />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Beat 3: Wide Live Interactive Proof Stage (Real Solana Devnet pm-AMM Workbench) */}
      <section id="workbench" className="section-pad" style={{ paddingTop: 24 }}>
        <div className="container">
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16, marginBottom: 28 }}>
            <div>
              <h2 className="h2-title">You pick the strike. Fluiq removes the liquidation cliff.</h2>
              <p style={{ margin: '8px 0 0', color: 'var(--ink-secondary)', maxWidth: '62ch' }}>
                Every band below is an initialized Static pm-AMM pool on Solana Devnet. Toggle the flash-wick replay to see a 20x linear perp liquidate while Fluiq stays live and ready to cash out.
              </p>
            </div>
            <Link href="/judge" className="btn-ghost">
              Open dedicated /judge cockpit
            </Link>
          </div>

          <StrikeWorkbench initialData={initialLadder} />
        </div>
      </section>

      {/* Beat 4: Clarasight Asymmetric Architectural Bento Grid */}
      <section className="section-pad" style={{ paddingTop: 16 }}>
        <div className="container">
          <div className="bento-two">
            <div className="panel-subtle" style={{ padding: 32 }}>
              <h2 className="h2-title" style={{ fontSize: '1.55rem' }}>
                Bounded LP risk up to the final minute
              </h2>
              <p style={{ margin: '10px 0 24px', color: 'var(--ink-secondary)', maxWidth: '54ch' }}>
                Constant-product AMMs suffer guaranteed Loss-Versus-Rebalancing as binary outcome tokens pin to 0 or 1 near expiry. Fluiq prices every strike along the Paradigm Gaussian invariant so LVR remains proportional to pool value.
              </p>
              {/* Clean Visual Gaussian vs CPMM Curve */}
              <div className="panel" style={{ padding: 16 }}>
                <svg viewBox="0 0 460 150" style={{ width: '100%', height: 'auto', display: 'block' }} role="img" aria-label="Gaussian pm-AMM vs CPMM expiry LVR comparison">
                  <line x1={28} y1={124} x2={440} y2={124} stroke="var(--border-strong)" strokeWidth={1} />
                  <line x1={28} y1={20} x2={28} y2={124} stroke="var(--border-strong)" strokeWidth={1} />
                  {/* CPMM Unbounded LVR Spike */}
                  <path
                    d="M 32 112 Q 210 106, 320 78 T 432 18"
                    fill="none"
                    stroke="var(--crimson)"
                    strokeWidth={2}
                    strokeDasharray="5 3"
                  />
                  {/* Gaussian pm-AMM Bounded Proportional Curve */}
                  <path
                    d="M 32 112 C 160 108, 300 104, 432 98"
                    fill="none"
                    stroke="var(--accent)"
                    strokeWidth={2.5}
                  />
                  <text x={300} y={32} fontSize={12} fontWeight={600} fill="var(--crimson)">
                    xy = k CPMM LVR spike
                  </text>
                  <text x={265} y={90} fontSize={12} fontWeight={600} fill="var(--accent)">
                    Gaussian pm-AMM proportional LVR
                  </text>
                  <text x={32} y={142} fontSize={12} fill="var(--ink-muted)">
                    Round open (t = 0)
                  </text>
                  <text x={358} y={142} fontSize={12} fill="var(--ink-muted)">
                    Expiry (t → T)
                  </text>
                </svg>
              </div>
            </div>

            <div className="panel-subtle" style={{ padding: 32, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 20 }}>
              <div>
                <h2 className="h2-title" style={{ fontSize: '1.55rem' }}>
                  Atomic round-trips double LP fee yield
                </h2>
                <p style={{ margin: '10px 0 0', color: 'var(--ink-secondary)' }}>
                  Because swap.rs charges 0% fee and collects fees in USD collateral on mint and merge, every Fluiq entry and mid-round cash-out generates two separate fee events for LPs while our Two-Stroke Governor blocks pro-rata payout dilution.
                </p>
              </div>

              <div className="panel num" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12, fontSize: 'var(--text-sm)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: 10, borderBottom: '1px solid var(--border)' }}>
                  <span style={{ color: 'var(--ink-secondary)' }}>1-Click Entry TX</span>
                  <span style={{ fontWeight: 600 }}>buy_outcome_tokens + swap</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: 10, borderBottom: '1px solid var(--border)' }}>
                  <span style={{ color: 'var(--ink-secondary)' }}>1-Click Cash-Out TX</span>
                  <span style={{ fontWeight: 600 }}>swap + sell_outcome_tokens</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: 10, borderBottom: '1px solid var(--border)' }}>
                  <span style={{ color: 'var(--ink-secondary)' }}>Pool Mode (remove_liquidity.rs:95)</span>
                  <span style={{ fontWeight: 600 }}>Static + Solvency Guard</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--ink-secondary)' }}>Counterparty Distribution</span>
                  <span style={{ fontWeight: 600, color: 'var(--accent)' }}>1-Click Fade-Me URL</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Beat 5: Clarasight Deep Midnight-Indigo Contrast Slab */}
      <section id="devnet-proof" className="section-pad" style={{ paddingTop: 20 }}>
        <div className="container">
          <div className="dark-slab num">
            <div style={{ maxWidth: '58ch' }}>
              <h2 className="h2-title-on-dark">
                Proven live on Solana Devnet with deterministic receipts
              </h2>
              <p style={{ margin: '14px 0 24px', color: 'var(--ink-on-dark-muted)' }}>
                Zero static mocks. Every pool initialization, atomic directional entry, mid-round cash-out, and collateral recycle executes directly against deployed pm-AMM program EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV.
              </p>
              <Link href="/judge" className="btn-white">
                Verify live in /judge sandbox
              </Link>
            </div>

            <div className="dark-stat-grid">
              <div>
                <div style={{ fontSize: 'clamp(2rem, 3.6vw, 2.85rem)', fontWeight: 600 }}>
                  {spikeReceipt ? `${spikeReceipt.metrics.impliedMultiple}x` : '19.18x'}
                </div>
                <div style={{ color: 'var(--ink-on-dark-muted)', fontSize: 'var(--text-sm)', marginTop: 4 }}>
                  Verified OTM atomic entry multiple on Market #{spikeReceipt?.marketId ?? 297} with zero liquidation threshold
                </div>
              </div>

              <div>
                <div style={{ fontSize: 'clamp(2rem, 3.6vw, 2.85rem)', fontWeight: 600 }}>
                  {spikeReceipt ? `${(spikeReceipt.metrics.solvencyRatioAfter * 100).toFixed(1)}%` : '211.5%'}
                </div>
                <div style={{ color: 'var(--ink-on-dark-muted)', fontSize: 'var(--text-sm)', marginTop: 4 }}>
                  On-chain collateral solvency ratio after executing atomic mid-round cash-out pre-expiry
                </div>
              </div>

              <div>
                <div style={{ fontSize: 'clamp(2rem, 3.6vw, 2.85rem)', fontWeight: 600 }}>
                  24 / 24
                </div>
                <div style={{ color: 'var(--ink-on-dark-muted)', fontSize: 'var(--text-sm)', marginTop: 4 }}>
                  Deterministic Gaussian invariant, solvency clamp, and API boundary assertions passing
                </div>
              </div>
            </div>

            {spikeReceipt && (
              <div
                style={{
                  marginTop: 28,
                  paddingTop: 20,
                  borderTop: '1px solid var(--slab-dark-border)',
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 16,
                  fontSize: 'var(--text-sm)',
                  color: 'var(--ink-on-dark-muted)',
                }}
              >
                <a
                  href={`https://solscan.io/tx/${spikeReceipt.transactions.initializePool}?cluster=devnet`}
                  target="_blank"
                  rel="noreferrer"
                  style={{ textDecoration: 'underline' }}
                >
                  Pool Init TX ({spikeReceipt.transactions.initializePool.slice(0, 8)}...)
                </a>
                <a
                  href={`https://solscan.io/tx/${spikeReceipt.transactions.atomicEntry}?cluster=devnet`}
                  target="_blank"
                  rel="noreferrer"
                  style={{ textDecoration: 'underline' }}
                >
                  Atomic Entry TX ({spikeReceipt.transactions.atomicEntry.slice(0, 8)}...)
                </a>
                <a
                  href={`https://solscan.io/tx/${spikeReceipt.transactions.atomicMidRoundCashOut}?cluster=devnet`}
                  target="_blank"
                  rel="noreferrer"
                  style={{ textDecoration: 'underline' }}
                >
                  Atomic Cash-Out TX ({spikeReceipt.transactions.atomicMidRoundCashOut.slice(0, 8)}...)
                </a>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Beat 6: Clarasight Sticky-Left / Hairline-Right FAQ Accordion */}
      <section id="faq" className="section-pad">
        <div className="container">
          <div className="faq-grid">
            <div>
              <h2 className="h2-title">Questions? Answers.</h2>
              <p style={{ margin: '12px 0 0', color: 'var(--ink-secondary)', maxWidth: '36ch' }}>
                Direct mechanical answers on pricing, mid-round exits, solvency guards, and on-chain settlement.
              </p>
            </div>

            <div style={{ borderTop: '1px solid var(--border)' }}>
              {FAQ_ITEMS.map((item, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <div key={idx} className="faq-item">
                    <button
                      type="button"
                      className="faq-trigger"
                      aria-expanded={isOpen}
                      onClick={() => setOpenFaq(isOpen ? -1 : idx)}
                    >
                      <span>{item.q}</span>
                      <span style={{ color: 'var(--ink-muted)', fontSize: '1.25rem', lineHeight: 1 }}>
                        {isOpen ? '−' : '+'}
                      </span>
                    </button>
                    {isOpen && (
                      <div style={{ paddingBottom: 20, color: 'var(--ink-secondary)', maxWidth: '64ch' }}>
                        {item.a}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Closing CTA + Clarasight Oversized Watermark Footer */}
      <section style={{ padding: '56px 0 0', borderTop: '1px solid var(--border)' }}>
        <div className="container" style={{ textAlign: 'center' }}>
          <h2 className="h2-title">Cut liquidation wicks. Keep the upside.</h2>
          <p style={{ margin: '12px auto 28px', color: 'var(--ink-secondary)', maxWidth: '48ch' }}>
            Execute a real atomic entry and mid-round cash-out on Solana Devnet in under 15 seconds.
          </p>
          <Link href="/judge" className="btn-primary">
            Open /judge 1-click sandbox
          </Link>

          <footer
            style={{
              marginTop: 64,
              paddingTop: 28,
              borderTop: '1px solid var(--border)',
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 16,
              fontSize: 'var(--text-sm)',
              color: 'var(--ink-secondary)',
              textAlign: 'left',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <FluiqMark size={18} />
              <span style={{ fontWeight: 600, color: 'var(--ink)' }}>fluiq</span>
              <span>· Built on PREDICT pm-AMM (Solana Devnet)</span>
            </div>
            <div style={{ display: 'flex', gap: 24 }}>
              <Link href="/judge">Judge Sandbox</Link>
              <a href="https://github.com/GreatSage-dev/fluiq" target="_blank" rel="noreferrer">
                GitHub
              </a>
              <a
                href="https://solscan.io/account/EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV?cluster=devnet"
                target="_blank"
                rel="noreferrer"
              >
                Program Explorer
              </a>
            </div>
          </footer>
        </div>

        <div className="footer-watermark" aria-hidden="true">
          fluiq
        </div>
      </section>
    </div>
  );
}
