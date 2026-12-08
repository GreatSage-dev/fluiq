import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Connection, Keypair } from '@solana/web3.js';
import {
  DEFAULT_DEVNET_RPC,
  PoolSnapshot,
  createAndSeedStrikePool,
  fetchPoolSnapshot,
  getPmAmmProgram,
  makeKeypairProvider,
  resolveAndRecyclePool,
} from './solanaPmAmm';
import { ensureSolBalance, getOrCreateFusdMint, loadOrCreateAuthority } from './devnetAuthority';
import { fetchLiveAssetFeed, LiveAssetFeed } from './marketData';
import { compareCpmmSlippage, digitalStrikeProbBps, perpWickComparison, TOKEN_UNIT } from './pmAmmMath';
import { buildResolutionMemoIx, fetchPythSolPrice, PYTH_SOL_USD_DEVNET } from './pythOnChain';

export interface LadderRungMeta {
  marketId: number;
  offsetPct: number;
  strikeUsd: number;
  entrySpotUsd: number;
  seededPriceBps: number;
  createdAt: string;
}

export interface ResolutionReceipt {
  marketId: number;
  strikeUsd: number;
  finalSpotUsd: number;
  winningOutcome: boolean;
  attestationSha256: string;
  resolveTx: string;
  recycleTx?: string;
  resolvedAt: string;
}

export interface ActiveLadderState {
  symbol: 'SOL';
  collateralMint: string;
  authority: string;
  updatedAt: string;
  rungs: LadderRungMeta[];
  recentResolutions: ResolutionReceipt[];
}

const LADDER_FILE = path.join(process.cwd(), 'evidence', 'active-ladder.json');
const STRIKE_OFFSETS_PCT = [2.0, 0.8, -0.8, -2.0];

let memoryLadder: ActiveLadderState | null = null;

export function loadLadderState(): ActiveLadderState | null {
  if (memoryLadder) return memoryLadder;
  try {
    if (fs.existsSync(LADDER_FILE)) {
      memoryLadder = JSON.parse(fs.readFileSync(LADDER_FILE, 'utf8')) as ActiveLadderState;
      return memoryLadder;
    }
  } catch {
    // Ignore read errors
  }
  return null;
}

function saveLadderState(state: ActiveLadderState): void {
  memoryLadder = state;
  try {
    fs.mkdirSync(path.dirname(LADDER_FILE), { recursive: true });
    fs.writeFileSync(LADDER_FILE, JSON.stringify(state, null, 2));
  } catch {
    // Serverless read-only fs keeps state in memoryLadder
  }
}

export async function rollStrikeLadder(durationSec: number = 900): Promise<{
  state: ActiveLadderState;
  feed: LiveAssetFeed;
}> {
  const connection = new Connection(DEFAULT_DEVNET_RPC, 'confirmed');
  const [feed, pythOracle] = await Promise.all([
    fetchLiveAssetFeed('SOL'),
    fetchPythSolPrice(connection),
  ]);
  const resolveSpotUsd = pythOracle ? pythOracle.priceUsd : feed.spotUsd;
  const authority = loadOrCreateAuthority();
  const solBal = await ensureSolBalance(connection, authority.publicKey, 0.25);
  if (solBal < 0.05) {
    throw new Error(`Authority ${authority.publicKey.toBase58()} has insufficient Devnet SOL (${solBal.toFixed(3)})`);
  }

  const fusdMint = await getOrCreateFusdMint(connection, authority);
  const program = getPmAmmProgram(makeKeypairProvider(connection, authority));
  const prev = loadLadderState();
  const nowSec = Math.floor(Date.now() / 1000);
  const recentResolutions: ResolutionReceipt[] = [...(prev?.recentResolutions || [])].slice(0, 12);

  // Resolve and recycle any expired rungs from previous ladder
  if (prev?.rungs?.length) {
    for (const rung of prev.rungs) {
      try {
        const snap = await fetchPoolSnapshot(program, rung.marketId);
        if (!snap.resolved && nowSec >= snap.resolutionTime) {
          const winningOutcome = resolveSpotUsd >= rung.strikeUsd;
          const payload = JSON.stringify({
            marketId: rung.marketId,
            strikeUsd: rung.strikeUsd,
            finalSpotUsd: resolveSpotUsd,
            oracleSource: pythOracle ? 'pyth-solana-devnet' : 'dexscreener-fallback',
            oracleFeed: pythOracle ? pythOracle.feedAccount : feed.dexPairUrl,
            slot: pythOracle?.slot,
            timestamp: nowSec,
          });
          const attestationSha256 = crypto.createHash('sha256').update(payload).digest('hex');
          const memoIx = buildResolutionMemoIx(authority.publicKey, {
            protocol: 'fluiq',
            marketId: rung.marketId,
            strikeUsd: rung.strikeUsd,
            oracleSource: pythOracle ? 'pyth-solana-devnet' : 'dexscreener-fallback',
            oracleFeed: pythOracle ? PYTH_SOL_USD_DEVNET.toBase58() : 'dexscreener',
            finalSpotUsd: resolveSpotUsd,
            confidenceUsd: pythOracle?.confidenceUsd,
            slot: pythOracle?.slot,
            winningOutcome: winningOutcome ? 'YES' : 'NO',
            sha256: attestationSha256.slice(0, 16),
          });
          const { resolveTx, recycleTx } = await resolveAndRecyclePool(program, authority, snap, winningOutcome, memoIx);
          recentResolutions.unshift({
            marketId: rung.marketId,
            strikeUsd: rung.strikeUsd,
            finalSpotUsd: feed.spotUsd,
            winningOutcome,
            attestationSha256,
            resolveTx,
            recycleTx,
            resolvedAt: new Date().toISOString(),
          });
        }
      } catch {
        // Continue rolling remaining rungs even if one historical market fails lookup
      }
    }
  }

  // Seed 4 fresh Static pm-AMM strike pools around live spot
  const rungs: LadderRungMeta[] = [];
  const resolutionTimeSec = Math.floor(Date.now() / 1000) + Math.max(120, durationSec);
  for (const offsetPct of STRIKE_OFFSETS_PCT) {
    const strikeUsd = Number((feed.spotUsd * (1 + offsetPct / 100)).toFixed(2));
    const seededPriceBps = digitalStrikeProbBps(feed.spotUsd, strikeUsd, feed.annualizedVolEst, durationSec);
    const sign = offsetPct >= 0 ? `+${offsetPct.toFixed(1)}%` : `${offsetPct.toFixed(1)}%`;
    const title = `FLUIQ SOL > $${strikeUsd} (${sign} Strike)`;
    const seeded = await createAndSeedStrikePool(
      program,
      authority,
      fusdMint,
      title,
      resolutionTimeSec,
      150 * TOKEN_UNIT,
      seededPriceBps,
      100,
    );
    rungs.push({
      marketId: seeded.marketId,
      offsetPct,
      strikeUsd,
      entrySpotUsd: feed.spotUsd,
      seededPriceBps,
      createdAt: new Date().toISOString(),
    });
  }

  const state: ActiveLadderState = {
    symbol: 'SOL',
    collateralMint: fusdMint.toBase58(),
    authority: authority.publicKey.toBase58(),
    updatedAt: new Date().toISOString(),
    rungs,
    recentResolutions: recentResolutions.slice(0, 12),
  };
  saveLadderState(state);
  return { state, feed };
}

