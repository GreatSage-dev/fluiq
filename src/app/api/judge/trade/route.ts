import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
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
  fetchPoolSnapshot,
  getPmAmmProgram,
  makeKeypairProvider,
} from '@/core/solanaPmAmm';
import { dripFusdToWallet, getOrCreateFusdMint, loadOrCreateAuthority } from '@/core/devnetAuthority';
import { evaluateTradeGovernor, usdToRaw } from '@/core/governor';
import { fetchLiveAssetFeed } from '@/core/marketData';

const JUDGE_KEY_PATH = path.join(process.cwd(), '.keys', 'judge-sandbox.json');
let memoryJudgeKp: Keypair | null = null;

function loadOrCreateJudgeWallet(authority: Keypair): Keypair {
  if (memoryJudgeKp) return memoryJudgeKp;
  try {
    if (fs.existsSync(JUDGE_KEY_PATH)) {
      const arr = JSON.parse(fs.readFileSync(JUDGE_KEY_PATH, 'utf8')) as number[];
      memoryJudgeKp = Keypair.fromSecretKey(Uint8Array.from(arr));
      return memoryJudgeKp;
    }
    if (!process.env.VERCEL) {
      fs.mkdirSync(path.dirname(JUDGE_KEY_PATH), { recursive: true });
      const seed = crypto.createHash('sha256').update(authority.secretKey).update('fluiq-judge-v1').digest();
      memoryJudgeKp = Keypair.fromSeed(seed);
      fs.writeFileSync(JUDGE_KEY_PATH, JSON.stringify(Array.from(memoryJudgeKp.secretKey)));
      return memoryJudgeKp;
    }
  } catch {
    // Fall through to deterministic serverless seed
  }
  const seed = crypto.createHash('sha256').update(authority.secretKey).update('fluiq-judge-v1').digest();
  memoryJudgeKp = Keypair.fromSeed(seed);
  return memoryJudgeKp;
}

