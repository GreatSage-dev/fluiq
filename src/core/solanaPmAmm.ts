import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  SYSVAR_RENT_PUBKEY,
  Transaction,
  TransactionInstruction,
} from '@solana/web3.js';
import {
  ACCOUNT_SIZE,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createInitializeAccountInstruction,
  getAssociatedTokenAddressSync,
  unpackAccount,
  unpackMint,
} from '@solana/spl-token';
import { AnchorProvider, Program, Idl } from '@coral-xyz/anchor';
import BN from 'bn.js';
import pmAmmIdl from '../idl/pm_amm.json';
import {
  evaluateSolvency,
  pmAmmPriceYes,
  quoteEntry,
  solveCashOutSplit,
  SolvencyVerdict,
  CashOutQuote,
  EntryQuote,
} from './pmAmmMath';

export const PM_AMM_PROGRAM_ID = new PublicKey('EvWE8LGzzyZRDASKLnLBy9qZRuL8iaJYiPf2mRZh75yV');
export const PAXOS_USDG_MINT = new PublicKey('4F6PM96JJxngmHnZLBh9n58RH4aTVNWvDs2nuwrT5BP7');
export const TOKEN_2022_PROGRAM_ID = new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb');
export const DEFAULT_DEVNET_RPC = process.env.NEXT_PUBLIC_SOLANA_RPC_URL || 'https://api.devnet.solana.com';

export function deriveRegistryPda(): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([Buffer.from('registry')], PM_AMM_PROGRAM_ID);
}

export function deriveMarketPda(marketId: number | BN): [PublicKey, number] {
  const bn = BN.isBN(marketId) ? marketId : new BN(marketId);
  return PublicKey.findProgramAddressSync([Buffer.from('market'), bn.toArrayLike(Buffer, 'le', 8)], PM_AMM_PROGRAM_ID);
}

export function deriveYesMintPda(marketPda: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([Buffer.from('yes_mint'), marketPda.toBuffer()], PM_AMM_PROGRAM_ID);
}

export function deriveNoMintPda(marketPda: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([Buffer.from('no_mint'), marketPda.toBuffer()], PM_AMM_PROGRAM_ID);
}

export function derivePoolPda(marketPda: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([Buffer.from('pool'), marketPda.toBuffer()], PM_AMM_PROGRAM_ID);
}

export function deriveLpMintPda(poolPda: PublicKey): [PublicKey, number] {
  return PublicKey.findProgramAddressSync([Buffer.from('lp_mint'), poolPda.toBuffer()], PM_AMM_PROGRAM_ID);
}

export function getPmAmmProgram(provider: AnchorProvider): Program {
  return new Program(pmAmmIdl as Idl, provider);
}

export function makeKeypairProvider(connection: Connection, signer: Keypair): AnchorProvider {
  const wallet = {
    publicKey: signer.publicKey,
    signTransaction: async <T extends Transaction>(tx: T): Promise<T> => {
      tx.partialSign(signer);
      return tx;
    },
    signAllTransactions: async <T extends Transaction>(txs: T[]): Promise<T[]> => {
      txs.forEach((t) => t.partialSign(signer));
      return txs;
    },
  };
  return new AnchorProvider(connection, wallet as never, { commitment: 'confirmed' });
}

export async function detectTokenProgram(connection: Connection, mint: PublicKey): Promise<PublicKey> {
  if (mint.equals(PAXOS_USDG_MINT)) return TOKEN_2022_PROGRAM_ID;
  const info = await connection.getAccountInfo(mint);
  if (info && info.owner.equals(TOKEN_2022_PROGRAM_ID)) return TOKEN_2022_PROGRAM_ID;
  return TOKEN_PROGRAM_ID;
}

export interface PoolSnapshot {
  marketId: number;
  marketPda: string;
  poolPda: string;
  title: string;
  authority: string;
  collateralMint: string;
  collateralTokenProgram: string;
  yesMint: string;
  noMint: string;
  yesReserve: string;
  noReserve: string;
  collateralReserve: string;
  resolutionTime: number;
  resolved: boolean;
  winningOutcome: boolean;
  feeBps: number;
  isDynamic: boolean;
  liquidityRaw: string;
  yesReserveRaw: number;
  noReserveRaw: number;
  collateralReserveRaw: number;
  yesSupplyRaw: number;
  noSupplyRaw: number;
  priceYes: number;
  priceNo: number;
  impliedMultipleYes: number;
  impliedMultipleNo: number;
  solvency: SolvencyVerdict;
}

