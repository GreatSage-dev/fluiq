import Link from 'next/link';
import { getLiveLadderView } from '@/core/ladderStore';
import { FluiqLockup } from '@/components/FluiqLogo';
import { StrikeWorkbench } from '@/components/StrikeWorkbench';

export const dynamic = 'force-dynamic';

export default async function JudgePage() {
  const initialLadder = await getLiveLadderView();

  return (
    <main style={{ minHeight: '100vh', background: 'var(--bg)', paddingBottom: 64 }}>
      <header
        style={{
          borderBottom: '1px solid var(--border)',
          background: 'var(--bg)',
        }}
      >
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
          <Link href="/" aria-label="Back to Fluiq landing page">
            <FluiqLockup markSize={20} />
          </Link>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16, fontSize: 'var(--text-sm)' }}>
            <span style={{ color: 'var(--ink-secondary)' }}>Zero-Wallet Evaluator Cockpit (Pre-Funded Devnet)</span>
            <Link href="/" className="btn-ghost" style={{ height: 34, padding: '0 14px' }}>
              Landing view
            </Link>
          </div>
        </div>
      </header>

      <div className="container" style={{ paddingTop: 28 }}>
        <div style={{ marginBottom: 24, display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16 }}>
          <div>
            <h1 style={{ margin: 0, fontSize: 'clamp(1.6rem, 2.8vw, 2.2rem)', fontWeight: 600, letterSpacing: '-0.03em' }}>
              15-Second Judge Verification Cockpit
            </h1>
            <p style={{ margin: '6px 0 0', color: 'var(--ink-secondary)', maxWidth: '68ch' }}>
              1. Click Replay -5.2% flash wick to see a 20x linear perp wipe out while Fluiq survives. 2. Click Enter to broadcast a real atomic buy + swap tx on Solana Devnet. 3. Click 1-Click Cash-Out or Test 422 Refusal Gate to verify both strokes of the governor.
            </p>
          </div>
        </div>

        <StrikeWorkbench initialData={initialLadder} compactJudgeHeader />
      </div>
    </main>
  );
}
