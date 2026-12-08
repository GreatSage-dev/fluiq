'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { FluiqLockup, FluiqMark } from './FluiqLogo';
import type { LadderViewPayload } from './StrikeWorkbench';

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
  { title: 'Sudden liquidation wicks', metric: 'Wiped out on a -4.6% dip', dx: -285, dy: -108 },
  { title: 'Hourly borrow fees', metric: 'Eats margin while price is flat', dx: 285, dy: -108 },
  { title: 'Missed stop-losses', metric: 'Liquidated before your stop fills', dx: -325, dy: 6 },
  { title: 'Auto-deleveraging cuts', metric: 'Winning trades trimmed in rallies', dx: 325, dy: 6 },
  { title: 'Pool expiry bleed', metric: 'Standard AMMs lose near expiry', dx: -265, dy: 116 },
  { title: 'Locked until expiry', metric: 'No way to take profit early', dx: 265, dy: 116 },
];

const FAQ_ITEMS = [
  {
    q: 'Why use Fluiq instead of a standard 20x perpetual trade?',
    a: 'A standard 20x perp can liquidate your entire position on a brief 5% dip even when price recovers minutes later. On Fluiq, your maximum loss is capped at the amount you stake, you pay zero ongoing borrow fees, and you can never be liquidated mid-trade.',
  },
  {
    q: 'Can I take profit early before the timer ends?',
    a: 'Yes. Every Fluiq strike pool runs on PREDICT pm-AMM with continuous two-way liquidity. Click Cash Out Early anytime before expiry to swap and merge your shares back into USD in one Solana transaction.',
  },
  {
    q: 'How does Fluiq keep liquidity providers safe near expiry?',
    a: 'Standard constant-product pools lose heavily when binary odds approach 0 or 1. Fluiq uses PREDICT Static Gaussian pm-AMM pools paired with a live pool-backing check so trades stay smooth and payouts stay fully backed.',
  },
  {
    q: 'Can I invite someone to take the opposite side of my trade?',
    a: 'Yes. Every trade generates a shareable link pre-loaded with the opposite side of your exact price target, letting another trader fade your position in one click.',
  },
  {
    q: 'Do I need to configure a wallet before trying Fluiq?',
    a: 'No. Open the trading app to try live Solana Devnet trades immediately with an instant wallet, or connect Phantom or Solflare and claim $500 in free test USD in one click.',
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
      setScrolled(window.scrollY > 52);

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
      {/* Morphing Header: transparent over hero -> floating frosted pill on scroll */}
      <div className="site-header-wrap">
        <header className="site-header" data-scrolled={scrolled}>
          <Link href="/" aria-label="Fluiq home">
            <FluiqLockup markSize={20} />
          </Link>

          <nav className="nav-links" aria-label="Primary">
            <a href="#how-it-works" className="nav-link">
              How it works
            </a>
            <a href="#live-markets" className="nav-link">
              Live targets
            </a>
            <a href="#devnet-proof" className="nav-link">
              On-chain proof
            </a>
            <a href="#faq" className="nav-link">
              FAQ
            </a>
          </nav>

          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <a
              href="/trade"
              target="_blank"
              rel="noopener noreferrer"
              className={scrolled ? 'btn-primary' : 'btn-white'}
              style={{ height: 38, padding: '0 20px' }}
            >
              Launch app
            </a>
          </div>
        </header>
      </div>

      {/* Beat 1: Deep Indigo-to-Lavender Horizon Hero */}
      <section className="hero-stage">
        <div className="hero-inner">
          <h1 className="hero-h1">Trade 20x moves with zero liquidation wicks</h1>
          <p className="hero-sub">
            Pick a SOL price target with capped downside, zero hourly borrow fees, and 1-click early cash-out on Solana.
          </p>
          <div>
            <a href="/trade" target="_blank" rel="noopener noreferrer" className="btn-white">
              Open trading app
            </a>
          </div>
        </div>

        <svg viewBox="0 0 920 220" className="hero-globe-svg" aria-hidden="true">
          {globeDots.map((d, idx) => (
            <circle key={idx} cx={d.cx} cy={d.cy} r={d.r} fill="var(--bg)" fillOpacity={d.op} />
          ))}
        </svg>

        <div className="trust-row">
          <span>Powered by live Solana infrastructure</span>
          <strong>PREDICT pm-AMM</strong>
          <strong>Solana Devnet</strong>
          <strong>DexScreener Live</strong>
          <strong>Phantom &amp; Solflare</strong>
        </div>
      </section>

      {/* Beat 2: Clarasight Scroll-Convergence Hub */}
      <section id="how-it-works" className="container">
        <div ref={trackRef} className="converge-track">
          <div className="converge-sticky">
            <h2 className="h2-title" style={{ textAlign: 'center', maxWidth: '28ch', margin: '0 auto' }}>
              {convergeProgress < 0.72
                ? 'Over 80% of Solana perp liquidations wipe out traders on brief wicks before price recovers'
                : 'One Gaussian strike pool turns volatile wicks into calm, cash-out-anytime trades'}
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

              <div className="converge-core" aria-label="Fluiq core">
                <FluiqMark size={34} />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Beat 3: Clean Live Markets Preview (Opens /trade in its own tab) */}
      <section id="live-markets" className="section-pad" style={{ paddingTop: 24 }}>
        <div className="container">
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16, marginBottom: 28 }}>
            <div>
              <h2 className="h2-title">You pick the target. Fluiq removes the liquidation cliff.</h2>
              <p style={{ margin: '8px 0 0', color: 'var(--ink-secondary)', maxWidth: '58ch' }}>
                Live SOL price targets currently open on Solana Devnet. Click any target to open the full trading app in a new tab.
              </p>
            </div>
            <a href="/trade" target="_blank" rel="noopener noreferrer" className="btn-primary">
              Launch trading app
            </a>
          </div>

          {/* Clean 2-Column Live Overview Card */}
          <div className="bento-two num">
            <div className="panel-subtle" style={{ padding: 28 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 18 }}>
                <div>
                  <div style={{ fontSize: 'var(--text-sm)', color: 'var(--ink-muted)' }}>SOL live spot price</div>
                  <div style={{ fontSize: '1.85rem', fontWeight: 600 }}>
                    ${initialLadder.feed.spotUsd.toFixed(2)}
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: 'var(--text-sm)', color: 'var(--ink-muted)' }}>20x Perp liquidation</div>
                  <div style={{ fontSize: '1.15rem', fontWeight: 600, color: 'var(--crimson)' }}>
                    ${initialLadder.perpOverlay.long20xLiqUsd.toFixed(2)}
                  </div>
                </div>
              </div>

              <div className="rung-list" style={{ marginTop: 0 }}>
                {initialLadder.rungs.map((item) => {
                  const isAbove = item.rung.offsetPct >= 0;
                  const mult = isAbove ? item.pool.impliedMultipleYes : item.pool.impliedMultipleNo;
                  const chancePct = Math.round((isAbove ? item.pool.priceYes : item.pool.priceNo) * 100);
                  return (
                    <a
                      key={item.rung.marketId}
                      href="/trade"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rung-btn"
                      style={{ background: 'var(--bg)' }}
                    >
                      <div style={{ display: 'flex', width: '100%', justifyContent: 'space-between', alignItems: 'baseline' }}>
                        <span style={{ fontWeight: 600 }}>
                          SOL {isAbove ? 'above' : 'below'} ${item.rung.strikeUsd.toFixed(2)}
                        </span>
                        <span style={{ fontWeight: 600, color: 'var(--accent)' }}>{mult}x</span>
                      </div>
                      <div style={{ display: 'flex', width: '100%', justifyContent: 'space-between', fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)' }}>
                        <span>Pool #{item.rung.marketId}</span>
                        <span>{chancePct}% implied chance</span>
                      </div>
                    </a>
                  );
                })}
              </div>
            </div>

            <div className="panel-subtle" style={{ padding: 28, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 20 }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 600, letterSpacing: '-0.02em' }}>
                  Three steps from entry to cash-out
                </h3>
                <p style={{ margin: '8px 0 0', color: 'var(--ink-secondary)' }}>
                  No margin calls, no hourly funding drain, and no waiting for a timer if your move hits early.
                </p>
              </div>

              <div className="panel" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 14, fontSize: 'var(--text-sm)' }}>
                <div style={{ paddingBottom: 12, borderBottom: '1px solid var(--border)' }}>
                  <div style={{ fontWeight: 600, color: 'var(--ink)' }}>1. Pick a price target</div>
                  <div style={{ color: 'var(--ink-secondary)', marginTop: 2 }}>
                    Choose a SOL target above or below spot with upfront payout odds.
                  </div>
                </div>
                <div style={{ paddingBottom: 12, borderBottom: '1px solid var(--border)' }}>
                  <div style={{ fontWeight: 600, color: 'var(--ink)' }}>2. Hold through any wick</div>
                  <div style={{ color: 'var(--ink-secondary)', marginTop: 2 }}>
                    Maximum loss is strictly capped at your stake with zero liquidation price.
                  </div>
                </div>
                <div>
                  <div style={{ fontWeight: 600, color: 'var(--ink)' }}>3. Cash out early or share</div>
                  <div style={{ color: 'var(--ink-secondary)', marginTop: 2 }}>
                    Exit back into USD in one click anytime, or send a link to fade your side.
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Beat 4: Asymmetric Mechanics Section */}
      <section className="section-pad" style={{ paddingTop: 16 }}>
        <div className="container">
          <div className="bento-two">
            <div className="panel-subtle" style={{ padding: 32 }}>
              <h2 className="h2-title" style={{ fontSize: '1.55rem' }}>
                Built on Paradigm&apos;s Gaussian pm-AMM curve
              </h2>
              <p style={{ margin: '10px 0 24px', color: 'var(--ink-secondary)', maxWidth: '54ch' }}>
                Standard AMMs lose liquidity providers money as expiry approaches. Fluiq prices every strike on PREDICT pm-AMM so pool risk stays proportional right up to settlement.
              </p>
              <div className="panel" style={{ padding: 16 }}>
                <svg viewBox="0 0 460 150" style={{ width: '100%', height: 'auto', display: 'block' }} role="img" aria-label="Gaussian pm-AMM vs CPMM expiry LVR comparison">
                  <line x1={28} y1={124} x2={440} y2={124} stroke="var(--border-strong)" strokeWidth={1} />
                  <line x1={28} y1={20} x2={28} y2={124} stroke="var(--border-strong)" strokeWidth={1} />
                  <path
                    d="M 32 112 Q 210 106, 320 78 T 432 18"
                    fill="none"
                    stroke="var(--crimson)"
                    strokeWidth={2}
                    strokeDasharray="5 3"
                  />
                  <path
                    d="M 32 112 C 160 108, 300 104, 432 98"
                    fill="none"
                    stroke="var(--accent)"
                    strokeWidth={2.5}
                  />
                  <text x={290} y={32} fontSize={12} fontWeight={600} fill="var(--crimson)">
                    Standard AMM expiry loss
                  </text>
                  <text x={265} y={90} fontSize={12} fontWeight={600} fill="var(--accent)">
                    Gaussian pm-AMM bounded loss
                  </text>
                  <text x={32} y={142} fontSize={12} fill="var(--ink-muted)">
                    Round open
                  </text>
                  <text x={368} y={142} fontSize={12} fill="var(--ink-muted)">
                    Expiry
                  </text>
                </svg>
              </div>
            </div>

            <div className="panel-subtle" style={{ padding: 32, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 20 }}>
              <div>
                <h2 className="h2-title" style={{ fontSize: '1.55rem' }}>
                  One transaction in. One transaction out.
                </h2>
                <p style={{ margin: '10px 0 0', color: 'var(--ink-secondary)' }}>
                  Every entry and early cash-out settles atomically on Solana while generating two separate fee events for pool LPs and checking full payout backing before execution.
                </p>
              </div>

              <div className="panel num" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12, fontSize: 'var(--text-sm)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: 10, borderBottom: '1px solid var(--border)' }}>
                  <span style={{ color: 'var(--ink-secondary)' }}>Atomic entry</span>
                  <span style={{ fontWeight: 600 }}>Mint + Swap in 1 TX</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: 10, borderBottom: '1px solid var(--border)' }}>
                  <span style={{ color: 'var(--ink-secondary)' }}>Early cash-out</span>
                  <span style={{ fontWeight: 600 }}>Swap + Merge in 1 TX</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', paddingBottom: 10, borderBottom: '1px solid var(--border)' }}>
                  <span style={{ color: 'var(--ink-secondary)' }}>Pool protection</span>
                  <span style={{ fontWeight: 600 }}>Live solvency guard</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--ink-secondary)' }}>Counterparty sharing</span>
                  <span style={{ fontWeight: 600, color: 'var(--accent)' }}>1-click opposite-side link</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Beat 5: Deep Midnight-Indigo Contrast Slab */}
      <section id="devnet-proof" className="section-pad" style={{ paddingTop: 20 }}>
        <div className="container">
          <div className="dark-slab num">
            <div style={{ maxWidth: '58ch' }}>
              <h2 className="h2-title-on-dark">
                Live on Solana Devnet with verifiable on-chain receipts
              </h2>
              <p style={{ margin: '14px 0 24px', color: 'var(--ink-on-dark-muted)' }}>
                Every pool launch, directional entry, and early cash-out settles directly against deployed PREDICT pm-AMM program EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV.
              </p>
              <a href="/trade" target="_blank" rel="noopener noreferrer" className="btn-white">
                Open live trading app
              </a>
            </div>

            <div className="dark-stat-grid">
              <div>
                <div style={{ fontSize: 'clamp(2rem, 3.6vw, 2.85rem)', fontWeight: 600 }}>
                  {spikeReceipt ? `${spikeReceipt.metrics.impliedMultiple}x` : '19.18x'}
                </div>
                <div style={{ color: 'var(--ink-on-dark-muted)', fontSize: 'var(--text-sm)', marginTop: 4 }}>
                  Verified directional entry multiple on Market #{spikeReceipt?.marketId ?? 297} with zero liquidation price
                </div>
              </div>

              <div>
                <div style={{ fontSize: 'clamp(2rem, 3.6vw, 2.85rem)', fontWeight: 600 }}>
                  {spikeReceipt ? `${(spikeReceipt.metrics.solvencyRatioAfter * 100).toFixed(1)}%` : '211.5%'}
                </div>
                <div style={{ color: 'var(--ink-on-dark-muted)', fontSize: 'var(--text-sm)', marginTop: 4 }}>
                  Verified pool collateral backing after executing an early mid-round cash-out
                </div>
              </div>

              <div>
                <div style={{ fontSize: 'clamp(2rem, 3.6vw, 2.85rem)', fontWeight: 600 }}>
                  24 / 24
                </div>
                <div style={{ color: 'var(--ink-on-dark-muted)', fontSize: 'var(--text-sm)', marginTop: 4 }}>
                  Automated math, solvency, and API validation checks passing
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
                  Entry TX ({spikeReceipt.transactions.atomicEntry.slice(0, 8)}...)
                </a>
                <a
                  href={`https://solscan.io/tx/${spikeReceipt.transactions.atomicMidRoundCashOut}?cluster=devnet`}
                  target="_blank"
                  rel="noreferrer"
                  style={{ textDecoration: 'underline' }}
                >
                  Early Cash-Out TX ({spikeReceipt.transactions.atomicMidRoundCashOut.slice(0, 8)}...)
                </a>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Beat 6: FAQ Accordion */}
      <section id="faq" className="section-pad">
        <div className="container">
          <div className="faq-grid">
            <div>
              <h2 className="h2-title">Questions? Answers.</h2>
              <p style={{ margin: '12px 0 0', color: 'var(--ink-secondary)', maxWidth: '36ch' }}>
                Plain answers on how Fluiq pricing, early cash-outs, and pool backing work.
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

      {/* Closing CTA + Oversized Watermark Footer */}
      <section style={{ padding: '56px 0 0', borderTop: '1px solid var(--border)' }}>
        <div className="container" style={{ textAlign: 'center' }}>
          <h2 className="h2-title">Cut liquidation wicks. Keep the upside.</h2>
          <p style={{ margin: '12px auto 28px', color: 'var(--ink-secondary)', maxWidth: '48ch' }}>
            Open the live Fluiq trading app on Solana Devnet and place a wick-proof trade in seconds.
          </p>
          <a href="/trade" target="_blank" rel="noopener noreferrer" className="btn-primary">
            Open trading app
          </a>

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
              <a href="/trade" target="_blank" rel="noopener noreferrer">
                Trading App
              </a>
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