export async function fetchPoolSnapshot(program: Program, marketId: number): Promise<PoolSnapshot> {
  const conn = program.provider.connection;
  const [marketPda] = deriveMarketPda(marketId);
  const [poolPda] = derivePoolPda(marketPda);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const acct = program.account as any;
  const market = await acct.market.fetch(marketPda);
  const pool = await acct.pool.fetch(poolPda);

  const [yesResInfo, noResInfo, colResInfo, yesMintInfo, noMintInfo, colMintInfo] =
    await conn.getMultipleAccountsInfo([
      pool.yesReserve,
      pool.noReserve,
      pool.collateralReserve,
      market.yesMint,
      market.noMint,
      market.collateralMint,
    ]);

  if (!yesResInfo || !noResInfo || !colResInfo || !yesMintInfo || !noMintInfo || !colMintInfo) {
    throw new Error(`Missing token accounts for market ${marketId}`);
  }

  const colProg = colMintInfo.owner.equals(TOKEN_2022_PROGRAM_ID) ? TOKEN_2022_PROGRAM_ID : TOKEN_PROGRAM_ID;
  const yesReserveRaw = Number(unpackAccount(pool.yesReserve, yesResInfo, TOKEN_PROGRAM_ID).amount);
  const noReserveRaw = Number(unpackAccount(pool.noReserve, noResInfo, TOKEN_PROGRAM_ID).amount);
  const collateralReserveRaw = Number(unpackAccount(pool.collateralReserve, colResInfo, colProg).amount);
  const yesSupplyRaw = Number(unpackMint(market.yesMint, yesMintInfo, TOKEN_PROGRAM_ID).supply);
  const noSupplyRaw = Number(unpackMint(market.noMint, noMintInfo, TOKEN_PROGRAM_ID).supply);

  const liquidityRaw = BigInt(pool.liquidityParam.toString());
  const priceYes = pmAmmPriceYes(yesReserveRaw, noReserveRaw, liquidityRaw);
  const priceNo = Math.max(1e-6, 1 - priceYes);
  const feeFactor = 1 - (pool.feeBps || 0) / 10_000;
  const impliedMultipleYes = Number(((1 / Math.max(0.01, priceYes)) * feeFactor).toFixed(2));
  const impliedMultipleNo = Number(((1 / Math.max(0.01, priceNo)) * feeFactor).toFixed(2));
  const solvency = evaluateSolvency(collateralReserveRaw, yesSupplyRaw, yesReserveRaw, noSupplyRaw, noReserveRaw);

  return {
    marketId,
    marketPda: marketPda.toBase58(),
    poolPda: poolPda.toBase58(),
    title: market.title,
    authority: market.authority.toBase58(),
    collateralMint: market.collateralMint.toBase58(),
    collateralTokenProgram: colProg.toBase58(),
    yesMint: market.yesMint.toBase58(),
    noMint: market.noMint.toBase58(),
    yesReserve: pool.yesReserve.toBase58(),
    noReserve: pool.noReserve.toBase58(),
    collateralReserve: pool.collateralReserve.toBase58(),
    resolutionTime: Number(market.resolutionTime.toString()),
    resolved: Boolean(market.resolved),
    winningOutcome: Boolean(market.winningOutcome),
    feeBps: Number(pool.feeBps),
    isDynamic: Boolean(pool.isDynamic),
    liquidityRaw: liquidityRaw.toString(),
    yesReserveRaw,
    noReserveRaw,
    collateralReserveRaw,
    yesSupplyRaw,
    noSupplyRaw,
    priceYes,
    priceNo,
    impliedMultipleYes,
    impliedMultipleNo,
    solvency,
  };
}

