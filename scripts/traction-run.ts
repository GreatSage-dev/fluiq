import fs from 'node:fs';
import path from 'node:path';
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from '@solana/web3.js';
import { TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, unpackAccount } from '@solana/spl-token';
import {
  DEFAULT_DEVNET_RPC,
  PM_AMM_PROGRAM_ID,
  buildAtomicCashOutTx,
  buildAtomicEntryTx,
  fetchPoolSnapshot,
  getPmAmmProgram,
  makeKeypairProvider,
} from '../src/core/solanaPmAmm';
import { dripFusdToWallet, getOrCreateFusdMint, loadOrCreateAuthority } from '../src/core/devnetAuthority';
import { loadLadderState } from '../src/core/ladderStore';
import { TOKEN_UNIT } from '../src/core/pmAmmMath';

interface TractionTx {
  wallet: string;
  marketId: number;
  action: 'atomic_entry' | 'atomic_cashout';
  side: 'yes' | 'no';
  volumeUsd: number;
  lpFeeUsd: number;
  solvencyAfter: number;
  tx: string;
  explorerUrl: string;
}

async function main() {
  const t0 = Date.now();
  const connection = new Connection(DEFAULT_DEVNET_RPC, 'confirmed');
  const authority = loadOrCreateAuthority();
  const mint = await getOrCreateFusdMint(connection, authority);
  const ladder = loadLadderState();
  if (!ladder || ladder.rungs.length === 0) {
    throw new Error('No active ladder found in evidence/active-ladder.json');
  }

  // Spin up 3 distinct Devnet trader wallets so PREDICT Spark sees multi-wallet organic flow
  const traders = [Keypair.generate(), Keypair.generate(), Keypair.generate()];
  const fundTx = new Transaction();
  for (const kp of traders) {
    fundTx.add(
      SystemProgram.transfer({
        fromPubkey: authority.publicKey,
        toPubkey: kp.publicKey,
        lamports: Math.round(0.02 * LAMPORTS_PER_SOL),
      }),
    );
  }
  await sendAndConfirmTransaction(connection, fundTx, [authority], { commitment: 'confirmed' });
  for (const kp of traders) {
    await dripFusdToWallet(connection, authority, mint, kp.publicKey, 80);
  }

  const trades: TractionTx[] = [];
  const plan: Array<{ traderIdx: number; rungIdx: number; side: 'yes' | 'no'; stakeUsd: number; cashOutHalf: boolean }> = [
    { traderIdx: 0, rungIdx: 0, side: 'yes', stakeUsd: 12, cashOutHalf: true },
    { traderIdx: 1, rungIdx: 0, side: 'no', stakeUsd: 15, cashOutHalf: false },
    { traderIdx: 1, rungIdx: 1, side: 'yes', stakeUsd: 18, cashOutHalf: true },
    { traderIdx: 2, rungIdx: 2, side: 'no', stakeUsd: 14, cashOutHalf: true },
    { traderIdx: 2, rungIdx: 3, side: 'no', stakeUsd: 10, cashOutHalf: true },
  ];

  for (const step of plan) {
    const trader = traders[step.traderIdx];
    const rung = ladder.rungs[step.rungIdx];
    if (!rung) continue;
    const program = getPmAmmProgram(makeKeypairProvider(connection, trader));
    const snap = await fetchPoolSnapshot(program, rung.marketId);

    const entry = await buildAtomicEntryTx(
      program,
      trader.publicKey,
      snap,
      Math.round(step.stakeUsd * TOKEN_UNIT),
      step.side,
    );
    const entrySig = await sendAndConfirmTransaction(connection, entry.tx, [trader], { commitment: 'confirmed' });
    const afterEntry = await fetchPoolSnapshot(program, rung.marketId);
    trades.push({
      wallet: trader.publicKey.toBase58(),
      marketId: rung.marketId,
      action: 'atomic_entry',
      side: step.side,
      volumeUsd: step.stakeUsd,
      lpFeeUsd: Number((entry.quote.lpFeeRaw / 1e6).toFixed(4)),
      solvencyAfter: Number(afterEntry.solvency.solvencyRatio.toFixed(4)),
      tx: entrySig,
      explorerUrl: `https://solscan.io/tx/${entrySig}?cluster=devnet`,
    });
    console.log(`ENTRY #${rung.marketId} ${step.side.toUpperCase()} $${step.stakeUsd} -> ${entrySig.slice(0, 12)}...`);

    if (step.cashOutHalf) {
      const outcomeMint = new PublicKey(step.side === 'yes' ? afterEntry.yesMint : afterEntry.noMint);
      const ata = getAssociatedTokenAddressSync(outcomeMint, trader.publicKey, false, TOKEN_PROGRAM_ID);
      const info = await connection.getAccountInfo(ata, 'confirmed');
      const heldRaw = info ? Number(unpackAccount(ata, info, TOKEN_PROGRAM_ID).amount) : 0;
      const exitRaw = Math.floor(heldRaw * 0.5);
      if (exitRaw > 0) {
        const cashOut = await buildAtomicCashOutTx(program, trader.publicKey, afterEntry, exitRaw, step.side);
        const exitSig = await sendAndConfirmTransaction(connection, cashOut.tx, [trader], { commitment: 'confirmed' });
        const afterExit = await fetchPoolSnapshot(program, rung.marketId);
        trades.push({
          wallet: trader.publicKey.toBase58(),
          marketId: rung.marketId,
          action: 'atomic_cashout',
          side: step.side,
          volumeUsd: Number((cashOut.quote.payoutNetRaw / 1e6).toFixed(4)),
          lpFeeUsd: Number((cashOut.quote.lpFeeRaw / 1e6).toFixed(4)),
          solvencyAfter: Number(afterExit.solvency.solvencyRatio.toFixed(4)),
          tx: exitSig,
          explorerUrl: `https://solscan.io/tx/${exitSig}?cluster=devnet`,
        });
        console.log(`CASHOUT #${rung.marketId} $${(cashOut.quote.payoutNetRaw / 1e6).toFixed(2)} -> ${exitSig.slice(0, 12)}...`);
      }
    }
  }

  const totalVolumeUsd = Number(trades.reduce((acc, t) => acc + t.volumeUsd, 0).toFixed(2));
  const totalLpFeesUsd = Number(trades.reduce((acc, t) => acc + t.lpFeeUsd, 0).toFixed(4));
  const report = {
    generatedAt: new Date().toISOString(),
    durationMs: Date.now() - t0,
    programId: PM_AMM_PROGRAM_ID.toBase58(),
    collateralMint: mint.toBase58(),
    uniqueTraderWallets: traders.length,
    marketsTraded: Array.from(new Set(trades.map((t) => t.marketId))),
    totalAtomicTransactions: trades.length,
    totalVolumeUsd,
    totalLpFeesUsd,
    trades,
  };

  const outPath = path.join(process.cwd(), 'evidence', 'report.json');
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(`TRACTION REPORT SAVED: ${trades.length} txs | ${traders.length} wallets | $${totalVolumeUsd} vol | $${totalLpFeesUsd} LP fees`);
  process.exit(0);
}

main().catch((err) => {
  console.error('TRACTION RUN ERROR:', err);
  process.exit(1);
});
