'use client';

import { Buffer } from 'buffer';
if (typeof globalThis !== 'undefined' && !globalThis.Buffer) {
  globalThis.Buffer = Buffer;
}

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Connection, PublicKey, Transaction } from '@solana/web3.js';
import { AnchorProvider } from '@coral-xyz/anchor';
import { TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, unpackAccount } from '@solana/spl-token';
import {
  PoolSnapshot,
  buildAtomicCashOutTx,
  buildAtomicEntryTx,
  fetchPoolSnapshot,
  getPmAmmProgram,
} from '@/core/solanaPmAmm';
import { computeReservesForPrice, quoteEntry, SCALE, solveCashOutSplit, TOKEN_UNIT } from '@/core/pmAmmMath';
import { buildFadeMeQuery, parseFadeMeQuery } from '@/core/governor';

export interface LadderRungView {
  rung: {
    marketId: number;
    offsetPct: number;
    strikeUsd: number;
    entrySpotUsd: number;
    seededPriceBps: number;
    createdAt: string;
  };
  pool: PoolSnapshot;
  slippageCompare10Usd: {
    pmAmmSharesRaw: number;
    cpmmSharesRaw: number;
    pmAmmSlippagePct: number;
    cpmmSlippagePct: number;
  };
}

export interface LadderViewPayload {
  rpc: string;
  feed: {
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
  };
  collateralMint: string | null;
  authority: string;
  perpOverlay: {
    long20xLiqUsd: number;
    short20xLiqUsd: number;
  };
  rungs: LadderRungView[];
  recentResolutions: Array<{
    marketId: number;
    strikeUsd: number;
    finalSpotUsd: number;
    winningOutcome: boolean;
    attestationSha256: string;
    resolveTx: string;
    recycleTx?: string;
    resolvedAt: string;
  }>;
}

interface BrowserSolanaProvider {
  publicKey?: PublicKey;
  isPhantom?: boolean;
  isSolflare?: boolean;
  connect: () => Promise<{ publicKey: PublicKey }>;
  signTransaction: (tx: Transaction) => Promise<Transaction>;
  signAllTransactions?: (txs: Transaction[]) => Promise<Transaction[]>;
}

interface ExecutionReceipt {
  id: string;
  kind: 'ENTRY' | 'CASHOUT' | 'FAUCET' | 'REFUSAL' | 'ROLL';
  summary: string;
  detail: string;
  tx?: string;
  explorerUrl?: string;
  timestamp: string;
}

function getInjectedWallet(): BrowserSolanaProvider | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    phantom?: { solana?: BrowserSolanaProvider };
    solflare?: BrowserSolanaProvider;
    solana?: BrowserSolanaProvider;
  };
  return w.phantom?.solana || w.solflare || w.solana || null;
}