// Builds 1-click atomic entry tx: buy_outcome_tokens(collateralInRaw) + swap(unwanted -> side).
export async function buildAtomicEntryTx(
  program: Program,
  user: PublicKey,
  snap: PoolSnapshot,
  collateralInRaw: number,
  side: 'yes' | 'no',
  slippageBps: number = 150,
): Promise<{ tx: Transaction; quote: EntryQuote }> {
  const quote = quoteEntry(
    snap.yesReserveRaw,
    snap.noReserveRaw,
    BigInt(snap.liquidityRaw),
    collateralInRaw,
    snap.feeBps,
    side,
  );
  const minSwapOut = Math.floor((quote.swappedOutRaw * (10_000 - slippageBps)) / 10_000);

  const marketPda = new PublicKey(snap.marketPda);
  const poolPda = new PublicKey(snap.poolPda);
  const collateralMint = new PublicKey(snap.collateralMint);
  const colProg = new PublicKey(snap.collateralTokenProgram);
  const yesMint = new PublicKey(snap.yesMint);
  const noMint = new PublicKey(snap.noMint);

  const userCollateral = getAssociatedTokenAddressSync(collateralMint, user, false, colProg);
  const userYes = getAssociatedTokenAddressSync(yesMint, user, false, TOKEN_PROGRAM_ID);
  const userNo = getAssociatedTokenAddressSync(noMint, user, false, TOKEN_PROGRAM_ID);

  const tx = new Transaction();
  tx.add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: 450_000 }),
    createAssociatedTokenAccountIdempotentInstruction(user, userCollateral, user, collateralMint, colProg),
    createAssociatedTokenAccountIdempotentInstruction(user, userYes, user, yesMint, TOKEN_PROGRAM_ID),
    createAssociatedTokenAccountIdempotentInstruction(user, userNo, user, noMint, TOKEN_PROGRAM_ID),
  );

  const buyIx = await program.methods
    .buyOutcomeTokens(new BN(collateralInRaw))
    .accounts({
      user,
      market: marketPda,
      pool: poolPda,
      collateralReserve: new PublicKey(snap.collateralReserve),
      yesMint,
      noMint,
      userCollateral,
      userYes,
      userNo,
      collateralMint,
      tokenProgram: TOKEN_PROGRAM_ID,
      collateralTokenProgram: colProg,
    })
    .instruction();

  const swapIx = await program.methods
    .swap(new BN(quote.mintedPairsRaw), new BN(minSwapOut), side === 'no')
    .accounts({
      user,
      market: marketPda,
      pool: poolPda,
      yesReserve: new PublicKey(snap.yesReserve),
      noReserve: new PublicKey(snap.noReserve),
      userYes,
      userNo,
      yesMint,
      noMint,
      collateralReserve: new PublicKey(snap.collateralReserve),
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .instruction();

  tx.add(buyIx, swapIx);
  return { tx, quote };
}

// Builds 1-click atomic mid-round cash-out tx: swap(k) + sell_outcome_tokens(matchedPairs).
export async function buildAtomicCashOutTx(
  program: Program,
  user: PublicKey,
  snap: PoolSnapshot,
  sharesToExitRaw: number,
  side: 'yes' | 'no',
): Promise<{ tx: Transaction; quote: CashOutQuote }> {
  const quote = solveCashOutSplit(
    snap.yesReserveRaw,
    snap.noReserveRaw,
    BigInt(snap.liquidityRaw),
    sharesToExitRaw,
    snap.feeBps,
    side === 'yes',
  );
  if (quote.swapInRaw <= 0 || quote.mergePairsRaw <= 0) {
    throw new Error('Position too small for atomic mid-round cash-out');
  }
  const safeMergePairs = Math.max(1, Math.floor(quote.mergePairsRaw * 0.992));

  const marketPda = new PublicKey(snap.marketPda);
  const poolPda = new PublicKey(snap.poolPda);
  const collateralMint = new PublicKey(snap.collateralMint);
  const colProg = new PublicKey(snap.collateralTokenProgram);
  const yesMint = new PublicKey(snap.yesMint);
  const noMint = new PublicKey(snap.noMint);

  const userCollateral = getAssociatedTokenAddressSync(collateralMint, user, false, colProg);
  const userYes = getAssociatedTokenAddressSync(yesMint, user, false, TOKEN_PROGRAM_ID);
  const userNo = getAssociatedTokenAddressSync(noMint, user, false, TOKEN_PROGRAM_ID);

  const tx = new Transaction();
  tx.add(
    ComputeBudgetProgram.setComputeUnitLimit({ units: 450_000 }),
    createAssociatedTokenAccountIdempotentInstruction(user, userCollateral, user, collateralMint, colProg),
    createAssociatedTokenAccountIdempotentInstruction(user, userYes, user, yesMint, TOKEN_PROGRAM_ID),
    createAssociatedTokenAccountIdempotentInstruction(user, userNo, user, noMint, TOKEN_PROGRAM_ID),
  );

  const swapIx = await program.methods
    .swap(new BN(quote.swapInRaw), new BN(0), side === 'yes')
    .accounts({
      user,
      market: marketPda,
      pool: poolPda,
      yesReserve: new PublicKey(snap.yesReserve),
      noReserve: new PublicKey(snap.noReserve),
      userYes,
      userNo,
      yesMint,
      noMint,
      collateralReserve: new PublicKey(snap.collateralReserve),
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .instruction();

  const sellIx = await program.methods
    .sellOutcomeTokens(new BN(safeMergePairs))
    .accounts({
      user,
      market: marketPda,
      pool: poolPda,
      collateralReserve: new PublicKey(snap.collateralReserve),
      yesMint,
      noMint,
      userCollateral,
      userYes,
      userNo,
      collateralMint,
      tokenProgram: TOKEN_PROGRAM_ID,
      collateralTokenProgram: colProg,
    })
    .instruction();

  tx.add(swapIx, sellIx);
  return { tx, quote };
}

export async function createAndSeedStrikePool(
  program: Program,
  authority: Keypair,
  collateralMint: PublicKey,
  title: string,
  resolutionTimeSec: number,
  collateralRaw: number,
  initialPriceBps: number,
  feeBps: number = 100,
): Promise<{ marketId: number; createTx: string; initPoolTx: string }> {
  const conn = program.provider.connection;
  const colProg = await detectTokenProgram(conn, collateralMint);
  const [registryPda] = deriveRegistryPda();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const reg = await (program.account as any).registry.fetch(registryPda);
  const marketId = Number(reg.marketCount.toString()) + 1;

  const [marketPda] = deriveMarketPda(marketId);
  const [yesMintPda] = deriveYesMintPda(marketPda);
  const [noMintPda] = deriveNoMintPda(marketPda);

  const createTx = await program.methods
    .createMarket(new BN(resolutionTimeSec), title.slice(0, 128))
    .accounts({
      authority: authority.publicKey,
      registry: registryPda,
      market: marketPda,
      collateralMint,
      yesMint: yesMintPda,
      noMint: noMintPda,
      systemProgram: SystemProgram.programId,
      tokenProgram: TOKEN_PROGRAM_ID,
      rent: SYSVAR_RENT_PUBKEY,
    })
    .signers([authority])
    .rpc();

  const [poolPda] = derivePoolPda(marketPda);
  const [lpMintPda] = deriveLpMintPda(poolPda);
  const yesReserveKp = Keypair.generate();
  const noReserveKp = Keypair.generate();
  const collateralReserveKp = Keypair.generate();

  // Exact 187 bytes required for Paxos Devnet USDG Token-2022 extensions; 165 bytes for standard SPL mints.
  const reserveSpace = collateralMint.equals(PAXOS_USDG_MINT) ? 187 : ACCOUNT_SIZE;
  const reserveRent = await conn.getMinimumBalanceForRentExemption(reserveSpace);
  const payerCollateral = getAssociatedTokenAddressSync(collateralMint, authority.publicKey, false, colProg);
  const payerLp = getAssociatedTokenAddressSync(lpMintPda, authority.publicKey, false, TOKEN_PROGRAM_ID);

  const initPoolTx = await program.methods
    .initializePool(new BN(collateralRaw), false, feeBps, initialPriceBps)
    .accounts({
      payer: authority.publicKey,
      market: marketPda,
      pool: poolPda,
      lpMint: lpMintPda,
      yesReserve: yesReserveKp.publicKey,
      noReserve: noReserveKp.publicKey,
      collateralReserve: collateralReserveKp.publicKey,
      yesMint: yesMintPda,
      noMint: noMintPda,
      collateralMint,
      payerCollateral,
      payerLp,
      systemProgram: SystemProgram.programId,
      tokenProgram: TOKEN_PROGRAM_ID,
      collateralTokenProgram: colProg,
      associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
      rent: SYSVAR_RENT_PUBKEY,
    })
    .preInstructions([
      ComputeBudgetProgram.setComputeUnitLimit({ units: 600_000 }),
      SystemProgram.createAccount({
        fromPubkey: authority.publicKey,
        newAccountPubkey: collateralReserveKp.publicKey,
        space: reserveSpace,
        lamports: reserveRent,
        programId: colProg,
      }),
      createInitializeAccountInstruction(collateralReserveKp.publicKey, collateralMint, poolPda, colProg),
    ])
    .signers([authority, yesReserveKp, noReserveKp, collateralReserveKp])
    .rpc();

  return { marketId, createTx, initPoolTx };
}

export async function resolveAndRecyclePool(
  program: Program,
  authority: Keypair,
  snap: PoolSnapshot,
  winningOutcome: boolean,
  memoIx?: TransactionInstruction,
): Promise<{ resolveTx: string; recycleTx?: string }> {
  const conn = program.provider.connection;
  const marketPda = new PublicKey(snap.marketPda);
  const poolPda = new PublicKey(snap.poolPda);
  const resolveBuilder = program.methods
    .resolveMarket(winningOutcome)
    .accounts({
      authority: authority.publicKey,
      market: marketPda,
    });
  if (memoIx) resolveBuilder.postInstructions([memoIx]);
  const resolveTx = await resolveBuilder.signers([authority]).rpc();

  try {
    const [lpMintPda] = deriveLpMintPda(poolPda);
    const authorityLp = getAssociatedTokenAddressSync(lpMintPda, authority.publicKey, false, TOKEN_PROGRAM_ID);
    const lpInfo = await conn.getAccountInfo(authorityLp);
    if (!lpInfo) return { resolveTx };
    const lpBal = unpackAccount(authorityLp, lpInfo, TOKEN_PROGRAM_ID).amount;
    if (lpBal <= 0n) return { resolveTx };

    const collateralMint = new PublicKey(snap.collateralMint);
    const colProg = new PublicKey(snap.collateralTokenProgram);
    const providerCollateral = getAssociatedTokenAddressSync(collateralMint, authority.publicKey, false, colProg);
    const providerYes = getAssociatedTokenAddressSync(new PublicKey(snap.yesMint), authority.publicKey, false, TOKEN_PROGRAM_ID);
    const providerNo = getAssociatedTokenAddressSync(new PublicKey(snap.noMint), authority.publicKey, false, TOKEN_PROGRAM_ID);

    const recycleTx = await program.methods
      .removeLiquidity(new BN(lpBal.toString()))
      .accounts({
        provider: authority.publicKey,
        market: marketPda,
        pool: poolPda,
        lpMint: lpMintPda,
        yesReserve: new PublicKey(snap.yesReserve),
        noReserve: new PublicKey(snap.noReserve),
        collateralReserve: new PublicKey(snap.collateralReserve),
        collateralMint,
        providerLp: authorityLp,
        providerCollateral,
        providerYes,
        providerNo,
        tokenProgram: TOKEN_PROGRAM_ID,
        collateralTokenProgram: colProg,
      })
      .preInstructions([
        createAssociatedTokenAccountIdempotentInstruction(authority.publicKey, providerYes, authority.publicKey, new PublicKey(snap.yesMint)),
        createAssociatedTokenAccountIdempotentInstruction(authority.publicKey, providerNo, authority.publicKey, new PublicKey(snap.noMint)),
      ])
      .signers([authority])
      .rpc();

    return { resolveTx, recycleTx };
  } catch {
    return { resolveTx };
  }
}

export async function buildRedeemWinningTx(
  program: Program,
  user: PublicKey,
  snap: PoolSnapshot,
): Promise<Transaction> {
  const marketPda = new PublicKey(snap.marketPda);
  const poolPda = new PublicKey(snap.poolPda);
  const collateralMint = new PublicKey(snap.collateralMint);
  const colProg = new PublicKey(snap.collateralTokenProgram);
  const yesMint = new PublicKey(snap.yesMint);
  const noMint = new PublicKey(snap.noMint);

  const userCollateral = getAssociatedTokenAddressSync(collateralMint, user, false, colProg);
  const userYes = getAssociatedTokenAddressSync(yesMint, user, false, TOKEN_PROGRAM_ID);
  const userNo = getAssociatedTokenAddressSync(noMint, user, false, TOKEN_PROGRAM_ID);

  const tx = new Transaction();
  tx.add(
    createAssociatedTokenAccountIdempotentInstruction(user, userCollateral, user, collateralMint, colProg),
    createAssociatedTokenAccountIdempotentInstruction(user, userYes, user, yesMint, TOKEN_PROGRAM_ID),
    createAssociatedTokenAccountIdempotentInstruction(user, userNo, user, noMint, TOKEN_PROGRAM_ID),
  );

  const redeemIx = await program.methods
    .redeem()
    .accounts({
      user,
      market: marketPda,
      pool: poolPda,
      collateralReserve: new PublicKey(snap.collateralReserve),
      yesReserve: new PublicKey(snap.yesReserve),
      noReserve: new PublicKey(snap.noReserve),
      yesMint,
      noMint,
      userYes,
      userNo,
      userCollateral,
      collateralMint,
      tokenProgram: TOKEN_PROGRAM_ID,
      collateralTokenProgram: colProg,
    })
    .instruction();

  tx.add(redeemIx);
  return tx;
}