export async function POST(req: NextRequest) {
  let body: {
    action?: 'enter' | 'cashout';
    marketId?: number;
    side?: 'yes' | 'no';
    stakeUsd?: number;
    sharesToExit?: number;
    simulateLowDexLiquidity?: boolean;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON request body' }, { status: 400 });
  }

  const action = body.action || 'enter';
  const marketId = Number(body.marketId);
  const side = body.side;
  if (!Number.isInteger(marketId) || marketId <= 0 || (side !== 'yes' && side !== 'no')) {
    return NextResponse.json({ ok: false, error: 'Valid positive integer marketId and side (yes|no) required' }, { status: 422 });
  }
  if (action === 'enter') {
    const stakeUsdCheck = Number(body.stakeUsd ?? 10);
    if (!Number.isFinite(stakeUsdCheck) || stakeUsdCheck <= 0 || stakeUsdCheck > 250) {
      return NextResponse.json({ ok: false, error: 'stakeUsd must be between 1 and 250' }, { status: 422 });
    }
  } else if (body.sharesToExit !== undefined) {
    const parsedShares = Number(body.sharesToExit);
    if (!Number.isFinite(parsedShares) || parsedShares <= 0) {
      return NextResponse.json({ ok: false, error: 'sharesToExit must be a positive number' }, { status: 422 });
    }
  }

  try {
    const connection = new Connection(DEFAULT_DEVNET_RPC, 'confirmed');
    const authority = loadOrCreateAuthority();
    const judge = loadOrCreateJudgeWallet(authority);
    const judgeProgram = getPmAmmProgram(makeKeypairProvider(connection, judge));
    const [snap, feed] = await Promise.all([
      fetchPoolSnapshot(judgeProgram, marketId),
      fetchLiveAssetFeed('SOL'),
    ]);

    if (action === 'enter') {
      const stakeUsd = Number(body.stakeUsd ?? 10);
      if (!Number.isFinite(stakeUsd) || stakeUsd <= 0 || stakeUsd > 250) {
        return NextResponse.json({ ok: false, error: 'stakeUsd must be between 1 and 250' }, { status: 422 });
      }
      const collateralInRaw = usdToRaw(stakeUsd);
      const secondsToExpiry = snap.resolutionTime - Math.floor(Date.now() / 1000);
      const gate = evaluateTradeGovernor({
        collateralInRaw,
        side,
        feeBps: snap.feeBps,
        liquidityRaw: BigInt(snap.liquidityRaw),
        collateralReserveRaw: snap.collateralReserveRaw,
        yesReserveRaw: snap.yesReserveRaw,
        noReserveRaw: snap.noReserveRaw,
        yesSupplyRaw: snap.yesSupplyRaw,
        noSupplyRaw: snap.noSupplyRaw,
        dexLiquidityUsd: body.simulateLowDexLiquidity ? 15_000 : feed.dexLiquidityUsd,
        secondsToExpiry,
      });

      // Deterministic refusal receipt on adversarial / unsafe state (50% Brake proof)
      if (!gate.allowed) {
        return NextResponse.json(
          {
            ok: false,
            refused: true,
            code: gate.code,
            reason: gate.reason,
            projectedSolvencyRatio: gate.projectedSolvencyRatio,
          },
          { status: 422 },
        );
      }

      // Ensure judge burner wallet has SOL gas + fUSD collateral automatically
      const judgeSol = await connection.getBalance(judge.publicKey, 'confirmed');
      if (judgeSol < 0.01 * LAMPORTS_PER_SOL) {
        const fundTx = new Transaction().add(
          SystemProgram.transfer({
            fromPubkey: authority.publicKey,
            toPubkey: judge.publicKey,
            lamports: Math.round(0.025 * LAMPORTS_PER_SOL),
          }),
        );
        await sendAndConfirmTransaction(connection, fundTx, [authority], { commitment: 'confirmed' });
      }
      const mint = await getOrCreateFusdMint(connection, authority);
      await dripFusdToWallet(connection, authority, mint, judge.publicKey, Math.max(50, stakeUsd * 2));

      const { tx, quote } = await buildAtomicEntryTx(judgeProgram, judge.publicKey, snap, collateralInRaw, side);
      const txSig = await sendAndConfirmTransaction(connection, tx, [judge], { commitment: 'confirmed' });
      const snapAfter = await fetchPoolSnapshot(judgeProgram, marketId);

      return NextResponse.json(
        {
          ok: true,
          action: 'enter',
          judgeWallet: judge.publicKey.toBase58(),
          marketId,
          side,
          stakeUsd,
          sharesOut: Number((quote.totalSharesOutRaw / 1e6).toFixed(4)),
          impliedMultiple: Number(quote.impliedMultiple.toFixed(2)),
          lpFeeUsd: Number((quote.lpFeeRaw / 1e6).toFixed(4)),
          solvencyRatioAfter: Number(snapAfter.solvency.solvencyRatio.toFixed(4)),
          tx: txSig,
          explorerUrl: `https://solscan.io/tx/${txSig}?cluster=devnet`,
        },
        { status: 200 },
      );
    }

    // action === 'cashout'
    let requestedOverrideRaw: number | null = null;
    if (body.sharesToExit !== undefined) {
      const parsedShares = Number(body.sharesToExit);
      if (!Number.isFinite(parsedShares) || parsedShares <= 0) {
        return NextResponse.json({ ok: false, error: 'sharesToExit must be a positive number' }, { status: 422 });
      }
      requestedOverrideRaw = usdToRaw(parsedShares);
    }
    const outcomeMint = new PublicKey(side === 'yes' ? snap.yesMint : snap.noMint);
    const judgeOutcomeAta = getAssociatedTokenAddressSync(outcomeMint, judge.publicKey, false, TOKEN_PROGRAM_ID);
    const ataInfo = await connection.getAccountInfo(judgeOutcomeAta, 'confirmed');
    const heldRaw = ataInfo ? Number(unpackAccount(judgeOutcomeAta, ataInfo, TOKEN_PROGRAM_ID).amount) : 0;
    const sharesToExitRaw = requestedOverrideRaw !== null ? Math.min(heldRaw, requestedOverrideRaw) : heldRaw;
    if (sharesToExitRaw <= 0) {
      return NextResponse.json({ ok: false, error: `Judge wallet holds 0 ${side.toUpperCase()} shares on market #${marketId}` }, { status: 422 });
    }

    const { tx, quote } = await buildAtomicCashOutTx(judgeProgram, judge.publicKey, snap, sharesToExitRaw, side);
    const txSig = await sendAndConfirmTransaction(connection, tx, [judge], { commitment: 'confirmed' });
    const snapAfter = await fetchPoolSnapshot(judgeProgram, marketId);

    return NextResponse.json(
      {
        ok: true,
        action: 'cashout',
        judgeWallet: judge.publicKey.toBase58(),
        marketId,
        side,
        sharesExited: Number((sharesToExitRaw / 1e6).toFixed(4)),
        payoutUsd: Number((quote.payoutNetRaw / 1e6).toFixed(4)),
        lpFeeUsd: Number((quote.lpFeeRaw / 1e6).toFixed(4)),
        solvencyRatioAfter: Number(snapAfter.solvency.solvencyRatio.toFixed(4)),
        tx: txSig,
        explorerUrl: `https://solscan.io/tx/${txSig}?cluster=devnet`,
      },
      { status: 200 },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Judge trade execution failed';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
