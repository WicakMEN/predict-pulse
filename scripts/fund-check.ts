/**
 * fund-check.ts – prints resolver wallet pubkey + SOL balance + mUSDC balance,
 * then prints faucet funding instructions if balance < 0.1 SOL.
 *
 * Usage: npm run fund-check
 */
import { Connection, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { loadResolverConfig } from "../apps/oracle-resolver/src/env";
import { loadOrCreateResolverKeypair } from "../apps/oracle-resolver/src/wallet";

async function main(): Promise<void> {
  const cfg = loadResolverConfig();
  const { keypair, created } = loadOrCreateResolverKeypair(
    cfg.resolverWalletPath,
    cfg.resolverPrivateKey,
  );
  const pubkey = keypair.publicKey;

  if (created) {
    console.log(`\n⚠️  Created NEW resolver wallet at: ${cfg.resolverWalletPath}`);
  }

  console.log(`\n=== PredictPulse Resolver Wallet ===`);
  console.log(`Pubkey  : ${pubkey.toBase58()}`);
  console.log(`Cluster : ${cfg.clusterConfig.cluster}`);
  console.log(`RPC     : ${cfg.clusterConfig.rpcUrl}`);

  const connection = new Connection(cfg.clusterConfig.rpcUrl, "confirmed");

  let solBalance = 0;
  let collateralBalance = 0;

  try {
    const lamports = await connection.getBalance(pubkey, "confirmed");
    solBalance = lamports / LAMPORTS_PER_SOL;
  } catch (err) {
    console.warn(`  ⚠️  Could not fetch SOL balance: ${err instanceof Error ? err.message : String(err)}`);
  }

  try {
    const ata = getAssociatedTokenAddressSync(
      new PublicKey(cfg.clusterConfig.collateralMint),
      pubkey,
    );
    const tokenBalance = await connection
      .getTokenAccountBalance(ata, "confirmed")
      .catch(() => null);
    collateralBalance = Number(tokenBalance?.value.uiAmount ?? 0);
  } catch {
    collateralBalance = 0;
  }

  console.log(`\n=== Balances ===`);
  console.log(`  SOL    : ${solBalance.toFixed(6)} SOL`);
  console.log(
    `  ${cfg.clusterConfig.collateralSymbol.padEnd(6)} : ${collateralBalance.toFixed(6)} ${cfg.clusterConfig.collateralSymbol}`,
  );

  const needsSol = solBalance < 0.1;
  const needsCollateral = !cfg.clusterConfig.isMainnet && collateralBalance < 20;

  if (needsSol) {
    console.log(`\n⚠️  SOL balance is below 0.1 SOL! Manual funding required.`);
    console.log(`\n=== Manual SOL Faucet Funding Instructions ===`);
    console.log(`1. Visit https://faucet.solana.com`);
    console.log(`2. Enter your wallet address: ${pubkey.toBase58()}`);
    console.log(`3. Select network: Devnet`);
    console.log(`4. Request 1-2 SOL (may require CAPTCHA)`);
    console.log(`\nOR use the Solana CLI:`);
    console.log(`   solana airdrop 2 ${pubkey.toBase58()} --url devnet`);
  }

  if (needsCollateral) {
    console.log(`\n⚠️  mUSDC balance is below 20 mUSDC! Request devnet mUSDC via:`);
    console.log(`   curl -X POST https://pm-amm-devnet.vercel.app/api/faucet \\`);
    console.log(`     -H "content-type: application/json" \\`);
    console.log(`     -d '{"wallet":"${pubkey.toBase58()}"}'`);
  }

  if (!needsSol && !needsCollateral) {
    console.log(`\n✅ Resolver wallet is sufficiently funded.`);
  }
}

main().catch((err) => {
  console.error("fund-check failed:", err);
  process.exit(1);
});
