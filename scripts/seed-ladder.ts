import { rollStrikeLadder, getLiveLadderView } from '../src/core/ladderStore';

async function main() {
  console.log('[1/2] Rolling 4-strike SOL ladder on Solana Devnet...');
  const rolled = await rollStrikeLadder(3600);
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
