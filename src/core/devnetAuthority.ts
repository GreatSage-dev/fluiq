import fs from 'node:fs';
import path from 'node:path';
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey } from '@solana/web3.js';
import {
  TOKEN_PROGRAM_ID,
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
} from '@solana/spl-token';
import { TOKEN_UNIT } from './pmAmmMath';

const KEYS_DIR = path.join(process.cwd(), '.keys');
const AUTHORITY_PATH = path.join(KEYS_DIR, 'devnet-authority.json');
const MINT_META_PATH = path.join(KEYS_DIR, 'devnet-mint.json');

// shortcut: file-backed fallback for local dev/scripts; set FLUIQ_AUTHORITY_SECRET & NEXT_PUBLIC_FUSD_MINT on Vercel
export function loadOrCreateAuthority(): Keypair {
  const envSecret = process.env.FLUIQ_AUTHORITY_SECRET;
  if (envSecret) {
    try {
      const arr = JSON.parse(envSecret) as unknown;
      if (!Array.isArray(arr) || arr.length !== 64 || !arr.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
        throw new Error('bad-length');
      }
      return Keypair.fromSecretKey(Uint8Array.from(arr));
    } catch {
      throw new Error('FLUIQ_AUTHORITY_SECRET is misconfigured (expected a 64-byte JSON array)');
    }
  }
  if (fs.existsSync(AUTHORITY_PATH)) {
    const arr = JSON.parse(fs.readFileSync(AUTHORITY_PATH, 'utf8')) as number[];
    return Keypair.fromSecretKey(Uint8Array.from(arr));
  }
  if (process.env.VERCEL) {
    throw new Error('FLUIQ_AUTHORITY_SECRET env var is required on Vercel serverless runtime');
  }
  fs.mkdirSync(KEYS_DIR, { recursive: true });
  const kp = Keypair.generate();
  fs.writeFileSync(AUTHORITY_PATH, JSON.stringify(Array.from(kp.secretKey)));
  return kp;
}

export async function ensureSolBalance(
  connection: Connection,
  pubkey: PublicKey,
  minSol: number = 0.4,
): Promise<number> {
  let bal = await connection.getBalance(pubkey, 'confirmed');
  if (bal >= minSol * LAMPORTS_PER_SOL) return bal / LAMPORTS_PER_SOL;

  for (const dropSol of [1, 0.5]) {
    try {
      const sig = await connection.requestAirdrop(pubkey, dropSol * LAMPORTS_PER_SOL);
      const latest = await connection.getLatestBlockhash('confirmed');
      await connection.confirmTransaction({ signature: sig, ...latest }, 'confirmed');
      bal = await connection.getBalance(pubkey, 'confirmed');
      if (bal >= minSol * LAMPORTS_PER_SOL) return bal / LAMPORTS_PER_SOL;
    } catch {
      // Devnet public faucet occasionally rate-limits; caller inspects returned balance
    }
  }
  return bal / LAMPORTS_PER_SOL;
}

export async function getOrCreateFusdMint(
  connection: Connection,
  authority: Keypair,
): Promise<PublicKey> {
  if (process.env.NEXT_PUBLIC_FUSD_MINT) {
    return new PublicKey(process.env.NEXT_PUBLIC_FUSD_MINT);
  }
  if (fs.existsSync(MINT_META_PATH)) {
    const meta = JSON.parse(fs.readFileSync(MINT_META_PATH, 'utf8')) as { mint: string };
    const mintPk = new PublicKey(meta.mint);
    const info = await connection.getAccountInfo(mintPk);
    if (info) return mintPk;
  }

  const mint = await createMint(
    connection,
    authority,
    authority.publicKey,
    null,
    6,
    undefined,
    { commitment: 'confirmed' },
    TOKEN_PROGRAM_ID,
  );
  const ata = await getOrCreateAssociatedTokenAccount(
    connection,
    authority,
    mint,
    authority.publicKey,
    false,
    'confirmed',
  );
  await mintTo(
    connection,
    authority,
    mint,
    ata.address,
    authority,
    1_000_000 * TOKEN_UNIT,
    [],
    { commitment: 'confirmed' },
  );

  fs.mkdirSync(KEYS_DIR, { recursive: true });
  fs.writeFileSync(MINT_META_PATH, JSON.stringify({ mint: mint.toBase58(), createdAt: new Date().toISOString() }, null, 2));
  return mint;
}

export async function dripFusdToWallet(
  connection: Connection,
  authority: Keypair,
  mint: PublicKey,
  recipient: PublicKey,
  amountUsd: number = 500,
): Promise<{ ata: string; tx: string; amountRaw: number }> {
  const cappedUsd = Math.min(5_000, Math.max(1, amountUsd));
  const amountRaw = Math.round(cappedUsd * TOKEN_UNIT);
  const ata = await getOrCreateAssociatedTokenAccount(
    connection,
    authority,
    mint,
    recipient,
    false,
    'confirmed',
  );
  const tx = await mintTo(
    connection,
    authority,
    mint,
    ata.address,
    authority,
    amountRaw,
    [],
    { commitment: 'confirmed' },
  );
  return { ata: ata.address.toBase58(), tx, amountRaw };
}
