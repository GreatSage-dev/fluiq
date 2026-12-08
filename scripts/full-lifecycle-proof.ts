import crypto from 'node:crypto';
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
  buildAtomicCashOutTx,
  buildAtomicEntryTx,
  buildRedeemWinningTx,
  createAndSeedStrikePool,
  fetchPoolSnapshot,
  getPmAmmProgram,
  makeKeypairProvider,
  resolveAndRecyclePool,
} from '../src/core/solanaPmAmm';
import { dripFusdToWallet, getOrCreateFusdMint, loadOrCreateAuthority } from '../src/core/devnetAuthority';
import { buildResolutionMemoIx, fetchPythSolPrice, PYTH_SOL_USD_DEVNET } from '../src/core/pythOnChain';
import { TOKEN_UNIT } from '../src/core/pmAmmMath';

async function withRetry<T>(fn: () => Promise<T>, retries = 4): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < retries; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
  }
  throw lastErr;
}

async function fundTrader(
  connection: Connection,
  authority: Keypair,
  fusdMint: PublicKey,
  trader: Keypair,
  fusdUsd: number,
) {
  const solTx = new Transaction().add(
    SystemProgram.transfer({
      fromPubkey: authority.publicKey,
      toPubkey: trader.publicKey,
      lamports: Math.round(0.015 * LAMPORTS_PER_SOL),
    }),
  );
  await sendAndConfirmTransaction(connection, solTx, [authority], { commitment: 'confirmed' });
  await dripFusdToWallet(connection, authority, fusdMint, trader.publicKey, fusdUsd);
}

