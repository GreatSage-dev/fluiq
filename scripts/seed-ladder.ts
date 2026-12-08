import { rollStrikeLadder, getLiveLadderView } from '../src/core/ladderStore';

async function main() {
  const durationSec = Number(process.argv[2] || 43200);
  console.log(`[1/2] Rolling 4-strike SOL ladder (${durationSec}s) on Solana Devnet...`);
  const rolled = await rollStrikeLadder(durationSec);
  console.log('RESOLVED_COUNT:', rolled.state.recentResolutions.length);
  console.log(
    'SEEDED RUNGS:',
    rolled.state.rungs.map((r) => `#${r.marketId} $${r.strikeUsd} (${r.seededPriceBps}bps)`).join(', '),
  );
  console.log('[2/2] Verifying live ladder view...');
  const view = await getLiveLadderView();
  console.log(
    `LIVE LADDER READY: ${view.rungs.length} pools | SOL=$${view.feed.spotUsd.toFixed(2)} | 20xLongLiq=$${view.perpOverlay.long20xLiqUsd}`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error('SEED LADDER ERROR:', err);
  process.exit(1);
});
