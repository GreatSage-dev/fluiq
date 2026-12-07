import fs from 'node:fs';
import path from 'node:path';

export interface LiveAssetFeed {
  symbol: 'SOL' | 'JUP';
  mint: string;
  spotUsd: number;
  change1hPct: number;
  change24hPct: number;
  volume24hUsd: number;
  dexLiquidityUsd: number;
  dexPairUrl: string;
  annualizedVolEst: number;
  phoenixPerpTvlUsd: number;
  fetchedAt: string;
  fromCache: boolean;
}

const SOL_MINT = 'So11111111111111111111111111111111111111112';
const JUP_MINT = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const CACHE_FILE = path.join(process.cwd(), 'evidence', 'market-cache.json');

interface CacheStore {
  [symbol: string]: LiveAssetFeed;
}

function readDiskCache(symbol: string): LiveAssetFeed | null {
  try {
    if (!fs.existsSync(CACHE_FILE)) return null;
    const data = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')) as CacheStore;
    return data[symbol] ? { ...data[symbol], fromCache: true } : null;
  } catch {
    return null;
  }
}

function writeDiskCache(feed: LiveAssetFeed): void {
  try {
    fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
    const existing: CacheStore = fs.existsSync(CACHE_FILE)
      ? (JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')) as CacheStore)
      : {};
    existing[feed.symbol] = feed;
    fs.writeFileSync(CACHE_FILE, JSON.stringify(existing, null, 2));
  } catch {
    // Read-only serverless fs ignores disk cache write cleanly
  }
}

export async function fetchLiveAssetFeed(symbol: 'SOL' | 'JUP' = 'SOL'): Promise<LiveAssetFeed> {
  const mint = symbol === 'JUP' ? JUP_MINT : SOL_MINT;
  try {
    const [dexRes, llamaRes] = await Promise.all([
      fetch(`https://api.dexscreener.com/latest/dex/tokens/${mint}`, {
        signal: AbortSignal.timeout(4500),
        headers: { Accept: 'application/json' },
      }),
      fetch('https://api.llama.fi/protocol/phoenix-perp', {
        signal: AbortSignal.timeout(3500),
        headers: { Accept: 'application/json' },
      }).catch(() => null),
    ]);

    if (!dexRes.ok) throw new Error(`DexScreener HTTP ${dexRes.status}`);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const dexJson = (await dexRes.json()) as { pairs?: any[] };
    const solanaPairs = (dexJson.pairs || [])
      .filter((p) => p.chainId === 'solana' && Number(p.priceUsd) > 0 && ['USDC', 'USDT'].includes(p.quoteToken?.symbol))
      .sort((a, b) => Number(b.liquidity?.usd || 0) - Number(a.liquidity?.usd || 0));

    const top = solanaPairs[0] || (dexJson.pairs || [])[0];
    if (!top) throw new Error(`No DexScreener pair returned for ${symbol}`);

    let phoenixPerpTvlUsd = 0;
    if (llamaRes && llamaRes.ok) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const llamaJson = (await llamaRes.json()) as any;
      const solTvl = llamaJson?.currentChainTvls?.Solana;
      if (typeof solTvl === 'number') phoenixPerpTvlUsd = solTvl;
    }

    const spotUsd = Number(top.priceUsd);
    const change1hPct = Number(top.priceChange?.h1 || 0);
    const change24hPct = Number(top.priceChange?.h24 || 0);
    // Estimate annualized realized vol from hourly + daily range, bounded [0.45, 2.20]
    const dailyMove = Math.max(Math.abs(change24hPct) / 100, (Math.abs(change1hPct) / 100) * Math.sqrt(24));
    const annualizedVolEst = Number(Math.min(2.2, Math.max(0.45, dailyMove * Math.sqrt(365))).toFixed(3));

    const feed: LiveAssetFeed = {
      symbol,
      mint,
      spotUsd,
      change1hPct,
      change24hPct,
      volume24hUsd: Number(top.volume?.h24 || 0),
      dexLiquidityUsd: Number(top.liquidity?.usd || 0),
      dexPairUrl: String(top.url || ''),
      annualizedVolEst,
      phoenixPerpTvlUsd,
      fetchedAt: new Date().toISOString(),
      fromCache: false,
    };
    writeDiskCache(feed);
    return feed;
  } catch (err) {
    const cached = readDiskCache(symbol);
    if (cached) return cached;
    throw err;
  }
}