export function StrikeWorkbench({
  initialData,
  compactJudgeHeader = false,
}: {
  initialData: LadderViewPayload;
  compactJudgeHeader?: boolean;
}) {
  const [data, setData] = useState<LadderViewPayload>(initialData);
  const [selectedIdx, setSelectedIdx] = useState<number>(0);
  const [side, setSide] = useState<'yes' | 'no'>('yes');
  const [stakeUsd, setStakeUsd] = useState<number>(10);
  const [execMode, setExecMode] = useState<'judge' | 'wallet'>('judge');
  const [walletPk, setWalletPk] = useState<string | null>(null);
  const [showPerpLiq, setShowPerpLiq] = useState<boolean>(true);
  const [wickStress, setWickStress] = useState<boolean>(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [copiedFade, setCopiedFade] = useState<boolean>(false);
  const [fadeBanner, setFadeBanner] = useState<string | null>(null);
  const [lastJudgeShares, setLastJudgeShares] = useState<{ marketId: number; side: 'yes' | 'no'; shares: number } | null>(null);
  const [receipts, setReceipts] = useState<ExecutionReceipt[]>([]);

  const refreshLadder = useCallback(async () => {
    try {
      const res = await fetch('/api/ladder', { cache: 'no-store' });
      const json = await res.json();
      if (json?.ok && Array.isArray(json.rungs)) {
        setData(json);
      }
    } catch {
      // Keep existing snapshot on transient network hiccup
    }
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.search) {
      const parsed = parseFadeMeQuery(window.location.search);
      if (parsed) {
        const idx = data.rungs.findIndex((r) => r.rung.marketId === parsed.marketId);
        if (idx >= 0) setSelectedIdx(idx);
        setSide(parsed.counterSide);
        setStakeUsd(parsed.suggestedStakeUsd);
        setFadeBanner(
          `Counterparty invite loaded for Market #${parsed.marketId}: taking ${parsed.counterSide.toUpperCase()} for $${parsed.suggestedStakeUsd.toFixed(2)}`,
        );
      }
    }
  }, [data.rungs]);

  useEffect(() => {
    const id = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void refreshLadder();
    }, 14_000);
    return () => clearInterval(id);
  }, [refreshLadder]);

  const activeRung = data.rungs[selectedIdx] || data.rungs[0] || null;

  // Auto-align default side when clicking above-spot vs below-spot strike rungs
  const handleSelectRung = (idx: number) => {
    setSelectedIdx(idx);
    const rung = data.rungs[idx];
    if (rung) {
      setSide(rung.rung.offsetPct >= 0 ? 'yes' : 'no');
    }
  };

  const liveEntryQuote = useMemo(() => {
    if (!activeRung) return null;
    const p = activeRung.pool;
    return quoteEntry(
      p.yesReserveRaw,
      p.noReserveRaw,
      BigInt(p.liquidityRaw),
      Math.round(Math.max(1, stakeUsd) * TOKEN_UNIT),
      p.feeBps,
      side,
    );
  }, [activeRung, stakeUsd, side]);

  const liveCashOutPreview = useMemo(() => {
    if (!activeRung || !liveEntryQuote) return null;
    const p = activeRung.pool;
    const Lraw = BigInt(p.liquidityRaw);
    const Ltokens = Number(Lraw / SCALE) / TOKEN_UNIT;
    if (Ltokens <= 0) return null;
    // Project reserves strictly along the Gaussian invariant curve after a +25% favorable odds shift
    const shiftedProbYes =
      side === 'yes'
        ? Math.min(0.95, p.priceYes + 0.25)
        : Math.max(0.05, p.priceYes - 0.25);
    const { yesTokens, noTokens } = computeReservesForPrice(shiftedProbYes, Ltokens);
    return solveCashOutSplit(
      Math.round(yesTokens * TOKEN_UNIT),
      Math.round(noTokens * TOKEN_UNIT),
      Lraw,
      liveEntryQuote.totalSharesOutRaw,
      p.feeBps,
      side === 'yes',
    );
  }, [activeRung, liveEntryQuote, side]);

  // Deterministic 22-candle series anchored strictly to live DexScreener spotUsd + change1hPct
  const candles = useMemo(() => {
    const spot = data.feed.spotUsd || 59.5;
    const start = spot / (1 + (data.feed.change1hPct || 0.6) / 100);
    const count = 22;
    const out: Array<{ open: number; close: number; high: number; low: number; wickEvent?: boolean }> = [];
    let prev = start;
    for (let i = 0; i < count; i++) {
      const progress = (i + 1) / count;
      const wave = Math.sin(i * 0.85) * spot * 0.0045 + Math.cos(i * 1.4) * spot * 0.0025;
      let close = i === count - 1 ? spot : start + (spot - start) * progress + wave;
      let low = Math.min(prev, close) - spot * (0.0022 + ((i * 7) % 5) * 0.0007);
      let high = Math.max(prev, close) + spot * (0.0022 + ((i * 5) % 4) * 0.0007);
      let wickEvent = false;

      // Flash-wick stress candle at index 14: pierces -5.2% (wiping 20x linear perp) then rebounds to live spot
      if (wickStress && i === 14) {
        low = spot * 0.946;
        close = spot * 0.986;
        wickEvent = true;
      }
      if (wickStress && i === 21) {
        close = spot * 1.018;
        high = spot * 1.023;
      }
      out.push({ open: prev, close, high, low, wickEvent });
      prev = close;
    }
    return out;
  }, [data.feed.spotUsd, data.feed.change1hPct, wickStress]);

  const chartBounds = useMemo(() => {
    const prices = candles.flatMap((c) => [c.high, c.low]);
    for (const r of data.rungs) prices.push(r.rung.strikeUsd);
    if (showPerpLiq) prices.push(data.perpOverlay.long20xLiqUsd);
    const minP = Math.min(...prices) * 0.996;
    const maxP = Math.max(...prices) * 1.004;
    return { minP, maxP: Math.max(minP + 0.5, maxP) };
  }, [candles, data.rungs, data.perpOverlay.long20xLiqUsd, showPerpLiq]);

  const priceToY = (p: number) => {
    const H = 290;
    const pad = 18;
    const ratio = (p - chartBounds.minP) / (chartBounds.maxP - chartBounds.minP);
    return H - pad - Math.max(0, Math.min(1, ratio)) * (H - pad * 2);
  };

  const pushReceipt = (r: Omit<ExecutionReceipt, 'id' | 'timestamp'>) => {
    setReceipts((prev) => [
      {
        ...r,
        id: `${Date.now()}-${prev.length}`,
        timestamp: new Date().toLocaleTimeString(),
      },
      ...prev.slice(0, 5),
    ]);
  };

  const handleConnectWallet = async () => {
    const provider = getInjectedWallet();
    if (!provider) {
      pushReceipt({
        kind: 'REFUSAL',
        summary: 'No Phantom or Solflare extension detected',
        detail: 'Use Judge Burner mode for instant 0-extension Devnet execution, or install Phantom/Solflare.',
      });
      return;
    }
    try {
      setBusy('connect');
      const res = await provider.connect();
      const pk = res?.publicKey?.toBase58() || provider.publicKey?.toBase58() || null;
      setWalletPk(pk);
      if (pk) setExecMode('wallet');
    } catch (err) {
      pushReceipt({
        kind: 'REFUSAL',
        summary: 'Wallet connection cancelled',
        detail: err instanceof Error ? err.message : 'User rejected wallet request',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleFaucet = async () => {
    const targetWallet = walletPk;
    if (!targetWallet) {
      await handleConnectWallet();
      return;
    }
    try {
      setBusy('faucet');
      const res = await fetch('/api/faucet', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ wallet: targetWallet, amountUsd: 500 }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || 'Faucet request failed');
      pushReceipt({
        kind: 'FAUCET',
        summary: `Minted $500.00 fUSD to ${targetWallet.slice(0, 4)}...${targetWallet.slice(-4)}`,
        detail: `Collateral mint ${json.mint.slice(0, 6)}... on Solana Devnet`,
        tx: json.tx,
        explorerUrl: `https://solscan.io/tx/${json.tx}?cluster=devnet`,
      });
    } catch (err) {
      pushReceipt({
        kind: 'REFUSAL',
        summary: 'Faucet error',
        detail: err instanceof Error ? err.message : 'Unable to drip Devnet fUSD',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleAtomicEntry = async (simulateLowDexLiquidity = false) => {
    if (!activeRung) return;
    const marketId = activeRung.rung.marketId;

    if (execMode === 'judge' || simulateLowDexLiquidity) {
      try {
        setBusy(simulateLowDexLiquidity ? 'chaos' : 'enter');
        const res = await fetch('/api/judge/trade', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'enter',
            marketId,
            side,
            stakeUsd,
            simulateLowDexLiquidity,
          }),
        });
        const json = await res.json();
        if (res.status === 422 && json.refused) {
          pushReceipt({
            kind: 'REFUSAL',
            summary: `Governor Refused [${json.code}]`,
            detail: json.reason || 'Order blocked by deterministic safety gate',
          });
          return;
        }
        if (!res.ok || !json.ok) throw new Error(json.error || 'Trade failed');
        setLastJudgeShares({ marketId, side, shares: json.sharesOut });
        pushReceipt({
          kind: 'ENTRY',
          summary: `Entered ${side.toUpperCase()} on Market #${marketId} ($${stakeUsd} -> ${json.sharesOut} shares @ ${json.impliedMultiple}x)`,
          detail: `LP fee $${json.lpFeeUsd} · Post-trade solvency ${(json.solvencyRatioAfter * 100).toFixed(1)}%`,
          tx: json.tx,
          explorerUrl: json.explorerUrl,
        });
        await refreshLadder();
      } catch (err) {
        pushReceipt({
          kind: 'REFUSAL',
          summary: 'Entry failed',
          detail: err instanceof Error ? err.message : 'Devnet broadcast error',
        });
      } finally {
        setBusy(null);
      }
      return;
    }

    // Connected Phantom/Solflare wallet flow
    const injected = getInjectedWallet();
    if (!injected || !injected.publicKey) {
      await handleConnectWallet();
      return;
    }
    try {
      setBusy('enter');
      const connection = new Connection(data.rpc, 'confirmed');
      const walletAdapter = {
        publicKey: injected.publicKey,
        signTransaction: (tx: Transaction) => injected.signTransaction(tx),
        signAllTransactions: (txs: Transaction[]) =>
          injected.signAllTransactions ? injected.signAllTransactions(txs) : Promise.all(txs.map((t) => injected.signTransaction(t))),
      };
      const provider = new AnchorProvider(connection, walletAdapter as never, { commitment: 'confirmed' });
      const program = getPmAmmProgram(provider);
      const freshSnap = await fetchPoolSnapshot(program, marketId);
      const { tx, quote } = await buildAtomicEntryTx(
        program,
        injected.publicKey,
        freshSnap,
        Math.round(stakeUsd * TOKEN_UNIT),
        side,
      );
      const latest = await connection.getLatestBlockhash('confirmed');
      tx.recentBlockhash = latest.blockhash;
      tx.feePayer = injected.publicKey;
      const signed = await injected.signTransaction(tx);
      const sig = await connection.sendRawTransaction(signed.serialize(), { skipPreflight: false });
      await connection.confirmTransaction({ signature: sig, ...latest }, 'confirmed');
      pushReceipt({
        kind: 'ENTRY',
        summary: `Wallet Entered ${side.toUpperCase()} #${marketId} (${(quote.totalSharesOutRaw / 1e6).toFixed(2)} shares @ ${quote.impliedMultiple.toFixed(2)}x)`,
        detail: `Signed by ${injected.publicKey.toBase58().slice(0, 6)}...`,
        tx: sig,
        explorerUrl: `https://solscan.io/tx/${sig}?cluster=devnet`,
      });
      await refreshLadder();
    } catch (err) {
      pushReceipt({
        kind: 'REFUSAL',
        summary: 'Wallet entry failed',
        detail: err instanceof Error ? err.message : 'Check fUSD balance (click Claim $500 fUSD first)',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleInstantCashOut = async () => {
    if (!activeRung) return;
    const targetMarketId = lastJudgeShares?.marketId || activeRung.rung.marketId;
    const targetSide = lastJudgeShares?.side || side;

    if (execMode === 'judge') {
      try {
        setBusy('cashout');
        const res = await fetch('/api/judge/trade', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'cashout',
            marketId: targetMarketId,
            side: targetSide,
            sharesToExit: lastJudgeShares ? Number((lastJudgeShares.shares * 0.5).toFixed(4)) : undefined,
          }),
        });
        const json = await res.json();
        if (!res.ok || !json.ok) throw new Error(json.error || 'Cash-out failed');
        setLastJudgeShares((prev) =>
          prev ? { ...prev, shares: Math.max(0, Number((prev.shares - json.sharesExited).toFixed(4))) } : null,
        );
        pushReceipt({
          kind: 'CASHOUT',
          summary: `Instant Mid-Round Cash-Out on #${targetMarketId}: $${json.payoutUsd} USD returned`,
          detail: `Merged ${json.sharesExited} shares pre-expiry · 2nd LP fee $${json.lpFeeUsd} · Solvency ${(json.solvencyRatioAfter * 100).toFixed(1)}%`,
          tx: json.tx,
          explorerUrl: json.explorerUrl,
        });
        await refreshLadder();
      } catch (err) {
        pushReceipt({
          kind: 'REFUSAL',
          summary: 'Cash-out blocked',
          detail: err instanceof Error ? err.message : 'Enter a position first before cashing out mid-round',
        });
      } finally {
        setBusy(null);
      }
      return;
    }

    const injected = getInjectedWallet();
    if (!injected || !injected.publicKey) {
      await handleConnectWallet();
      return;
    }
    try {
      setBusy('cashout');
      const connection = new Connection(data.rpc, 'confirmed');
      const walletAdapter = {
        publicKey: injected.publicKey,
        signTransaction: (tx: Transaction) => injected.signTransaction(tx),
        signAllTransactions: (txs: Transaction[]) =>
          injected.signAllTransactions ? injected.signAllTransactions(txs) : Promise.all(txs.map((t) => injected.signTransaction(t))),
      };
      const provider = new AnchorProvider(connection, walletAdapter as never, { commitment: 'confirmed' });
      const program = getPmAmmProgram(provider);
      const freshSnap = await fetchPoolSnapshot(program, activeRung.rung.marketId);
      const outcomeMint = new PublicKey(side === 'yes' ? freshSnap.yesMint : freshSnap.noMint);
      const userAta = getAssociatedTokenAddressSync(outcomeMint, injected.publicKey, false, TOKEN_PROGRAM_ID);
      const info = await connection.getAccountInfo(userAta, 'confirmed');
      const heldRaw = info ? Number(unpackAccount(userAta, info, TOKEN_PROGRAM_ID).amount) : 0;
      if (heldRaw <= 0) throw new Error(`0 ${side.toUpperCase()} shares held on Market #${activeRung.rung.marketId}`);

      const { tx, quote } = await buildAtomicCashOutTx(program, injected.publicKey, freshSnap, heldRaw, side);
      const latest = await connection.getLatestBlockhash('confirmed');
      tx.recentBlockhash = latest.blockhash;
      tx.feePayer = injected.publicKey;
      const signed = await injected.signTransaction(tx);
      const sig = await connection.sendRawTransaction(signed.serialize(), { skipPreflight: false });
      await connection.confirmTransaction({ signature: sig, ...latest }, 'confirmed');
      pushReceipt({
        kind: 'CASHOUT',
        summary: `Wallet Cashed Out $${(quote.payoutNetRaw / 1e6).toFixed(2)} USD pre-expiry`,
        detail: `Atomic swap + sell_outcome_tokens confirmed`,
        tx: sig,
        explorerUrl: `https://solscan.io/tx/${sig}?cluster=devnet`,
      });
      await refreshLadder();
    } catch (err) {
      pushReceipt({
        kind: 'REFUSAL',
        summary: 'Wallet cash-out error',
        detail: err instanceof Error ? err.message : 'Unable to cash out position',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleRollLadder = async () => {
    try {
      setBusy('roll');
      const res = await fetch('/api/keeper/roll', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ durationSec: 3600 }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || 'Roll failed');
      pushReceipt({
        kind: 'ROLL',
        summary: `Seeded 4 fresh Devnet SOL strike pools around $${Number(json.spotUsd).toFixed(2)}`,
        detail: `Markets ${json.state.rungs.map((r: { marketId: number }) => `#${r.marketId}`).join(', ')} live on pm-AMM`,
      });
      await refreshLadder();
    } catch (err) {
      pushReceipt({
        kind: 'REFUSAL',
        summary: 'Ladder roll failed',
        detail: err instanceof Error ? err.message : 'Devnet RPC timeout',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleCopyFadeLink = async () => {
    if (!activeRung || typeof window === 'undefined') return;
    const qs = buildFadeMeQuery(
      activeRung.rung.marketId,
      side,
      stakeUsd,
      liveEntryQuote?.impliedMultiple,
    );
    const url = `${window.location.origin}${window.location.pathname}${qs}#workbench`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedFade(true);
      setTimeout(() => setCopiedFade(false), 2000);
    } catch {
      setFadeBanner(`Share counterparty URL: ${url}`);
    }
  };

  const solvencyPct = activeRung ? Math.min(999, activeRung.pool.solvency.solvencyRatio * 100) : 100;

  return (
    <div className="num">
      {fadeBanner && (
        <div
          style={{
            marginBottom: 16,
            padding: '12px 16px',
            borderRadius: 'var(--r-control)',
            background: 'var(--accent-soft)',
            border: '1px solid var(--accent)',
            color: 'var(--ink)',
            fontSize: 'var(--text-sm)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <span>{fadeBanner}</span>
          <button className="btn-ghost" style={{ height: 32, padding: '0 12px' }} onClick={() => setFadeBanner(null)}>
            Dismiss
          </button>
        </div>
      )}

      {/* Top Live Telemetry & Controls Strip */}
      <div
        className="panel-subtle"
        style={{
          marginBottom: 20,
          padding: '14px 20px',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 16,
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 24 }}>
          <div>
            <div style={{ fontSize: 'var(--text-sm)', color: 'var(--ink-muted)' }}>SOL / USD (DexScreener)</div>
            <div style={{ fontSize: '1.35rem', fontWeight: 600 }}>
              ${data.feed.spotUsd.toFixed(2)}{' '}
              <span
                style={{
                  fontSize: 'var(--text-sm)',
                  fontWeight: 500,
                  color: data.feed.change24hPct >= 0 ? 'var(--emerald)' : 'var(--crimson)',
                }}
              >
                {data.feed.change24hPct >= 0 ? '+' : ''}
                {data.feed.change24hPct.toFixed(2)}%
              </span>
            </div>
          </div>
          <div>
            <div style={{ fontSize: 'var(--text-sm)', color: 'var(--ink-muted)' }}>DEX Liquidity</div>
            <div style={{ fontSize: 'var(--text-body)', fontWeight: 500 }}>
              ${(data.feed.dexLiquidityUsd / 1_000_000).toFixed(2)}M
            </div>
          </div>
          <div>
            <div style={{ fontSize: 'var(--text-sm)', color: 'var(--ink-muted)' }}>Phoenix Perp TVL</div>
            <div style={{ fontSize: 'var(--text-body)', fontWeight: 500 }}>
              ${(data.feed.phoenixPerpTvlUsd / 1_000_000).toFixed(2)}M
            </div>
          </div>
          <div>
            <div style={{ fontSize: 'var(--text-sm)', color: 'var(--ink-muted)' }}>20x Long Perp Liq</div>
            <div style={{ fontSize: 'var(--text-body)', fontWeight: 600, color: 'var(--crimson)' }}>
              ${data.perpOverlay.long20xLiqUsd.toFixed(2)}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <div className="segmented" role="tablist" aria-label="Chart scenario">
            <button
              type="button"
              className="seg-item"
              data-active={!wickStress}
              onClick={() => setWickStress(false)}
            >
              Live feed
            </button>
            <button
              type="button"
              className="seg-item"
              data-active={wickStress}
              onClick={() => setWickStress(true)}
            >
              Replay -5.2% flash wick
            </button>
          </div>

          <div className="segmented" role="group" aria-label="Perp liquidation overlay">
            <button
              type="button"
              className="seg-item"
              data-active={showPerpLiq}
              onClick={() => setShowPerpLiq((v) => !v)}
            >
              {showPerpLiq ? '20x Perp Liq: Shown' : '20x Perp Liq: Hidden'}
            </button>
          </div>
        </div>
      </div>

      <div className="workbench-grid">
        {/* LEFT: 2D Price-Time Candlestick & Interactive pm-AMM Strike Grid */}
        <div className="panel">
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, marginBottom: 12 }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '1.125rem', fontWeight: 600 }}>
                2D Price-Time Strike Grid
              </h3>
              <p style={{ margin: '4px 0 0', fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)' }}>
                Click any horizontal strike band to load its live Solana Devnet pm-AMM pool
              </p>
            </div>
            {wickStress && (
              <div
                style={{
                  padding: '6px 12px',
                  borderRadius: 8,
                  background: 'var(--emerald-soft)',
                  color: 'var(--emerald)',
                  fontSize: 'var(--text-sm)',
                  fontWeight: 500,
                }}
              >
                20x Perp wiped (-100%) · Fluiq survived wick
              </div>
            )}
          </div>

          {/* Vector SVG Candlestick + Strike Overlay */}
          <div style={{ width: '100%', overflow: 'hidden', border: '1px solid var(--border)', borderRadius: 12, background: 'var(--surface)', padding: 10 }}>
            <svg viewBox="0 0 680 290" style={{ width: '100%', height: 'auto', display: 'block' }} role="img" aria-label="SOL price chart with pm-AMM strike bands">
              {/* Subtle horizontal grid */}
              {[0.2, 0.4, 0.6, 0.8].map((frac) => {
                const y = 18 + frac * (290 - 36);
                return <line key={frac} x1={12} y1={y} x2={540} y2={y} stroke="var(--border)" strokeWidth={1} />;
              })}

              {/* 4 Live On-Chain Strike Bands */}
              {data.rungs.map((item, idx) => {
                const y = priceToY(item.rung.strikeUsd);
                const selected = idx === selectedIdx;
                const mult = item.rung.offsetPct >= 0 ? item.pool.impliedMultipleYes : item.pool.impliedMultipleNo;
                return (
                  <g
                    key={item.rung.marketId}
                    onClick={() => handleSelectRung(idx)}
                    style={{ cursor: 'pointer' }}
                  >
                    <line
                      x1={12}
                      y1={y}
                      x2={544}
                      y2={y}
                      stroke={selected ? 'var(--accent)' : 'var(--ink-muted)'}
                      strokeWidth={selected ? 2 : 1}
                      strokeDasharray={selected ? undefined : '4 4'}
                    />
                    <rect
                      x={548}
                      y={y - 12}
                      width={124}
                      height={24}
                      rx={6}
                      fill={selected ? 'var(--accent)' : 'var(--bg)'}
                      stroke={selected ? 'var(--accent)' : 'var(--border-strong)'}
                    />
                    <text
                      x={610}
                      y={y + 4}
                      textAnchor="middle"
                      fontSize={12}
                      fontWeight={600}
                      fill={selected ? 'var(--ink-on-dark)' : 'var(--ink)'}
                    >
                      ${item.rung.strikeUsd.toFixed(2)} · {mult}x
                    </text>
                  </g>
                );
              })}

              {/* 20x Perp Liquidation Threshold Line */}
              {showPerpLiq && (
                <g>
                  <line
                    x1={12}
                    y1={priceToY(data.perpOverlay.long20xLiqUsd)}
                    x2={544}
                    y2={priceToY(data.perpOverlay.long20xLiqUsd)}
                    stroke="var(--crimson)"
                    strokeWidth={1.75}
                    strokeDasharray="6 3"
                  />
                  <rect
                    x={16}
                    y={Math.min(262, priceToY(data.perpOverlay.long20xLiqUsd) - 22)}
                    width={214}
                    height={20}
                    rx={4}
                    fill="var(--crimson-soft)"
                  />
                  <text
                    x={24}
                    y={Math.min(276, priceToY(data.perpOverlay.long20xLiqUsd) - 8)}
                    fontSize={12}
                    fontWeight={600}
                    fill="var(--crimson)"
                  >
                    20x Perp Liquidated @ ${data.perpOverlay.long20xLiqUsd.toFixed(2)}
                  </text>
                </g>
              )}

              {/* Candlesticks */}
              {candles.map((c, i) => {
                const xCenter = 28 + i * 23;
                const yOpen = priceToY(c.open);
                const yClose = priceToY(c.close);
                const yHigh = priceToY(c.high);
                const yLow = priceToY(c.low);
                const bull = c.close >= c.open;
                const color = c.wickEvent ? 'var(--crimson)' : bull ? 'var(--emerald)' : 'var(--ink-secondary)';
                const bodyTop = Math.min(yOpen, yClose);
                const bodyHeight = Math.max(3, Math.abs(yClose - yOpen));
                return (
                  <g key={i}>
                    <line x1={xCenter} y1={yHigh} x2={xCenter} y2={yLow} stroke={color} strokeWidth={1.5} />
                    <rect x={xCenter - 6} y={bodyTop} width={12} height={bodyHeight} rx={2} fill={color} />
                  </g>
                );
              })}
            </svg>
          </div>

          {/* 4 Clickable Strike Rung Selector Cards */}
          <div className="rung-list">
            {data.rungs.map((item, idx) => {
              const isAbove = item.rung.offsetPct >= 0;
              const mult = isAbove ? item.pool.impliedMultipleYes : item.pool.impliedMultipleNo;
              const probPct = ((isAbove ? item.pool.priceYes : item.pool.priceNo) * 100).toFixed(1);
              return (
                <button
                  key={item.rung.marketId}
                  type="button"
                  className="rung-btn"
                  data-selected={idx === selectedIdx}
                  onClick={() => handleSelectRung(idx)}
                >
                  <div style={{ display: 'flex', width: '100%', justifyContent: 'space-between', alignItems: 'baseline' }}>
                    <span style={{ fontWeight: 600, fontSize: 'var(--text-body)' }}>
                      SOL {isAbove ? '>' : '<'} ${item.rung.strikeUsd.toFixed(2)}
                    </span>
                    <span style={{ fontWeight: 600, color: 'var(--accent)', fontSize: 'var(--text-body)' }}>
                      {mult}x
                    </span>
                  </div>
                  <div style={{ display: 'flex', width: '100%', justifyContent: 'space-between', fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)' }}>
                    <span>
                      Market #{item.rung.marketId} ({item.rung.offsetPct >= 0 ? '+' : ''}
                      {item.rung.offsetPct.toFixed(1)}%)
                    </span>
                    <span>{probPct}% odds</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* RIGHT: 1-Click Order Ticket, Mid-Round Cash-Out & pm-AMM Diagnostics */}
        <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Execution Mode Switch */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <div className="segmented" role="tablist" aria-label="Execution wallet mode" style={{ width: '100%' }}>
              <button
                type="button"
                className="seg-item"
                style={{ flex: 1 }}
                data-active={execMode === 'judge'}
                onClick={() => setExecMode('judge')}
              >
                Judge Burner (0-Setup)
              </button>
              <button
                type="button"
                className="seg-item"
                style={{ flex: 1 }}
                data-active={execMode === 'wallet'}
                onClick={() => {
                  if (!walletPk) void handleConnectWallet();
                  else setExecMode('wallet');
                }}
              >
                {walletPk ? `${walletPk.slice(0, 4)}...${walletPk.slice(-4)}` : 'Phantom / Solflare'}
              </button>
            </div>
          </div>

          {execMode === 'wallet' && (
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn-ghost"
                style={{ flex: 1 }}
                disabled={busy !== null}
                onClick={() => void handleFaucet()}
              >
                {busy === 'faucet' ? 'Minting fUSD...' : 'Claim $500 Test fUSD'}
              </button>
            </div>
          )}

          {activeRung ? (
            <>
              <div style={{ paddingBottom: 12, borderBottom: '1px solid var(--border)' }}>
                <div style={{ fontSize: 'var(--text-sm)', color: 'var(--ink-muted)' }}>
                  Selected Pool · Market #{activeRung.rung.marketId}
                </div>
                <div style={{ fontSize: '1.15rem', fontWeight: 600, marginTop: 2 }}>
                  SOL &gt; ${activeRung.rung.strikeUsd.toFixed(2)}
                </div>
              </div>

              {/* Direction Segmented Control */}
              <div>
                <div style={{ fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)', marginBottom: 6 }}>
                  Direction
                </div>
                <div className="segmented" style={{ width: '100%' }}>
                  <button
                    type="button"
                    className="seg-item"
                    style={{ flex: 1 }}
                    data-active={side === 'yes'}
                    onClick={() => setSide('yes')}
                  >
                    Above strike (YES · {activeRung.pool.impliedMultipleYes}x)
                  </button>
                  <button
                    type="button"
                    className="seg-item"
                    style={{ flex: 1 }}
                    data-active={side === 'no'}
                    onClick={() => setSide('no')}
                  >
                    Below strike (NO · {activeRung.pool.impliedMultipleNo}x)
                  </button>
                </div>
              </div>

              {/* Stake Input + Presets */}
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)', marginBottom: 6 }}>
                  <label htmlFor="stake-input">Stake (fUSD · Capped Max Loss)</label>
                  <span>Borrow fee: $0.00</span>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    id="stake-input"
                    type="number"
                    min={1}
                    max={500}
                    value={stakeUsd}
                    onChange={(e) => setStakeUsd(Math.max(1, Number(e.target.value) || 1))}
                    style={{
                      flex: 1,
                      height: 40,
                      padding: '0 12px',
                      borderRadius: 'var(--r-control)',
                      border: '1px solid var(--border-strong)',
                      background: 'var(--bg)',
                      color: 'var(--ink)',
                      fontWeight: 500,
                    }}
                  />
                  <div className="segmented">
                    {[10, 25, 50].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        className="seg-item"
                        data-active={stakeUsd === preset}
                        onClick={() => setStakeUsd(preset)}
                      >
                        ${preset}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Deterministic Ticket Breakdown */}
              {liveEntryQuote && (
                <div className="panel-subtle" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 'var(--text-sm)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--ink-secondary)' }}>Liquidation price</span>
                    <span style={{ fontWeight: 600, color: 'var(--emerald)' }}>NONE (Wick-Proof)</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--ink-secondary)' }}>Implied multiple</span>
                    <span style={{ fontWeight: 600 }}>{liveEntryQuote.impliedMultiple.toFixed(2)}x</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--ink-secondary)' }}>Estimated payout at expiry</span>
                    <span style={{ fontWeight: 600 }}>${(liveEntryQuote.totalSharesOutRaw / 1e6).toFixed(2)}</span>
                  </div>
                  {liveCashOutPreview && (
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: 'var(--ink-secondary)' }}>Mid-round cash-out (+25% odds)</span>
                      <span style={{ fontWeight: 600, color: 'var(--accent)' }}>
                        ${(liveCashOutPreview.payoutNetRaw / 1e6).toFixed(2)} instant
                      </span>
                    </div>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--ink-secondary)' }}>Pro-rata pool solvency</span>
                    <span style={{ fontWeight: 600, color: solvencyPct >= 98 ? 'var(--emerald)' : 'var(--crimson)' }}>
                      {solvencyPct.toFixed(1)}%
                    </span>
                  </div>
                </div>
              )}

              {/* Primary 1-Click Atomic Entry CTA */}
              <button
                type="button"
                className="btn-primary"
                style={{ width: '100%', height: 44 }}
                disabled={busy !== null}
                onClick={() => void handleAtomicEntry(false)}
              >
                {busy === 'enter'
                  ? 'Confirming Atomic Buy + Swap on Devnet...'
                  : `Enter ${side.toUpperCase()} ($${stakeUsd.toFixed(0)} Atomic Devnet TX)`}
              </button>

              {/* Secondary Operational Actions: Instant Mid-Round Cash-Out + Fade-Me Share */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={busy !== null}
                  onClick={() => void handleInstantCashOut()}
                >
                  {busy === 'cashout' ? 'Cashing out...' : '1-Click Cash-Out'}
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => void handleCopyFadeLink()}
                >
                  {copiedFade ? 'Copied Fade URL' : 'Copy Fade-Me Link'}
                </button>
              </div>

              {/* Judge / Adversarial Controls */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, paddingTop: 8, borderTop: '1px solid var(--border)' }}>
                <button
                  type="button"
                  className="btn-crimson"
                  disabled={busy !== null}
                  onClick={() => void handleAtomicEntry(true)}
                >
                  {busy === 'chaos' ? 'Testing Gate...' : 'Test 422 Refusal Gate'}
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={busy !== null}
                  onClick={() => void handleRollLadder()}
                >
                  {busy === 'roll' ? 'Seeding 4 Pools...' : 'Roll Fresh Ladder'}
                </button>
              </div>

              {/* Compact pm-AMM vs CPMM Slippage Strip */}
              <div style={{ fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)', paddingTop: 8, borderTop: '1px solid var(--border)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Gaussian pm-AMM impact ($10)</span>
                  <span style={{ fontWeight: 500, color: 'var(--ink)' }}>
                    {activeRung.slippageCompare10Usd.pmAmmSlippagePct.toFixed(2)}% vs{' '}
                    {activeRung.slippageCompare10Usd.cpmmSlippagePct.toFixed(2)}% CPMM
                  </span>
                </div>
              </div>
            </>
          ) : (
            <div style={{ padding: 20, textAlign: 'center', color: 'var(--ink-secondary)' }}>
              <p>No active strike pools loaded yet.</p>
              <button type="button" className="btn-primary" onClick={() => void handleRollLadder()}>
                Seed 4-Strike Devnet Ladder
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Live On-Chain Transaction & Refusal Receipt Stream */}
      {(receipts.length > 0 || compactJudgeHeader) && (
        <div className="panel" style={{ marginTop: 20 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 12 }}>
            <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 600 }}>
              Live Execution & Governor Receipts
            </h3>
            <span style={{ fontSize: 'var(--text-sm)', color: 'var(--ink-muted)' }}>
              Program EvWE8LG...75yV (Solana Devnet)
            </span>
          </div>
          {receipts.length === 0 ? (
            <div style={{ fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)' }}>
              Click Enter, 1-Click Cash-Out, or Test 422 Refusal Gate above to record live verifiable receipts here.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {receipts.map((r) => (
                <div
                  key={r.id}
                  style={{
                    padding: '10px 14px',
                    borderRadius: 10,
                    background: r.kind === 'REFUSAL' ? 'var(--crimson-soft)' : 'var(--surface)',
                    border: `1px solid ${r.kind === 'REFUSAL' ? 'rgba(217,45,32,0.28)' : 'var(--border)'}`,
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    fontSize: 'var(--text-sm)',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600, color: r.kind === 'REFUSAL' ? 'var(--crimson)' : 'var(--ink)' }}>
                      {r.summary}
                    </div>
                    <div style={{ color: 'var(--ink-secondary)' }}>
                      {r.detail} · {r.timestamp}
                    </div>
                  </div>
                  {r.explorerUrl && (
                    <a
                      href={r.explorerUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="btn-ghost"
                      style={{ height: 32, padding: '0 12px' }}
                    >
                      View on Solscan
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
