import fs from 'node:fs';
import path from 'node:path';
import { Connection, Keypair, LAMPORTS_PER_SOL, SystemProgram, Transaction, sendAndConfirmTransaction } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, unpackAccount } from '@solana/spl-token';
import {
  DEFAULT_DEVNET_RPC,
  PM_AMM_PROGRAM_ID,
  buildAtomicCashOutTx,
  buildAtomicEntryTx,
  createAndSeedStrikePool,
  deriveRegistryPda,
  fetchPoolSnapshot,
  getPmAmmProgram,
  makeKeypairProvider,
} from '../src/core/solanaPmAmm';
import { dripFusdToWallet, ensureSolBalance, getOrCreateFusdMint, loadOrCreateAuthority } from '../src/core/devnetAuthority';
import { fetchLiveAssetFeed } from '../src/core/marketData';
import { digitalStrikeProbBps, TOKEN_UNIT } from '../src/core/pmAmmMath';

async function main() {
  const t0 = Date.now();
  const connection = new Connection(DEFAULT_DEVNET_RPC, 'confirmed');
  const progInfo = await connection.getAccountInfo(PM_AMM_PROGRAM_ID);
  if (!progInfo || !progInfo.executable) {
    throw new Error(`pm-AMM program ${PM_AMM_PROGRAM_ID.toBase58()} not executable on ${DEFAULT_DEVNET_RPC}`);
  }

  const liveFeed = await fetchLiveAssetFeed('SOL');
  console.log(`[1/6] Live DexScreener SOL=$${liveFeed.spotUsd.toFixed(2)} | Liq=$${Math.round(liveFeed.dexLiquidityUsd).toLocaleString()}`);

  const authority = loadOrCreateAuthority();
  const solBal = await ensureSolBalance(connection, authority.publicKey, 0.35);
  console.log(`[2/6] Authority ${authority.publicKey.toBase58()} | Balance=${solBal.toFixed(3)} SOL`);
  if (solBal < 0.08) {
    throw new Error(
      `Authority ${authority.publicKey.toBase58()} needs >=0.1 Devnet SOL (faucet rate-limited). Fund via https://faucet.solana.com and re-run.`,
    );
  }

  const fusdMint = await getOrCreateFusdMint(connection, authority);
  console.log(`[3/6] Collateral Mint fUSD=${fusdMint.toBase58()}`);

  const provider = makeKeypairProvider(connection, authority);
  const program = getPmAmmProgram(provider);
  const [registryPda] = deriveRegistryPda();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const reg = await (program.account as any).registry.fetch(registryPda);
  console.log(`      pm-AMM Registry marketCount=${reg.marketCount.toString()}`);

  // Seed a 15-minute +1.2% OTM SOL strike pool at Black-Scholes digital fair odds
  const strikeUsd = Number((liveFeed.spotUsd * 1.012).toFixed(2));
  const initialPriceBps = digitalStrikeProbBps(liveFeed.spotUsd, strikeUsd, liveFeed.annualizedVolEst, 900);
  const resolutionTimeSec = Math.floor(Date.now() / 1000) + 900;
  const title = `FLUIQ SOL > $${strikeUsd} (15m Wick-Proof Strike)`;

  const seeded = await createAndSeedStrikePool(
    program,
    authority,
    fusdMint,
    title,
    resolutionTimeSec,
    200 * TOKEN_UNIT,
    initialPriceBps,
    100, // 1.00% LP fee
  );
  console.log(`[4/6] Seeded Market #${seeded.marketId} @ ${initialPriceBps} bps | initPoolTx=${seeded.initPoolTx}`);

  // Fund ephemeral trader wallet and execute 1-Click Atomic Entry + 1-Click Atomic Mid-Round Cash-Out
  const trader = Keypair.generate();
  const fundSolTx = new Transaction().add(
    SystemProgram.transfer({
      fromPubkey: authority.publicKey,
      toPubkey: trader.publicKey,
      lamports: Math.round(0.03 * LAMPORTS_PER_SOL),
    }),
  );
  await sendAndConfirmTransaction(connection, fundSolTx, [authority], { commitment: 'confirmed' });
  const drip = await dripFusdToWallet(connection, authority, fusdMint, trader.publicKey, 50);

  const traderProvider = makeKeypairProvider(connection, trader);
  const traderProgram = getPmAmmProgram(traderProvider);
  const snapBefore = await fetchPoolSnapshot(traderProgram, seeded.marketId);

  const entryBuild = await buildAtomicEntryTx(traderProgram, trader.publicKey, snapBefore, 10 * TOKEN_UNIT, 'yes');
  const entryTxSig = await sendAndConfirmTransaction(connection, entryBuild.tx, [trader], { commitment: 'confirmed' });

  const traderYesAta = getAssociatedTokenAddressSync(
    snapBefore.yesMint ? new (await import('@solana/web3.js')).PublicKey(snapBefore.yesMint) : authority.publicKey,
    trader.publicKey,
    false,
    TOKEN_PROGRAM_ID,
  );
  const yesInfo = await connection.getAccountInfo(traderYesAta, 'confirmed');
  const yesHeldRaw = yesInfo ? Number(unpackAccount(traderYesAta, yesInfo, TOKEN_PROGRAM_ID).amount) : 0;
  console.log(`[5/6] Atomic Entry ($10 -> ${(yesHeldRaw / 1e6).toFixed(2)} YES @ ${entryBuild.quote.impliedMultiple.toFixed(2)}x) | tx=${entryTxSig}`);

  // Exit 50% of YES shares mid-round via atomic swap + sell_outcome_tokens
  const snapMid = await fetchPoolSnapshot(traderProgram, seeded.marketId);
  const exitSharesRaw = Math.floor(yesHeldRaw * 0.5);
  const cashOutBuild = await buildAtomicCashOutTx(traderProgram, trader.publicKey, snapMid, exitSharesRaw, 'yes');
  const cashOutTxSig = await sendAndConfirmTransaction(connection, cashOutBuild.tx, [trader], { commitment: 'confirmed' });
  const snapAfter = await fetchPoolSnapshot(traderProgram, seeded.marketId);
  console.log(`[6/6] Atomic Mid-Round Cash-Out (${(exitSharesRaw / 1e6).toFixed(2)} YES -> $${(cashOutBuild.quote.payoutNetRaw / 1e6).toFixed(2)} fUSD) | Solvency=${(snapAfter.solvency.solvencyRatio * 100).toFixed(1)}% | tx=${cashOutTxSig}`);

  const receipt = {
    verifiedAt: new Date().toISOString(),
    durationMs: Date.now() - t0,
    rpc: DEFAULT_DEVNET_RPC,
    programId: PM_AMM_PROGRAM_ID.toBase58(),
    collateralMint: fusdMint.toBase58(),
    authority: authority.publicKey.toBase58(),
    trader: trader.publicKey.toBase58(),
    liveSolSpotUsd: liveFeed.spotUsd,
    strikeUsd,
    initialPriceBps,
    marketId: seeded.marketId,
    transactions: {
      createMarket: seeded.createTx,
      initializePool: seeded.initPoolTx,
      faucetDrip: drip.tx,
      atomicEntry: entryTxSig,
      atomicMidRoundCashOut: cashOutTxSig,
    },
    metrics: {
      entryCollateralUsd: 10,
      yesSharesReceived: Number((yesHeldRaw / 1e6).toFixed(4)),
      impliedMultiple: Number(entryBuild.quote.impliedMultiple.toFixed(2)),
      midRoundSharesExited: Number((exitSharesRaw / 1e6).toFixed(4)),
      midRoundCashOutUsd: Number((cashOutBuild.quote.payoutNetRaw / 1e6).toFixed(4)),
      poolCollateralReserveAfterUsd: Number((snapAfter.collateralReserveRaw / 1e6).toFixed(4)),
      solvencyRatioAfter: Number(snapAfter.solvency.solvencyRatio.toFixed(4)),
    },
  };

  const outPath = path.join(process.cwd(), 'evidence', 'devnet-spike.json');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(receipt, null, 2));
  console.log(`EVIDENCE WRITTEN: ${outPath}`);
}

main().catch((err) => {
  console.error('DEVNET SPIKE ERROR:', err);
  process.exit(1);
});
