import {
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  SystemProgram,
  type TransactionInstruction,
} from "@solana/web3.js";
import {
  NATIVE_MINT,
  createAssociatedTokenAccountIdempotentInstruction,
  createCloseAccountInstruction,
  createSyncNativeInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  CU,
  PROTOCOL_DAO,
  randomU48,
  toRaw,
  type PmAmmClient,
  type SwapDirection,
} from "@pm-amm/sdk";
import { WSOL_MINT_STR } from "@predict-pulse/shared";

/** Native SOL reserved for tx fees + temporary ATA rent when clicking MAX in SOL mode. */
export const SOL_GAS_RESERVE_SOL = 0.015;

export function isWsolMint(mintStr: string): boolean {
  return mintStr.trim() === WSOL_MINT_STR;
}

/**
 * Returns the maximum amount the user can safely stake/deposit.
 * In native SOL mode, combines spendable native SOL (minus gas reserve) + any pre-existing wSOL.
 */
export function computeSpendableCollateralBalance(params: {
  solBalance: number | null;
  splCollateralBalance: number | null;
  isNativeSol: boolean;
}): number | null {
  const { solBalance, splCollateralBalance, isNativeSol } = params;
  if (!isNativeSol) return splCollateralBalance;
  if (solBalance === null && splCollateralBalance === null) return null;
  const nativeSpendable = Math.max(0, (solBalance ?? 0) - SOL_GAS_RESERVE_SOL);
  const existingWsol = Math.max(0, splCollateralBalance ?? 0);
  return nativeSpendable + existingWsol;
}

/**
 * Builds idempotent wSOL wrap instructions transferring only the lamport deficit
 * not already present in the user's wSOL Associated Token Account.
 */
export function buildWsolWrapIxs(
  owner: PublicKey,
  neededLamports: number,
  existingWsolLamports: number,
): TransactionInstruction[] {
  const wsolAta = getAssociatedTokenAddressSync(NATIVE_MINT, owner);
  const ixs: TransactionInstruction[] = [
    createAssociatedTokenAccountIdempotentInstruction(
      owner,
      wsolAta,
      owner,
      NATIVE_MINT,
    ),
  ];
  const deficit = Math.max(0, Math.floor(neededLamports) - Math.floor(Math.max(0, existingWsolLamports)));
  if (deficit > 0) {
    ixs.push(
      SystemProgram.transfer({
        fromPubkey: owner,
        toPubkey: wsolAta,
        lamports: deficit,
      }),
      createSyncNativeInstruction(wsolAta),
    );
  }
  return ixs;
}

async function readExistingWsolLamports(
  connection: Connection,
  owner: PublicKey,
): Promise<number> {
  try {
    const ata = getAssociatedTokenAddressSync(NATIVE_MINT, owner);
    const bal = await connection.getTokenAccountBalance(ata, "confirmed");
    const raw = Number(bal.value.amount);
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
  } catch {
    return 0;
  }
}

function idempotentAtaIx(
  payer: PublicKey,
  owner: PublicKey,
  mint: PublicKey,
  allowOwnerOffCurve = false,
): TransactionInstruction {
  const ata = getAssociatedTokenAddressSync(mint, owner, allowOwnerOffCurve);
  return createAssociatedTokenAccountIdempotentInstruction(payer, ata, owner, mint);
}

/**
 * Executes a pm-AMM swap. For wSOL markets, transparently wraps native SOL on buy
 * and unwraps wSOL back to native SOL on sell in ONE atomic transaction.
 */
export async function sendSwapWithCollateral(
  client: PmAmmClient,
  marketPda: PublicKey,
  direction: SwapDirection,
  amountInRaw: number,
  minOutputRaw: number,
  collateralMintStr: string,
): Promise<string> {
  if (!isWsolMint(collateralMintStr)) {
    return client.send.swap(marketPda, direction, amountInRaw, minOutputRaw);
  }

  const signer = client.walletPubkey();
  const market = await client.fetchMarket(marketPda);
  if (!market) throw new Error("Swap failed: market not found on-chain.");
  const authority = market.authority;
  const userWsol = getAssociatedTokenAddressSync(NATIVE_MINT, signer);

  const ixs: TransactionInstruction[] = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY }),
    idempotentAtaIx(signer, signer, client.yesMint(marketPda)),
    idempotentAtaIx(signer, signer, client.noMint(marketPda)),
    idempotentAtaIx(signer, PROTOCOL_DAO, NATIVE_MINT, true),
  ];

  if (!authority.equals(signer)) {
    ixs.push(idempotentAtaIx(signer, authority, NATIVE_MINT, true));
  }

  let shouldCloseWsol = false;
  if (direction === "usdcToYes" || direction === "usdcToNo") {
    const existingWsol = await readExistingWsolLamports(client.connection, signer);
    ixs.push(...buildWsolWrapIxs(signer, amountInRaw, existingWsol));
    // Reclaim temporary wSOL ATA rent when freshly created and fully consumed by exact input swap
    shouldCloseWsol = existingWsol === 0;
  } else if (direction === "yesToUsdc" || direction === "noToUsdc") {
    ixs.push(idempotentAtaIx(signer, signer, NATIVE_MINT));
    // Atomically unwrap received wSOL straight back to native SOL
    shouldCloseWsol = true;
  } else {
    ixs.push(idempotentAtaIx(signer, signer, NATIVE_MINT));
  }

  const swapIx = await client.ix.swap({
    signer,
    market: marketPda,
    direction,
    amountIn: amountInRaw,
    minOutput: minOutputRaw,
    creatorAuthority: authority,
    collateralMint: NATIVE_MINT,
  });
  ixs.push(swapIx);

  if (shouldCloseWsol) {
    ixs.push(createCloseAccountInstruction(userWsol, signer, signer));
  }

  return client.sendIxs(ixs);
}

