import { maskRpcUrl, roundStrikeForAsset } from "@predict-pulse/shared";
import { AuditStore } from "./audit-store";
import { loadResolverConfig } from "./env";
import { PulseKeeper } from "./keeper";
import { OracleAggregator } from "./oracle-aggregator";
import {
  createResolverClient,
  ensureDevnetResolverFunded,
  loadOrCreateResolverKeypair,
} from "./wallet";

async function main(): Promise<void> {
  const cmd = (process.argv[2] ?? "status").toLowerCase();
  const config = loadResolverConfig();
  const { keypair } = loadOrCreateResolverKeypair(
    config.resolverWalletPath,
    config.resolverPrivateKey,
  );
  const { connection, client } = createResolverClient(config.clusterConfig, keypair);
  const auditStore = new AuditStore(config.auditLogPath);
  const oracle = new OracleAggregator(config);
  const keeper = new PulseKeeper(config, client, oracle, auditStore);

  console.log(
    `[cli] Cluster=${config.clusterConfig.cluster} RPC=${maskRpcUrl(config.clusterConfig.rpcUrl)} Wallet=${keypair.publicKey.toBase58()}`,
  );

  let currentBalances = await keeper.getBalances();
  if (!config.clusterConfig.isMainnet) {
    const funded = await ensureDevnetResolverFunded(
      connection,
      keypair.publicKey,
      config.clusterConfig,
    );
    currentBalances = funded.balances;
    console.log(
      `[cli] Balances: ${currentBalances.sol.toFixed(4)} SOL, ${currentBalances.collateral.toFixed(2)} ${config.clusterConfig.collateralSymbol}`,
    );
  }

  if (cmd === "seed-markets") {
    const count = Number(process.argv[3] ?? config.minActivePulseMarkets) || 3;
    const liquidity = Number(process.argv[4] ?? config.defaultSeedLiquidityUsdc) || 50;
    if (currentBalances.sol < 0.05) {
      throw new Error(
        `Resolver wallet needs >= 0.05 SOL for market creation rent (has ${currentBalances.sol.toFixed(4)} SOL). Fund ${keypair.publicKey.toBase58()} via https://faucet.solana.com`,
      );
    }
    if (currentBalances.collateral < liquidity) {
      throw new Error(
        `Resolver wallet needs >= ${liquidity} ${config.clusterConfig.collateralSymbol} (has ${currentBalances.collateral.toFixed(2)}).`,
      );
    }
    const created = await keeper.seedBalancedPulseMarkets(count, liquidity);
    console.log(`[cli] Seeded ${created.length} pulse market(s):`);
    for (const m of created) {
      console.log(`  - ${m.name} -> ${m.marketPda} (tx: ${m.signature})`);
    }
    return;
  }

  if (cmd === "seed-vault") {
    if (currentBalances.sol < 0.02) {
      throw new Error(
        `Resolver wallet needs >= 0.02 SOL to initialize a Commitment Vault (has ${currentBalances.sol.toFixed(4)} SOL). Fund ${keypair.publicKey.toBase58()} via https://faucet.solana.com`,
      );
    }
    const snap = await oracle.getSnapshot(true);
    const spot = snap.SOL.consensusPrice;
    const strike = roundStrikeForAsset("SOL", spot);
    const created = await keeper.createPulseVault({
      asset: "SOL",
      operator: ">=",
      strike,
      commitDurationSecs: 120,
      marketDurationSecs: 900,
      minTotalUsdc: 10,
    });
    console.log(
      `[cli] Created Commitment Vault: ${created.name} -> ${created.vaultPda} (tx: ${created.signature})`,
    );
    return;
  }

  if (cmd === "resolve-once") {
    const report = await keeper.runTick({ autoSeed: false });
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  if (cmd === "status") {
    const [prices, markets, vaults] = await Promise.all([
      oracle.getSnapshot(true),
      keeper.listMarkets({ includeAll: false }),
      keeper.listVaults({ includeAll: false }),
    ]);
    console.log("=== Live Oracle Consensus ===");
    for (const sym of ["SOL", "BTC", "ETH", "JUP"] as const) {
      const p = prices[sym];
      console.log(
        `  ${sym}: $${p.consensusPrice.toFixed(4)} (${p.activeSources.length} fresh, ${p.staleSources.length} stale, spread=${p.spreadPct.toFixed(3)}%, quorum=${p.quorumMet})`,
      );
    }
    console.log(`=== Pulse Markets (${markets.length}) ===`);
    for (const m of markets.slice(0, 10)) {
      console.log(
        `  ${m.marketPda} | ${m.name} | price=${(m.state.price * 100).toFixed(1)}% | resolved=${m.state.resolved}`,
      );
    }
    console.log(`=== Commitment Vaults (${vaults.length}) ===`);
    for (const v of vaults.slice(0, 10)) {
      console.log(
        `  ${v.vaultPda} | ${v.name} | phase=${v.state.phase} | $${v.state.totalUsdc}/$${v.state.minTotalUsdc}`,
      );
    }
    return;
  }

  throw new Error(`Unknown command: ${cmd}. Use seed-markets | seed-vault | resolve-once | status`);
}

main().catch((err) => {
  console.error("[cli] Error:", err);
  process.exit(1);
});