export async function getLiveLadderView() {
  const connection = new Connection(DEFAULT_DEVNET_RPC, 'confirmed');
  const [feed, pythOracle] = await Promise.all([
    fetchLiveAssetFeed('SOL'),
    fetchPythSolPrice(connection),
  ]);
  const state = loadLadderState();
  let authorityPubkey = state?.authority || '';
  let readSigner: Keypair;
  try {
    readSigner = loadOrCreateAuthority();
    authorityPubkey = readSigner.publicKey.toBase58();
  } catch {
    // Read-only RPC view does not require signing authority secret
    readSigner = Keypair.generate();
  }
  const program = getPmAmmProgram(makeKeypairProvider(connection, readSigner));

  const pools: Array<{
    rung: LadderRungMeta;
    pool: PoolSnapshot;
    slippageCompare10Usd: ReturnType<typeof compareCpmmSlippage>;
  }> = [];

  if (state?.rungs?.length) {
    const fetched = await Promise.all(
      state.rungs.map(async (rung) => {
        try {
          const pool = await fetchPoolSnapshot(program, rung.marketId);
          const preferredSide = rung.offsetPct >= 0 ? 'yes' : 'no';
          const slippageCompare10Usd = compareCpmmSlippage(
            pool.yesReserveRaw,
            pool.noReserveRaw,
            BigInt(pool.liquidityRaw),
            10 * TOKEN_UNIT,
            pool.feeBps,
            preferredSide,
          );
          return { rung, pool, slippageCompare10Usd };
        } catch {
          return null;
        }
      }),
    );
    for (const item of fetched) {
      if (item) pools.push(item);
    }
  }

  // Compute 20x Long & 20x Short Perp liquidation lines relative to current spot
  const perp20xLong = perpWickComparison(
    feed.spotUsd,
    feed.spotUsd * 0.948,
    feed.spotUsd * 1.03,
    feed.spotUsd * 1.022,
    20,
    true,
  );
  const perp20xShort = perpWickComparison(
    feed.spotUsd,
    feed.spotUsd * 0.97,
    feed.spotUsd * 1.052,
    feed.spotUsd * 0.978,
    20,
    false,
  );

  return {
    rpc: DEFAULT_DEVNET_RPC,
    feed,
    pythOracle,
    collateralMint: state?.collateralMint || process.env.NEXT_PUBLIC_FUSD_MINT || null,
    authority: authorityPubkey || '',
    perpOverlay: {
      long20xLiqUsd: Number(perp20xLong.liqPrice.toFixed(3)),
      short20xLiqUsd: Number(perp20xShort.liqPrice.toFixed(3)),
      simulatedWickDemo: perp20xLong,
    },
    rungs: pools,
    recentResolutions: state?.recentResolutions || [],
  };
}