/**
 * Creates a pm-AMM market with initial liquidity. For wSOL markets, auto-wraps
 * native SOL in the same atomic transaction.
 */
export async function sendCreateMarketWithCollateral(
  client: PmAmmClient,
  input: {
    name: string;
    durationSecs: number;
    initialPriceBps?: number;
    depositAmount: number;
    collateralMintStr: string;
  },
): Promise<{ marketId: number; marketPda: string; signature: string }> {
  if (!isWsolMint(input.collateralMintStr)) {
    return client.send.createMarket({
      name: input.name,
      durationSecs: input.durationSecs,
      initialPriceBps: input.initialPriceBps,
      depositUsdc: input.depositAmount,
      collateralMint: new PublicKey(input.collateralMintStr),
    });
  }

  const authority = client.walletPubkey();
  const marketId = randomU48();
  const market = client.marketPda(marketId);
  const endTs = Math.floor(Date.now() / 1000) + input.durationSecs;
  const userWsol = getAssociatedTokenAddressSync(NATIVE_MINT, authority);

  const ixs: TransactionInstruction[] = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY }),
  ];

  const depositLamports = input.depositAmount > 0 ? toRaw(input.depositAmount, 9) : 0;
  let shouldCloseWsol = false;

  if (depositLamports > 0) {
    const existingWsol = await readExistingWsolLamports(client.connection, authority);
    ixs.push(...buildWsolWrapIxs(authority, depositLamports, existingWsol));
    shouldCloseWsol = existingWsol === 0;
  }

  ixs.push(
    await client.ix.initializeMarket({
      authority,
      marketId,
      endTs,
      name: input.name,
      initialPriceBps: input.initialPriceBps ?? 0,
      collateralMint: NATIVE_MINT,
    }),
  );

  if (depositLamports > 0) {
    ixs.push(
      await client.ix.depositLiquidity({
        signer: authority,
        market,
        amount: depositLamports,
        collateralMint: NATIVE_MINT,
      }),
    );
  }

  if (shouldCloseWsol) {
    ixs.push(createCloseAccountInstruction(userWsol, authority, authority));
  }

  const signature = await client.sendIxs(ixs);
  return { marketId, marketPda: market.toBase58(), signature };
}

/**
 * Deposits liquidity into a market, auto-wrapping native SOL for wSOL markets.
 */
export async function sendDepositLiquidityWithCollateral(
  client: PmAmmClient,
  marketPda: PublicKey,
  amountHuman: number,
  collateralMintStr: string,
): Promise<string> {
  if (!isWsolMint(collateralMintStr)) {
    return client.send.depositLiquidity(marketPda, amountHuman);
  }

  const signer = client.walletPubkey();
  const lamports = toRaw(amountHuman, 9);
  const existingWsol = await readExistingWsolLamports(client.connection, signer);
  const userWsol = getAssociatedTokenAddressSync(NATIVE_MINT, signer);

  const ixs: TransactionInstruction[] = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY }),
    ...buildWsolWrapIxs(signer, lamports, existingWsol),
    await client.ix.depositLiquidity({
      signer,
      market: marketPda,
      amount: lamports,
      collateralMint: NATIVE_MINT,
    }),
  ];
  if (existingWsol === 0) {
    ixs.push(createCloseAccountInstruction(userWsol, signer, signer));
  }
  return client.sendIxs(ixs);
}

/**
 * Burns winning YES/NO shares to claim collateral. For wSOL markets, atomically
 * unwraps wSOL back into native SOL in the user's wallet.
 */
export async function sendClaimWinningsWithCollateral(
  client: PmAmmClient,
  marketPda: PublicKey,
  collateralMintStr: string,
): Promise<string> {
  if (!isWsolMint(collateralMintStr)) {
    return client.send.claimWinnings(marketPda);
  }

  const signer = client.walletPubkey();
  const userWsol = getAssociatedTokenAddressSync(NATIVE_MINT, signer);
  const ixs: TransactionInstruction[] = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY }),
    idempotentAtaIx(signer, signer, client.yesMint(marketPda)),
    idempotentAtaIx(signer, signer, client.noMint(marketPda)),
    idempotentAtaIx(signer, signer, NATIVE_MINT),
    await client.ix.claimWinnings({
      signer,
      market: marketPda,
      collateralMint: NATIVE_MINT,
    }),
    createCloseAccountInstruction(userWsol, signer, signer),
  ];
  return client.sendIxs(ixs);
}

