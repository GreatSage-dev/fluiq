import { Connection, PublicKey, TransactionInstruction } from '@solana/web3.js';

export const PYTH_SOL_USD_DEVNET = new PublicKey('7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE');
export const PYTH_RECEIVER_PROGRAM_ID = new PublicKey('rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ');
export const SPL_MEMO_PROGRAM_ID = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');

export interface PythOnChainPrice {
  feedAccount: string;
  priceUsd: number;
  confidenceUsd: number;
  exponent: number;
  publishTime: number;
  publishedAtIso: string;
  slot: number;
}

/**
 * Decodes a Solana Pyth PriceUpdateV2 account (134 bytes, owned by rec5EKMG...).
 * Layout: 8-byte Anchor discriminator + 32-byte write_authority + 1-byte verification_level
 * + 32-byte feed_id = offset 73 -> i64 price, offset 81 -> u64 conf, offset 89 -> i32 expo, offset 93 -> i64 publish_time.
 */
export function decodePythPriceUpdateV2(
  data: Buffer,
  slot: number,
  feedAccount: string = PYTH_SOL_USD_DEVNET.toBase58(),
): PythOnChainPrice {
  if (data.length < 101) {
    throw new Error(`Invalid Pyth PriceUpdateV2 account length: ${data.length}`);
  }
  const rawPrice = data.readBigInt64LE(73);
  const rawConf = data.readBigUInt64LE(81);
  const expo = data.readInt32LE(89);
  const pubTime = Number(data.readBigInt64LE(93));
  const scale = Math.pow(10, expo);
  const priceUsd = Number((Number(rawPrice) * scale).toFixed(4));
  const confidenceUsd = Number((Number(rawConf) * scale).toFixed(4));

  if (!Number.isFinite(priceUsd) || priceUsd <= 0) {
    throw new Error('Decoded non-positive Pyth price');
  }

  return {
    feedAccount,
    priceUsd,
    confidenceUsd,
    exponent: expo,
    publishTime: pubTime,
    publishedAtIso: new Date(pubTime * 1000).toISOString(),
    slot,
  };
}

export async function fetchPythSolPrice(connection: Connection): Promise<PythOnChainPrice | null> {
  try {
    const res = await connection.getAccountInfoAndContext(PYTH_SOL_USD_DEVNET, 'confirmed');
    const info = res.value;
    if (!info || !info.owner.equals(PYTH_RECEIVER_PROGRAM_ID)) return null;
    return decodePythPriceUpdateV2(Buffer.from(info.data), res.context.slot);
  } catch {
    return null;
  }
}

export interface ResolutionMemoPayload {
  protocol: 'fluiq';
  marketId: number;
  strikeUsd: number;
  oracleSource: 'pyth-solana-devnet' | 'dexscreener-fallback';
  oracleFeed: string;
  finalSpotUsd: number;
  confidenceUsd?: number;
  slot?: number;
  winningOutcome: 'YES' | 'NO';
  sha256: string;
}

export function buildResolutionMemoIx(signer: PublicKey, payload: ResolutionMemoPayload): TransactionInstruction {
  return new TransactionInstruction({
    programId: SPL_MEMO_PROGRAM_ID,
    keys: [{ pubkey: signer, isSigner: true, isWritable: false }],
    data: Buffer.from(JSON.stringify(payload), 'utf8'),
  });
}
