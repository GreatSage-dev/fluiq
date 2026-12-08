import fs from 'node:fs';
import path from 'node:path';
import { getLiveLadderView } from '@/core/ladderStore';
import { LandingExperience } from '@/components/LandingExperience';

export const dynamic = 'force-dynamic';

function readSpikeReceipt() {
  try {
    const p = path.join(process.cwd(), 'evidence', 'devnet-spike.json');
    if (!fs.existsSync(p)) return null;
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

export default async function HomePage() {
  const [initialLadder, spikeReceipt] = await Promise.all([
    getLiveLadderView(),
    Promise.resolve(readSpikeReceipt()),
  ]);

  return <LandingExperience initialLadder={initialLadder} spikeReceipt={spikeReceipt} />;
}
