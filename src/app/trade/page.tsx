import Link from 'next/link';
import { getLiveLadderView } from '@/core/ladderStore';
import { FluiqLockup } from '@/components/FluiqLogo';
import { StrikeWorkbench } from '@/components/StrikeWorkbench';

export const dynamic = 'force-dynamic';

export default async function TradePage() {
  const initialLadder = await getLiveLadderView();

  return (
    <main style={{ minHeight: '100vh', background: 'var(--bg)', paddingBottom: 64 }}>
      <header style={{ borderBottom: '1px solid var(--border)', background: 'var(--bg)' }}>
        <div
          className="container"
          style={{
            height: 60,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 16,
          }}
        >
          <Link href="/" aria-label="Fluiq home">
            <FluiqLockup markSize={20} />
          </Link>
          <div style={{ display: 'flex', alignItems: 'center', gap: 20, fontSize: 'var(--text-sm)' }}>
            <span style={{ color: 'var(--ink-secondary)' }}>Solana Devnet · PREDICT pm-AMM</span>
            <Link href="/" className="btn-ghost" style={{ height: 34, padding: '0 14px' }}>
              Overview
            </Link>
          </div>
        </div>
      </header>

      <div className="container" style={{ paddingTop: 28 }}>
        <div style={{ marginBottom: 22 }}>
          <h1 style={{ margin: 0, fontSize: 'clamp(1.6rem, 2.6vw, 2.1rem)', fontWeight: 600, letterSpacing: '-0.03em' }}>
            SOL Wick-Proof Strike Grid
          </h1>
          <p style={{ margin: '6px 0 0', color: 'var(--ink-secondary)', maxWidth: '64ch' }}>
            Pick a price target, choose your trade amount, and cash out early anytime before expiry with zero liquidation risk.
          </p>
        </div>

        <StrikeWorkbench initialData={initialLadder} />
      </div>
    </main>
  );
}