/**
 * Redeems 1 YES + 1 NO complete-set pair for 1 collateral unit (0% fee).
 * For wSOL markets, atomically unwraps wSOL back into native SOL.
 */
export async function sendRedeemPairWithCollateral(
  client: PmAmmClient,
  marketPda: PublicKey,
  amountRaw: number,
  collateralMintStr: string,
): Promise<string> {
  if (!isWsolMint(collateralMintStr)) {
    return client.send.redeemPair(marketPda, amountRaw);
  }

  const signer = client.walletPubkey();
  const userWsol = getAssociatedTokenAddressSync(NATIVE_MINT, signer);
  const ixs: TransactionInstruction[] = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: CU.DEFAULT }),
    idempotentAtaIx(signer, signer, client.yesMint(marketPda)),
    idempotentAtaIx(signer, signer, client.noMint(marketPda)),
    idempotentAtaIx(signer, signer, NATIVE_MINT),
    await client.ix.redeemPair({
      signer,
      market: marketPda,
      amount: amountRaw,
      collateralMint: NATIVE_MINT,
    }),
    createCloseAccountInstruction(userWsol, signer, signer),
  ];
  return client.sendIxs(ixs);
}

/**
 * Creates a Commitment Vault with decimal-aware minTotal (6dp USDC or 9dp wSOL).
 */
export async function sendCreateVaultWithCollateral(
  client: PmAmmClient,
  input: {
    name: string;
    commitDurationSecs: number;
    marketDurationSecs: number;
    minTotal: number;
    collateralMintStr: string;
  },
): Promise<{ vaultId: number; vaultPda: string; signature: string }> {
  if (!isWsolMint(input.collateralMintStr)) {
    return client.send.createVault({
      name: input.name,
      commitDurationSecs: input.commitDurationSecs,
      marketDurationSecs: input.marketDurationSecs,
      minTotalUsdc: input.minTotal,
    });
  }

  const authority = client.walletPubkey();
  const vaultId = randomU48();
  const ix = await client.ix.initializeVault({
    authority,
    vaultId,
    name: input.name,
    commitDurationSecs: input.commitDurationSecs,
    marketDurationSecs: input.marketDurationSecs,
    minTotal: toRaw(input.minTotal, 9),
  });
  const signature = await client.sendIxs([
    ComputeBudgetProgram.setComputeUnitLimit({ units: CU.DEFAULT }),
    ix,
  ]);
  return { vaultId, vaultPda: client.vaultPda(vaultId).toBase58(), signature };
}

/**
 * Commits collateral to a Commitment Vault, auto-wrapping native SOL for wSOL vaults.
 */
export async function sendVaultCommitWithCollateral(
  client: PmAmmClient,
  vaultPda: PublicKey,
  side: "yes" | "no",
  amountHuman: number,
  collateralMintStr: string,
): Promise<string> {
  if (!isWsolMint(collateralMintStr)) {
    return client.send.vaultCommit(vaultPda, side, amountHuman);
  }

  const signer = client.walletPubkey();
  const lamports = toRaw(amountHuman, 9);
  const existingWsol = await readExistingWsolLamports(client.connection, signer);
  const userWsol = getAssociatedTokenAddressSync(NATIVE_MINT, signer);

  const ixs: TransactionInstruction[] = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: CU.DEFAULT }),
    ...buildWsolWrapIxs(signer, lamports, existingWsol),
    await client.ix.vaultCommit({
      signer,
      vault: vaultPda,
      side,
      amount: lamports,
    }),
  ];
  if (existingWsol === 0) {
    ixs.push(createCloseAccountInstruction(userWsol, signer, signer));
  }
  return client.sendIxs(ixs);
}

/**
 * Refunds an unlaunched Commitment Vault position, atomically unwrapping wSOL -> SOL.
 */
export async function sendRefundCommitWithCollateral(
  client: PmAmmClient,
  vaultPda: PublicKey,
  collateralMintStr: string,
): Promise<string> {
  if (!isWsolMint(collateralMintStr)) {
    return client.send.refundCommit(vaultPda);
  }

  const signer = client.walletPubkey();
  const userWsol = getAssociatedTokenAddressSync(NATIVE_MINT, signer);
  const ixs: TransactionInstruction[] = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: CU.DEFAULT }),
    idempotentAtaIx(signer, signer, NATIVE_MINT),
    await client.ix.refundCommit({ signer, vault: vaultPda }),
    createCloseAccountInstruction(userWsol, signer, signer),
  ];
  return client.sendIxs(ixs);
}
