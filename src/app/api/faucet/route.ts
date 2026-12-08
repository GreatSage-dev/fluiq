import { NextRequest, NextResponse } from 'next/server';
import { Connection, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from '@solana/web3.js';
import { DEFAULT_DEVNET_RPC } from '@/core/solanaPmAmm';
import { dripFusdToWallet, getOrCreateFusdMint, loadOrCreateAuthority } from '@/core/devnetAuthority';

const FAUCET_WINDOW_MS = 60_000;
const MAX_DRIPS_PER_WINDOW = 5;
const recentDripTimestamps: number[] = [];

export async function POST(req: NextRequest) {
  let body: { wallet?: string; amountUsd?: number };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON request body' }, { status: 400 });
  }

  if (!body.wallet || typeof body.wallet !== 'string') {
    return NextResponse.json({ ok: false, error: 'wallet public key string is required' }, { status: 422 });
  }

  let recipient: PublicKey;
  try {
    recipient = new PublicKey(body.wallet);
  } catch {
    return NextResponse.json({ ok: false, error: 'Malformed Solana public key' }, { status: 422 });
  }

  const amountUsd = Number(body.amountUsd ?? 500);
  if (!Number.isFinite(amountUsd) || amountUsd <= 0 || amountUsd > 5_000) {
    return NextResponse.json({ ok: false, error: 'amountUsd must be between 1 and 5000' }, { status: 422 });
  }

  const now = Date.now();
  while (recentDripTimestamps.length > 0 && now - recentDripTimestamps[0] > FAUCET_WINDOW_MS) {
    recentDripTimestamps.shift();
  }
  if (recentDripTimestamps.length >= MAX_DRIPS_PER_WINDOW) {
    return NextResponse.json(
      { ok: false, error: 'Faucet rate limit reached; please retry in 60 seconds' },
      { status: 429 },
    );
  }
  recentDripTimestamps.push(now);

  try {
    const connection = new Connection(DEFAULT_DEVNET_RPC, 'confirmed');
    const authority = loadOrCreateAuthority();
    const mint = await getOrCreateFusdMint(connection, authority);
    const drip = await dripFusdToWallet(connection, authority, mint, recipient, amountUsd);

    // Top up 0.015 Devnet SOL for gas if recipient wallet is empty and authority has buffer
    let gasTopUpTx: string | null = null;
    const [recipientSol, authSol] = await Promise.all([
      connection.getBalance(recipient, 'confirmed'),
      connection.getBalance(authority.publicKey, 'confirmed'),
    ]);
    if (recipientSol < 0.005 * LAMPORTS_PER_SOL && authSol > 0.3 * LAMPORTS_PER_SOL) {
      const tx = new Transaction().add(
        SystemProgram.transfer({
          fromPubkey: authority.publicKey,
          toPubkey: recipient,
          lamports: Math.round(0.015 * LAMPORTS_PER_SOL),
        }),
      );
      gasTopUpTx = await sendAndConfirmTransaction(connection, tx, [authority], { commitment: 'confirmed' });
    }

    return NextResponse.json(
      {
        ok: true,
        wallet: recipient.toBase58(),
        mint: mint.toBase58(),
        ata: drip.ata,
        amountUsd,
        tx: drip.tx,
        gasTopUpTx,
      },
      { status: 200 },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Devnet faucet drip failed';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