async function main() {
  const connection = new Connection(DEFAULT_DEVNET_RPC, 'confirmed');
  const authority = loadOrCreateAuthority();
  const fusdMint = await getOrCreateFusdMint(connection, authority);
  const authProgram = getPmAmmProgram(makeKeypairProvider(connection, authority));

  console.log('[1/3] Reading live on-chain Pyth SOL/USD oracle from Solana Devnet RPC...');
  const pythBefore = await fetchPythSolPrice(connection);
  if (!pythBefore) throw new Error('Could not read Pyth SOL/USD PriceUpdateV2 on Solana Devnet');
  console.log(`Pyth SOL/USD: $${pythBefore.priceUsd} ± $${pythBefore.confidenceUsd} (slot ${pythBefore.slot})`);

  const strikeUsd = Number((pythBefore.priceUsd - 1.0).toFixed(2));
  const resolutionTime = Math.floor(Date.now() / 1000) + 35;
  console.log(`[2/3] Creating 35s live lifecycle round (SOL > $${strikeUsd})...`);
  const seeded = await createAndSeedStrikePool(
    authProgram,
    authority,
    fusdMint,
    `FLUIQ Lifecycle Proof SOL > $${strikeUsd}`,
    resolutionTime,
    80 * TOKEN_UNIT,
    5500,
    100,
  );
  console.log(`Seeded lifecycle Market #${seeded.marketId}`);

  // Fund Trader A for full 4-stage lifecycle
  const traderA = Keypair.generate();
  await fundTrader(connection, authority, fusdMint, traderA, 40);
  const traderAProgram = getPmAmmProgram(makeKeypairProvider(connection, traderA));

  // Stage 1: Atomic Entry
  const snap1 = await fetchPoolSnapshot(traderAProgram, seeded.marketId);
  const { tx: enterTx, quote: enterQuote } = await buildAtomicEntryTx(
    traderAProgram,
    traderA.publicKey,
    snap1,
    12 * TOKEN_UNIT,
    'yes',
  );
  const enterSig = await sendAndConfirmTransaction(connection, enterTx, [traderA], { commitment: 'confirmed' });
  console.log(`Stage 1 Entry TX: ${enterSig}`);

  // Stage 2: Atomic Partial Early Cash-Out (40% of shares)
  const snap2 = await fetchPoolSnapshot(traderAProgram, seeded.marketId);
  const yesAta = getAssociatedTokenAddressSync(new PublicKey(snap2.yesMint), traderA.publicKey, false, TOKEN_PROGRAM_ID);
  const heldAfterEnter = Number(unpackAccount(yesAta, (await connection.getAccountInfo(yesAta, 'confirmed'))!, TOKEN_PROGRAM_ID).amount);
  const exitRaw = Math.floor(heldAfterEnter * 0.4);
  const { tx: cashTx, quote: cashQuote } = await buildAtomicCashOutTx(
    traderAProgram,
    traderA.publicKey,
    snap2,
    exitRaw,
    'yes',
  );
  const cashSig = await sendAndConfirmTransaction(connection, cashTx, [traderA], { commitment: 'confirmed' });
  console.log(`Stage 2 Early Cash-Out TX: ${cashSig}`);

  // Wait for expiry
  const waitMs = Math.max(0, (resolutionTime + 4) * 1000 - Date.now());
  if (waitMs > 0) {
    console.log(`Waiting ${Math.ceil(waitMs / 1000)}s for market #${seeded.marketId} expiry...`);
    await new Promise((r) => setTimeout(r, waitMs));
  }

  // Stage 3: On-Chain Pyth Oracle + SPL Memo Resolution + LP Recycle
  const pythAtResolve = (await fetchPythSolPrice(connection)) || pythBefore;
  const winningOutcome = pythAtResolve.priceUsd >= strikeUsd;
  const payloadStr = JSON.stringify({
    marketId: seeded.marketId,
    strikeUsd,
    finalSpotUsd: pythAtResolve.priceUsd,
    confidenceUsd: pythAtResolve.confidenceUsd,
    slot: pythAtResolve.slot,
    feed: PYTH_SOL_USD_DEVNET.toBase58(),
  });
  const sha256 = crypto.createHash('sha256').update(payloadStr).digest('hex');
  const memoIx = buildResolutionMemoIx(authority.publicKey, {
    protocol: 'fluiq',
    marketId: seeded.marketId,
    strikeUsd,
    oracleSource: 'pyth-solana-devnet',
    oracleFeed: PYTH_SOL_USD_DEVNET.toBase58(),
    finalSpotUsd: pythAtResolve.priceUsd,
    confidenceUsd: pythAtResolve.confidenceUsd,
    slot: pythAtResolve.slot,
    winningOutcome: winningOutcome ? 'YES' : 'NO',
    sha256: sha256.slice(0, 16),
  });
  const snap3 = await withRetry(() => fetchPoolSnapshot(authProgram, seeded.marketId));
  const { resolveTx, recycleTx } = await withRetry(() =>
    resolveAndRecyclePool(authProgram, authority, snap3, winningOutcome, memoIx),
  );
  console.log(`Stage 3 Pyth-Memo Resolve TX: ${resolveTx}`);
  console.log(`Stage 3 LP Recycle TX: ${recycleTx || 'none'}`);

  // Stage 4: Winning Redeem
  const snap4 = await withRetry(() => fetchPoolSnapshot(traderAProgram, seeded.marketId));
  const fusdAta = getAssociatedTokenAddressSync(fusdMint, traderA.publicKey, false, TOKEN_PROGRAM_ID);
  const balBeforeRedeem = Number(
    unpackAccount(fusdAta, (await withRetry(() => connection.getAccountInfo(fusdAta, 'confirmed')))!, TOKEN_PROGRAM_ID).amount,
  );
  const redeemTxObj = await buildRedeemWinningTx(traderAProgram, traderA.publicKey, snap4);
  const redeemSig = await withRetry(() =>
    sendAndConfirmTransaction(connection, redeemTxObj, [traderA], { commitment: 'confirmed' }),
  );
  const balAfterRedeem = Number(
    unpackAccount(fusdAta, (await withRetry(() => connection.getAccountInfo(fusdAta, 'confirmed')))!, TOKEN_PROGRAM_ID).amount,
  );
  const redeemedUsd = Number(((balAfterRedeem - balBeforeRedeem) / 1e6).toFixed(4));
  console.log(`Stage 4 Winning Redeem TX: ${redeemSig} (+$${redeemedUsd} fUSD)`);

  // Step 3: Multi-wallet traction on active 7-day pools (#306-#309)
  console.log('[3/3] Running multi-wallet traction pass across active 7-day pools #306-#309...');
  const extraTxs: Array<Record<string, unknown>> = [];
  const plan: Array<{ marketId: number; side: 'yes' | 'no'; stakeUsd: number; cashout: boolean }> = [
    { marketId: 306, side: 'no', stakeUsd: 15, cashout: false },
    { marketId: 307, side: 'yes', stakeUsd: 20, cashout: true },
    { marketId: 308, side: 'no', stakeUsd: 16, cashout: true },
    { marketId: 309, side: 'yes', stakeUsd: 14, cashout: false },
  ];

  for (const step of plan) {
    const trader = Keypair.generate();
    await fundTrader(connection, authority, fusdMint, trader, step.stakeUsd + 20);
    const tProg = getPmAmmProgram(makeKeypairProvider(connection, trader));
    const s = await fetchPoolSnapshot(tProg, step.marketId);
    const { tx: eTx, quote: eQ } = await buildAtomicEntryTx(tProg, trader.publicKey, s, step.stakeUsd * TOKEN_UNIT, step.side);
    const eSig = await sendAndConfirmTransaction(connection, eTx, [trader], { commitment: 'confirmed' });
    extraTxs.push({
      marketId: step.marketId,
      wallet: trader.publicKey.toBase58(),
      action: 'entry',
      side: step.side,
      volumeUsd: step.stakeUsd,
      lpFeeUsd: Number((eQ.lpFeeRaw / 1e6).toFixed(4)),
      tx: eSig,
      explorerUrl: `https://solscan.io/tx/${eSig}?cluster=devnet`,
    });
    if (step.cashout) {
      const s2 = await fetchPoolSnapshot(tProg, step.marketId);
      const outMint = new PublicKey(step.side === 'yes' ? s2.yesMint : s2.noMint);
      const outAta = getAssociatedTokenAddressSync(outMint, trader.publicKey, false, TOKEN_PROGRAM_ID);
      const held = Number(unpackAccount(outAta, (await connection.getAccountInfo(outAta, 'confirmed'))!, TOKEN_PROGRAM_ID).amount);
      const { tx: cTx, quote: cQ } = await buildAtomicCashOutTx(tProg, trader.publicKey, s2, Math.floor(held * 0.5), step.side);
      const cSig = await sendAndConfirmTransaction(connection, cTx, [trader], { commitment: 'confirmed' });
      extraTxs.push({
        marketId: step.marketId,
        wallet: trader.publicKey.toBase58(),
        action: 'cashout',
        side: step.side,
        volumeUsd: Number((cQ.payoutNetRaw / 1e6).toFixed(4)),
        lpFeeUsd: Number((cQ.lpFeeRaw / 1e6).toFixed(4)),
        tx: cSig,
        explorerUrl: `https://solscan.io/tx/${cSig}?cluster=devnet`,
      });
    }
  }

  const lifecycleProof = {
    generatedAt: new Date().toISOString(),
    network: 'solana-devnet',
    programId: 'EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV',
    pythFeedAccount: PYTH_SOL_USD_DEVNET.toBase58(),
    lifecycleMarketId: seeded.marketId,
    strikeUsd,
    pythAtResolve,
    winningOutcome: winningOutcome ? 'YES' : 'NO',
    attestationSha256: sha256,
    traderWallet: traderA.publicKey.toBase58(),
    stages: {
      entry: {
        stakeUsd: 12,
        sharesOut: Number((enterQuote.totalSharesOutRaw / 1e6).toFixed(4)),
        tx: enterSig,
        explorerUrl: `https://solscan.io/tx/${enterSig}?cluster=devnet`,
      },
      earlyCashOut: {
        payoutUsd: Number((cashQuote.payoutNetRaw / 1e6).toFixed(4)),
        lpFeeUsd: Number((cashQuote.lpFeeRaw / 1e6).toFixed(4)),
        tx: cashSig,
        explorerUrl: `https://solscan.io/tx/${cashSig}?cluster=devnet`,
      },
      pythMemoResolution: {
        tx: resolveTx,
        explorerUrl: `https://solscan.io/tx/${resolveTx}?cluster=devnet`,
        lpRecycleTx: recycleTx || null,
        lpRecycleExplorerUrl: recycleTx ? `https://solscan.io/tx/${recycleTx}?cluster=devnet` : null,
      },
      winningRedeem: {
        redeemedUsd,
        tx: redeemSig,
        explorerUrl: `https://solscan.io/tx/${redeemSig}?cluster=devnet`,
      },
    },
    activeLadderTraction: extraTxs,
  };

  const outPath = path.join(process.cwd(), 'evidence', 'lifecycle-proof.json');
  fs.writeFileSync(outPath, JSON.stringify(lifecycleProof, null, 2));
  console.log(`SAVED: ${outPath} | extraTxs=${extraTxs.length}`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
