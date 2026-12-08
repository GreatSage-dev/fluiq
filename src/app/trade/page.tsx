import Link from 'next/link';
import { getLiveLadderView } from '@/core/ladderStore';
import { FluiqLockup } from '@/components/FluiqLogo';
import { StrikeWorkbench } from '@/components/StrikeWorkbench';

export const dynamic = 'force-dynamic';

export default async function TradePage() {
  const initialLadder = await getLiveLadderView();

  return (
    <main style={{ minHeight: '100vh', background: 'var(--surface)', paddingBottom: 80 }}>
      <header style={{ borderBottom: '1px solid var(--border)', background: 'var(--bg)' }}>
        <div
          className="container"
          style={{
            height: 64,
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
            <span style={{ color: 'var(--ink-muted)' }}>Solana Devnet</span>
            <Link href="/" className="btn-ghost" style={{ height: 36, padding: '0 16px' }}>
              Overview
            </Link>
          </div>
        </div>
      </header>

      <div className="container" style={{ paddingTop: 32 }}>
        <StrikeWorkbench initialData={initialLadder} />
      </div>
    </main>
  );
}
