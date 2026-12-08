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
  pythOracle?: {
    feedAccount: string;
    priceUsd: number;
    confidenceUsd: number;
    slot: number;
    publishedAtIso: string;
  } | null;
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
  connect: () => Promise<{ publicKey: PublicKey }>;
  signTransaction: (tx: Transaction) => Promise<Transaction>;
  signAllTransactions?: (txs: Transaction[]) => Promise<Transaction[]>;
}

interface TradeActivity {
  id: string;
  kind: 'BUY' | 'CASHOUT' | 'FAUCET' | 'NOTICE';
  title: string;
  subtitle: string;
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

export function StrikeWorkbench({ initialData }: { initialData: LadderViewPayload }) {
  const [data, setData] = useState<LadderViewPayload>(initialData);
  const [selectedIdx, setSelectedIdx] = useState<number>(0);
  const [side, setSide] = useState<'yes' | 'no'>('yes');
  const [stakeUsd, setStakeUsd] = useState<number>(10);
  const [walletMode, setWalletMode] = useState<'instant' | 'extension'>('instant');
  const [walletPk, setWalletPk] = useState<string | null>(null);
  const [showPerpLine, setShowPerpLine] = useState<boolean>(true);
  const [previewWick, setPreviewWick] = useState<boolean>(false);
  const [showDetails, setShowDetails] = useState<boolean>(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [copiedShare, setCopiedShare] = useState<boolean>(false);
  const [inviteBanner, setInviteBanner] = useState<string | null>(null);
  const [openPosition, setOpenPosition] = useState<{
    marketId: number;
    strikeUsd: number;
    side: 'yes' | 'no';
    shares: number;
    stakeUsd: number;
  } | null>(null);
  const [activity, setActivity] = useState<TradeActivity[]>([]);

  const refreshLadder = useCallback(async () => {
    try {
      const res = await fetch('/api/ladder', { cache: 'no-store' });
      const json = await res.json();
      if (json?.ok && Array.isArray(json.rungs)) setData(json);
    } catch {
      // Keep last live snapshot on transient error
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
        setInviteBanner(
          `Opposite-side invite loaded: take ${parsed.counterSide === 'yes' ? 'Above' : 'Below'} target on Market #${parsed.marketId} for $${parsed.suggestedStakeUsd.toFixed(0)}`,
        );
      }
    }
  }, [data.rungs]);

  useEffect(() => {
    const id = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void refreshLadder();
    }, 15_000);
    return () => clearInterval(id);
  }, [refreshLadder]);

  const activeRung = data.rungs[selectedIdx] || data.rungs[0] || null;

  const handleSelectRung = (idx: number) => {
    setSelectedIdx(idx);
    const rung = data.rungs[idx];
    if (rung) setSide(rung.rung.offsetPct >= 0 ? 'yes' : 'no');
  };

  const entryQuote = useMemo(() => {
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

  const earlyExitPreview = useMemo(() => {
    if (!activeRung || !entryQuote) return null;
    const p = activeRung.pool;
    const Lraw = BigInt(p.liquidityRaw);
    const Ltokens = Number(Lraw / SCALE) / TOKEN_UNIT;
    if (Ltokens <= 0) return null;
    const shiftedProbYes =
      side === 'yes'
        ? Math.min(0.95, p.priceYes + 0.25)
        : Math.max(0.05, p.priceYes - 0.25);
    const { yesTokens, noTokens } = computeReservesForPrice(shiftedProbYes, Ltokens);
    return solveCashOutSplit(
      Math.round(yesTokens * TOKEN_UNIT),
      Math.round(noTokens * TOKEN_UNIT),
      Lraw,
      entryQuote.totalSharesOutRaw,
      p.feeBps,
      side === 'yes',
    );
  }, [activeRung, entryQuote, side]);

  // Deterministic 22-candle SOL series anchored to live DexScreener spot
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
      if (previewWick && i === 14) {
        low = spot * 0.946;
        close = spot * 0.986;
        wickEvent = true;
      }
      if (previewWick && i === 21) {
        close = spot * 1.018;
        high = spot * 1.023;
      }
      out.push({ open: prev, close, high, low, wickEvent });
      prev = close;
    }
    return out;
  }, [data.feed.spotUsd, data.feed.change1hPct, previewWick]);

  const chartBounds = useMemo(() => {
    const prices = candles.flatMap((c) => [c.high, c.low]);
    for (const r of data.rungs) prices.push(r.rung.strikeUsd);
    if (showPerpLine) prices.push(data.perpOverlay.long20xLiqUsd);
    const minP = Math.min(...prices) * 0.996;
    const maxP = Math.max(...prices) * 1.004;
    return { minP, maxP: Math.max(minP + 0.5, maxP) };
  }, [candles, data.rungs, data.perpOverlay.long20xLiqUsd, showPerpLine]);

  const priceToY = (p: number) => {
    const H = 280;
    const pad = 18;
    const ratio = (p - chartBounds.minP) / (chartBounds.maxP - chartBounds.minP);
    return H - pad - Math.max(0, Math.min(1, ratio)) * (H - pad * 2);
  };

  const addActivity = (item: Omit<TradeActivity, 'id' | 'timestamp'>) => {
    setActivity((prev) => [
      { ...item, id: `${Date.now()}-${prev.length}`, timestamp: new Date().toLocaleTimeString() },
      ...prev.slice(0, 6),
    ]);
  };

  const handleConnectWallet = async () => {
    const provider = getInjectedWallet();
    if (!provider) {
      addActivity({
        kind: 'NOTICE',
        title: 'No browser wallet found',
        subtitle: 'Stay on Instant Devnet Wallet to trade immediately, or install Phantom / Solflare.',
      });
      return;
    }
    try {
      setBusy('connect');
      const res = await provider.connect();
      const pk = res?.publicKey?.toBase58() || provider.publicKey?.toBase58() || null;
      setWalletPk(pk);
      if (pk) setWalletMode('extension');
    } catch (err) {
      addActivity({
        kind: 'NOTICE',
        title: 'Wallet connection cancelled',
        subtitle: err instanceof Error ? err.message : 'Request was dismissed',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleClaimTestUsd = async () => {
    if (!walletPk) {
      await handleConnectWallet();
      return;
    }
    try {
      setBusy('faucet');
      const res = await fetch('/api/faucet', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ wallet: walletPk, amountUsd: 500 }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || 'Could not send test USD');
      addActivity({
        kind: 'FAUCET',
        title: 'Added $500 test USD to your wallet',
        subtitle: `Sent to ${walletPk.slice(0, 4)}...${walletPk.slice(-4)} on Solana Devnet`,
        explorerUrl: `https://solscan.io/tx/${json.tx}?cluster=devnet`,
      });
    } catch (err) {
      addActivity({
        kind: 'NOTICE',
        title: 'Test USD request failed',
        subtitle: err instanceof Error ? err.message : 'Please try again',
      });
    } finally {
      setBusy(null);
    }
  };

  const handlePlaceTrade = async (testSafetyCheck = false) => {
    if (!activeRung) return;
    const marketId = activeRung.rung.marketId;

    if (walletMode === 'instant' || testSafetyCheck) {
      try {
        setBusy(testSafetyCheck ? 'safety' : 'buy');
        const res = await fetch('/api/judge/trade', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'enter',
            marketId,
            side,
            stakeUsd,
            simulateLowDexLiquidity: testSafetyCheck,
          }),
        });
        const json = await res.json();
        if (res.status === 422 && json.refused) {
          addActivity({
            kind: 'NOTICE',
            title: 'Safety guard blocked unsafe order',
            subtitle: json.reason || 'Pool did not meet minimum liquidity or solvency rules',
          });
          return;
        }
        if (!res.ok || !json.ok) throw new Error(json.error || 'Trade could not be submitted');
        setOpenPosition({
          marketId,
          strikeUsd: activeRung.rung.strikeUsd,
          side,
          shares: json.sharesOut,
          stakeUsd,
        });
        addActivity({
          kind: 'BUY',
          title: `Bought ${side === 'yes' ? 'Above' : 'Below'} $${activeRung.rung.strikeUsd.toFixed(2)} for $${stakeUsd}`,
          subtitle: `Received ${json.sharesOut} shares (${json.impliedMultiple}x potential) · Pool solvency ${(json.solvencyRatioAfter * 100).toFixed(0)}%`,
          explorerUrl: json.explorerUrl,
        });
        await refreshLadder();
      } catch (err) {
        addActivity({
          kind: 'NOTICE',
          title: 'Trade failed',
          subtitle: err instanceof Error ? err.message : 'Devnet RPC did not confirm in time',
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
      setBusy('buy');
      const connection = new Connection(data.rpc, 'confirmed');
      const adapter = {
        publicKey: injected.publicKey,
        signTransaction: (tx: Transaction) => injected.signTransaction(tx),
        signAllTransactions: (txs: Transaction[]) =>
          injected.signAllTransactions ? injected.signAllTransactions(txs) : Promise.all(txs.map((t) => injected.signTransaction(t))),
      };
      const provider = new AnchorProvider(connection, adapter as never, { commitment: 'confirmed' });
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
      const sharesOut = Number((quote.totalSharesOutRaw / 1e6).toFixed(2));
      setOpenPosition({
        marketId,
        strikeUsd: activeRung.rung.strikeUsd,
        side,
        shares: sharesOut,
        stakeUsd,
      });
      addActivity({
        kind: 'BUY',
        title: `Bought ${side === 'yes' ? 'Above' : 'Below'} $${activeRung.rung.strikeUsd.toFixed(2)} for $${stakeUsd}`,
        subtitle: `Received ${sharesOut} shares (${quote.impliedMultiple.toFixed(2)}x potential)`,
        explorerUrl: `https://solscan.io/tx/${sig}?cluster=devnet`,
      });
      await refreshLadder();
    } catch (err) {
      addActivity({
        kind: 'NOTICE',
        title: 'Wallet trade failed',
        subtitle: err instanceof Error ? err.message : 'Click Get $500 Test USD first if your wallet is empty',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleCashOut = async () => {
    const targetMarketId = openPosition?.marketId || activeRung?.rung.marketId;
    const targetSide = openPosition?.side || side;
    if (!targetMarketId) return;

    if (walletMode === 'instant') {
      try {
        setBusy('cashout');
        const res = await fetch('/api/judge/trade', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'cashout',
            marketId: targetMarketId,
            side: targetSide,
          }),
        });
        const json = await res.json();
        if (!res.ok || !json.ok) throw new Error(json.error || 'No open shares to cash out on this strike');
        setOpenPosition(null);
        addActivity({
          kind: 'CASHOUT',
          title: `Cashed out early for $${Number(json.payoutUsd).toFixed(2)}`,
          subtitle: `Closed ${json.sharesExited} shares before expiry · Paid straight to wallet`,
          explorerUrl: json.explorerUrl,
        });
        await refreshLadder();
      } catch (err) {
        addActivity({
          kind: 'NOTICE',
          title: 'Nothing to cash out yet',
          subtitle: err instanceof Error ? err.message : 'Place a trade first, then cash out anytime',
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
      const adapter = {
        publicKey: injected.publicKey,
        signTransaction: (tx: Transaction) => injected.signTransaction(tx),
        signAllTransactions: (txs: Transaction[]) =>
          injected.signAllTransactions ? injected.signAllTransactions(txs) : Promise.all(txs.map((t) => injected.signTransaction(t))),
      };
      const provider = new AnchorProvider(connection, adapter as never, { commitment: 'confirmed' });
      const program = getPmAmmProgram(provider);
      const freshSnap = await fetchPoolSnapshot(program, targetMarketId);
      const outcomeMint = new PublicKey(targetSide === 'yes' ? freshSnap.yesMint : freshSnap.noMint);
      const userAta = getAssociatedTokenAddressSync(outcomeMint, injected.publicKey, false, TOKEN_PROGRAM_ID);
      const info = await connection.getAccountInfo(userAta, 'confirmed');
      const heldRaw = info ? Number(unpackAccount(userAta, info, TOKEN_PROGRAM_ID).amount) : 0;
      if (heldRaw <= 0) throw new Error('Your wallet holds 0 shares on this strike');

      const { tx, quote } = await buildAtomicCashOutTx(program, injected.publicKey, freshSnap, heldRaw, targetSide);
      const latest = await connection.getLatestBlockhash('confirmed');
      tx.recentBlockhash = latest.blockhash;
      tx.feePayer = injected.publicKey;
      const signed = await injected.signTransaction(tx);
      const sig = await connection.sendRawTransaction(signed.serialize(), { skipPreflight: false });
      await connection.confirmTransaction({ signature: sig, ...latest }, 'confirmed');
      setOpenPosition(null);
      addActivity({
        kind: 'CASHOUT',
        title: `Cashed out early for $${(quote.payoutNetRaw / 1e6).toFixed(2)}`,
        subtitle: 'Closed position before expiry on Solana Devnet',
        explorerUrl: `https://solscan.io/tx/${sig}?cluster=devnet`,
      });
      await refreshLadder();
    } catch (err) {
      addActivity({
        kind: 'NOTICE',
        title: 'Cash-out failed',
        subtitle: err instanceof Error ? err.message : 'Unable to close position',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleRefreshStrikes = async () => {
    try {
      setBusy('roll');
      const res = await fetch('/api/keeper/roll', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ durationSec: 43200 }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || 'Could not create new strikes');
      addActivity({
        kind: 'BUY',
        title: `Created 4 fresh SOL price targets around $${Number(json.spotUsd).toFixed(2)}`,
        subtitle: `Markets ${json.state.rungs.map((r: { marketId: number }) => `#${r.marketId}`).join(', ')} are now open`,
      });
      await refreshLadder();
    } catch (err) {
      addActivity({
        kind: 'NOTICE',
        title: 'Refresh failed',
        subtitle: err instanceof Error ? err.message : 'Devnet RPC error',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleShareOpposite = async () => {
    if (!activeRung || typeof window === 'undefined') return;
    const qs = buildFadeMeQuery(activeRung.rung.marketId, side, stakeUsd, entryQuote?.impliedMultiple);
    const url = `${window.location.origin}/trade${qs}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedShare(true);
      setTimeout(() => setCopiedShare(false), 2000);
    } catch {
      setInviteBanner(`Share this link: ${url}`);
    }
  };

  const solvencyPct = activeRung ? Math.min(999, activeRung.pool.solvency.solvencyRatio * 100) : 100;

  return (
    <div className="num">
      {inviteBanner && (
        <div
          style={{
            marginBottom: 16,
            padding: '12px 16px',
            borderRadius: 'var(--r-control)',
            background: 'var(--accent-soft)',
            border: '1px solid var(--accent)',
            fontSize: 'var(--text-sm)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <span>{inviteBanner}</span>
          <button type="button" className="btn-ghost" style={{ height: 32, padding: '0 12px' }} onClick={() => setInviteBanner(null)}>
            Dismiss
          </button>
        </div>
      )}

      {/* Airy Borderless Market & Wallet Header */}
      <div
        style={{
          marginBottom: 28,
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'flex-end',
          justifyContent: 'space-between',
          gap: 20,
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 36 }}>
          <div>
            <div style={{ fontSize: 'var(--text-sm)', color: 'var(--ink-muted)', marginBottom: 4 }}>SOL live price</div>
            <div style={{ fontSize: 'clamp(1.65rem, 2.4vw, 2rem)', fontWeight: 600, letterSpacing: '-0.03em', lineHeight: 1.1 }}>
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
            <div style={{ fontSize: 'var(--text-sm)', color: 'var(--ink-muted)', marginBottom: 4 }}>20x Perp liquidation</div>
            <div style={{ fontSize: 'var(--text-body)', fontWeight: 600, color: 'var(--crimson)' }}>
              ${data.perpOverlay.long20xLiqUsd.toFixed(2)}
            </div>
          </div>

          <div>
            <div style={{ fontSize: 'var(--text-sm)', color: 'var(--ink-muted)', marginBottom: 4 }}>Fluiq liquidation</div>
            <div style={{ fontSize: 'var(--text-body)', fontWeight: 600, color: 'var(--emerald)' }}>
              None
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <div className="segmented" role="tablist" aria-label="Wallet mode">
            <button
              type="button"
              className="seg-item"
              data-active={walletMode === 'instant'}
              onClick={() => setWalletMode('instant')}
            >
              Instant Devnet Wallet
            </button>
            <button
              type="button"
              className="seg-item"
              data-active={walletMode === 'extension'}
              onClick={() => {
                if (!walletPk) void handleConnectWallet();
                else setWalletMode('extension');
              }}
            >
              {walletPk ? `${walletPk.slice(0, 4)}...${walletPk.slice(-4)}` : 'Connect Phantom / Solflare'}
            </button>
          </div>
          {walletMode === 'extension' && (
            <button
              type="button"
              className="btn-ghost"
              disabled={busy !== null}
              onClick={() => void handleClaimTestUsd()}
            >
              {busy === 'faucet' ? 'Sending...' : 'Get $500 Test USD'}
            </button>
          )}
        </div>
      </div>

      {/* Main Two-Column Trading Workspace */}
      <div className="workbench-grid">
        {/* LEFT: Price Chart + 4 Simple Target Cards */}
        <div className="panel">
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16, marginBottom: 24 }}>
            <div>
              <h2 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 600, letterSpacing: '-0.02em' }}>
                Pick a SOL price target
              </h2>
              <p style={{ margin: '4px 0 0', fontSize: 'var(--text-sm)', color: 'var(--ink-muted)' }}>
                Click any target line or card below
              </p>
            </div>

            <div className="segmented" role="group" aria-label="Chart view">
              <button
                type="button"
                className="seg-item"
                data-active={!previewWick}
                onClick={() => setPreviewWick(false)}
              >
                Live chart
              </button>
              <button
                type="button"
                className="seg-item"
                data-active={previewWick}
                onClick={() => {
                  setPreviewWick(true);
                  setShowPerpLine(true);
                }}
              >
                Preview -5.2% flash wick
              </button>
            </div>
          </div>

          {previewWick && (
            <div
              style={{
                marginBottom: 12,
                padding: '10px 14px',
                borderRadius: 10,
                background: 'var(--emerald-soft)',
                color: 'var(--emerald)',
                fontSize: 'var(--text-sm)',
                fontWeight: 500,
              }}
            >
              A -5.2% flash wick wipes out a 20x perp at ${data.perpOverlay.long20xLiqUsd.toFixed(2)}. Your Fluiq position stays open through the dip.
            </div>
          )}

          {/* Vector Chart */}
          <div style={{ width: '100%', overflow: 'hidden', padding: '8px 0 4px' }}>
            <svg viewBox="0 0 680 280" style={{ width: '100%', height: 'auto', display: 'block' }} role="img" aria-label="SOL price chart and strike targets">
              {[0.2, 0.4, 0.6, 0.8].map((frac) => {
                const y = 18 + frac * (280 - 36);
                return <line key={frac} x1={12} y1={y} x2={540} y2={y} stroke="var(--border)" strokeWidth={1} />;
              })}

              {data.rungs.map((item, idx) => {
                const y = priceToY(item.rung.strikeUsd);
                const selected = idx === selectedIdx;
                const mult = item.rung.offsetPct >= 0 ? item.pool.impliedMultipleYes : item.pool.impliedMultipleNo;
                return (
                  <g key={item.rung.marketId} onClick={() => handleSelectRung(idx)} style={{ cursor: 'pointer' }}>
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

              {showPerpLine && (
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
                    y={Math.min(252, priceToY(data.perpOverlay.long20xLiqUsd) - 22)}
                    width={206}
                    height={20}
                    rx={4}
                    fill="var(--crimson-soft)"
                  />
                  <text
                    x={24}
                    y={Math.min(266, priceToY(data.perpOverlay.long20xLiqUsd) - 8)}
                    fontSize={12}
                    fontWeight={600}
                    fill="var(--crimson)"
                  >
                    20x Perp liquidated @ ${data.perpOverlay.long20xLiqUsd.toFixed(2)}
                  </text>
                </g>
              )}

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

          {/* 4 Simple Target Cards */}
          <div className="rung-list">
            {data.rungs.map((item, idx) => {
              const isAbove = item.rung.offsetPct >= 0;
              const mult = isAbove ? item.pool.impliedMultipleYes : item.pool.impliedMultipleNo;
              const chancePct = Math.round((isAbove ? item.pool.priceYes : item.pool.priceNo) * 100);
              return (
                <button
                  key={item.rung.marketId}
                  type="button"
                  className="rung-btn"
                  data-selected={idx === selectedIdx}
                  onClick={() => handleSelectRung(idx)}
                >
                  <div style={{ display: 'flex', width: '100%', justifyContent: 'space-between', alignItems: 'baseline' }}>
                    <span style={{ fontWeight: 600 }}>
                      SOL {isAbove ? 'above' : 'below'} ${item.rung.strikeUsd.toFixed(2)}
                    </span>
                    <span style={{ fontWeight: 600, color: 'var(--accent)' }}>{mult}x</span>
                  </div>
                  <div style={{ display: 'flex', width: '100%', justifyContent: 'space-between', fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)' }}>
                    <span>
                      {item.rung.offsetPct >= 0 ? '+' : ''}
                      {item.rung.offsetPct.toFixed(1)}% from spot
                    </span>
                    <span>{chancePct}% implied chance</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* RIGHT: Calm Sticky Order Ticket */}
        <div className="trade-ticket-sticky" style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
            {activeRung ? (
              <>
                <div>
                  <h2 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 600, letterSpacing: '-0.02em' }}>
                    Place your trade
                  </h2>
                  <p style={{ margin: '4px 0 0', fontSize: 'var(--text-sm)', color: 'var(--ink-muted)' }}>
                    SOL {side === 'yes' ? 'above' : 'below'} ${activeRung.rung.strikeUsd.toFixed(2)} · Pool #{activeRung.rung.marketId}
                  </p>
                </div>

                {/* Direction */}
                <div className="segmented" style={{ width: '100%' }}>
                  <button
                    type="button"
                    className="seg-item"
                    style={{ flex: 1 }}
                    data-active={side === 'yes'}
                    onClick={() => setSide('yes')}
                  >
                    Above · {activeRung.pool.impliedMultipleYes}x
                  </button>
                  <button
                    type="button"
                    className="seg-item"
                    style={{ flex: 1 }}
                    data-active={side === 'no'}
                    onClick={() => setSide('no')}
                  >
                    Below · {activeRung.pool.impliedMultipleNo}x
                  </button>
                </div>

                {/* Amount */}
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)', marginBottom: 6 }}>
                    <label htmlFor="trade-amount">Trade amount (max loss)</label>
                    <span>Borrow fee: $0.00</span>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      id="trade-amount"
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
                      {[10, 25, 50].map((amt) => (
                        <button
                          key={amt}
                          type="button"
                          className="seg-item"
                          data-active={stakeUsd === amt}
                          onClick={() => setStakeUsd(amt)}
                        >
                          ${amt}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Clean Hairline Summary (No Box-in-Box) */}
                {entryQuote && (
                  <div
                    style={{
                      padding: '16px 0',
                      borderTop: '1px solid var(--border)',
                      borderBottom: '1px solid var(--border)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 12,
                      fontSize: 'var(--text-sm)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: 'var(--ink-secondary)' }}>Liquidation risk</span>
                      <span style={{ fontWeight: 600, color: 'var(--emerald)' }}>None</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: 'var(--ink-secondary)' }}>Payout if target hits</span>
                      <span style={{ fontWeight: 600 }}>
                        ${(entryQuote.totalSharesOutRaw / 1e6).toFixed(2)} ({entryQuote.impliedMultiple.toFixed(1)}x)
                      </span>
                    </div>
                    {earlyExitPreview && (
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: 'var(--ink-secondary)' }}>Early cash-out (+25% odds)</span>
                        <span style={{ fontWeight: 600, color: 'var(--accent)' }}>
                          ${(earlyExitPreview.payoutNetRaw / 1e6).toFixed(2)}
                        </span>
                      </div>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: 'var(--ink-secondary)' }}>Pool backing</span>
                      <span style={{ fontWeight: 600, color: solvencyPct >= 98 ? 'var(--emerald)' : 'var(--crimson)' }}>
                        {solvencyPct.toFixed(0)}% funded
                      </span>
                    </div>
                  </div>
                )}

                {/* Primary Trade Button */}
                <button
                  type="button"
                  className="btn-primary"
                  style={{ width: '100%', height: 44 }}
                  disabled={busy !== null}
                  onClick={() => void handlePlaceTrade(false)}
                >
                  {busy === 'buy' ? 'Confirming on Solana Devnet...' : `Place $${stakeUsd.toFixed(0)} Trade`}
                </button>

                {/* Cash Out & Share Opposite Side */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <button
                    type="button"
                    className="btn-ghost"
                    disabled={busy !== null}
                    onClick={() => void handleCashOut()}
                  >
                    {busy === 'cashout' ? 'Closing...' : 'Cash Out Early'}
                  </button>
                  <button type="button" className="btn-ghost" onClick={() => void handleShareOpposite()}>
                    {copiedShare ? 'Link copied' : 'Share Opposite Side'}
                  </button>
                </div>

                {/* Active Open Position Summary */}
                {openPosition && (
                  <div
                    style={{
                      padding: '12px 14px',
                      borderRadius: 10,
                      background: 'var(--accent-soft)',
                      border: '1px solid var(--accent)',
                      fontSize: 'var(--text-sm)',
                    }}
                  >
                    <div style={{ fontWeight: 600 }}>
                      Open position: {openPosition.shares} shares ({openPosition.side === 'yes' ? 'Above' : 'Below'} ${openPosition.strikeUsd.toFixed(2)})
                    </div>
                    <div style={{ color: 'var(--ink-secondary)', marginTop: 2 }}>
                      Click Cash Out Early anytime to exit before expiry and receive USD back immediately.
                    </div>
                  </div>
                )}

                {/* Progressive Disclosure: Pool Details & Safety Controls */}
                <div style={{ paddingTop: 10, borderTop: '1px solid var(--border)' }}>
                  <button
                    type="button"
                    onClick={() => setShowDetails((v) => !v)}
                    style={{
                      width: '100%',
                      background: 'none',
                      border: 'none',
                      padding: '4px 0',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      fontSize: 'var(--text-sm)',
                      color: 'var(--ink-secondary)',
                      cursor: 'pointer',
                    }}
                  >
                    <span>Pool math & safety controls</span>
                    <span>{showDetails ? 'Hide' : 'Show'}</span>
                  </button>

                  {showDetails && (
                    <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 10, fontSize: 'var(--text-sm)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--ink-secondary)' }}>
                        <span>Gaussian pm-AMM vs CPMM impact</span>
                        <span style={{ color: 'var(--ink)', fontWeight: 500 }}>
                          {activeRung.slippageCompare10Usd.pmAmmSlippagePct.toFixed(1)}% vs {activeRung.slippageCompare10Usd.cpmmSlippagePct.toFixed(1)}%
                        </span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--ink-secondary)' }}>
                        <span>Program ID</span>
                        <span style={{ color: 'var(--ink)', fontWeight: 500 }}>EvWE8LG...75yV</span>
                      </div>
                      {data.pythOracle && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--ink-secondary)' }}>
                          <span>On-chain Pyth SOL/USD</span>
                          <span style={{ color: 'var(--ink)', fontWeight: 500 }}>
                            ${data.pythOracle.priceUsd.toFixed(2)} ± ${data.pythOracle.confidenceUsd.toFixed(2)}
                          </span>
                        </div>
                      )}
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                        <button
                          type="button"
                          className="btn-crimson"
                          disabled={busy !== null}
                          onClick={() => void handlePlaceTrade(true)}
                        >
                          {busy === 'safety' ? 'Checking...' : 'Test Safety Block'}
                        </button>
                        <button
                          type="button"
                          className="btn-ghost"
                          disabled={busy !== null}
                          onClick={() => void handleRefreshStrikes()}
                        >
                          {busy === 'roll' ? 'Creating...' : 'Create Fresh Targets'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div style={{ padding: 20, textAlign: 'center', color: 'var(--ink-secondary)' }}>
                <p>No active SOL targets found.</p>
                <button type="button" className="btn-primary" onClick={() => void handleRefreshStrikes()}>
                  Create 4 Live SOL Targets
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Recent Trades & Confirmations */}
      {activity.length > 0 && (
        <div className="panel" style={{ marginTop: 32 }}>
          <h3 style={{ margin: '0 0 12px', fontSize: '1rem', fontWeight: 600 }}>Recent activity</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {activity.map((item) => (
              <div
                key={item.id}
                style={{
                  padding: '10px 14px',
                  borderRadius: 10,
                  background: item.kind === 'NOTICE' ? 'var(--crimson-soft)' : 'var(--surface)',
                  border: `1px solid ${item.kind === 'NOTICE' ? 'rgba(217,45,32,0.25)' : 'var(--border)'}`,
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  fontSize: 'var(--text-sm)',
                }}
              >
                <div>
                  <div style={{ fontWeight: 600, color: item.kind === 'NOTICE' ? 'var(--crimson)' : 'var(--ink)' }}>
                    {item.title}
                  </div>
                  <div style={{ color: 'var(--ink-secondary)' }}>
                    {item.subtitle} · {item.timestamp}
                  </div>
                </div>
                {item.explorerUrl && (
                  <a href={item.explorerUrl} target="_blank" rel="noreferrer" className="btn-ghost" style={{ height: 32, padding: '0 12px' }}>
                    View transaction
                  </a>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
