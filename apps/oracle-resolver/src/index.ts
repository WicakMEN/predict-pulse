import { maskRpcUrl } from "@predict-pulse/shared";
import { AuditStore } from "./audit-store";
import { loadResolverConfig } from "./env";
import { PulseKeeper } from "./keeper";
import { OracleAggregator } from "./oracle-aggregator";
import { createResolverApp } from "./server";
import {
  createResolverClient,
  ensureDevnetResolverFunded,
  loadOrCreateResolverKeypair,
} from "./wallet";

async function main(): Promise<void> {
  const config = loadResolverConfig();
  const { keypair, source } = loadOrCreateResolverKeypair(
    config.resolverWalletPath,
    config.resolverPrivateKey,
  );
  const { connection, client } = createResolverClient(config.clusterConfig, keypair);

  console.log(
    `[predict-pulse] Cluster=${config.clusterConfig.cluster} RPC=${maskRpcUrl(config.clusterConfig.rpcUrl)} Program=${config.clusterConfig.programId.toBase58()}`,
  );
  const sourceLabel =
    source === "env" ? "from RESOLVER_PRIVATE_KEY" : source === "generated" ? "newly generated" : "loaded";
  console.log(
    `[predict-pulse] Resolver wallet: ${keypair.publicKey.toBase58()} (${sourceLabel})`,
  );

  if (!config.clusterConfig.isMainnet) {
    const fundRes = await ensureDevnetResolverFunded(
      connection,
      keypair.publicKey,
      config.clusterConfig,
    );
    console.log(
      `[predict-pulse] Balances: ${fundRes.balances.sol.toFixed(4)} SOL | ${fundRes.balances.collateral.toFixed(2)} ${config.clusterConfig.collateralSymbol}${fundRes.faucetCalled ? ` (faucet ok=${fundRes.faucetOk} ${fundRes.message ?? ""})` : ""}`,
    );
  }

  const auditStore = new AuditStore(config.auditLogPath);
  const oracle = new OracleAggregator(config);
  const keeper = new PulseKeeper(config, client, oracle, auditStore);

  const app = createResolverApp({ config, keeper, oracle, auditStore });
  const server = app.listen(config.port, "0.0.0.0", () => {
    console.log(
      `[predict-pulse] Oracle Resolver API listening on http://0.0.0.0:${config.port}`,
    );
  });

  let timer: NodeJS.Timeout | null = null;
  if (config.keeperEnabled) {
    const runBootTick = async () => {
      try {
        const report = await keeper.runTick({ autoSeed: config.autoSeedOnBoot });
        console.log(
          `[keeper] boot tick: scanned=${report.scannedMarkets} markets, ${report.scannedVaults} vaults | resolved=${report.resolved.length} | launched=${report.launchedVaults.length} | seeded=${report.seededMarkets.length}${report.errors.length ? ` | errors=${report.errors.join("; ")}` : ""}`,
        );
      } catch (err) {
        console.error("[keeper] boot tick error:", err);
      }
    };
    void runBootTick();

    timer = setInterval(async () => {
      try {
        const report = await keeper.runTick({ autoSeed: config.autoSeedOnBoot });
        if (
          report.resolved.length > 0 ||
          report.launchedVaults.length > 0 ||
          report.seededMarkets.length > 0 ||
          report.errors.length > 0
        ) {
          console.log(
            `[keeper] tick: resolved=${report.resolved.length} launched=${report.launchedVaults.length} seeded=${report.seededMarkets.length} errors=${report.errors.length}`,
          );
          if (report.errors.length > 0) {
            console.warn("[keeper] errors:", report.errors);
          }
        }
      } catch (err) {
        console.error("[keeper] interval error:", err);
      }
    }, config.keeperPollIntervalMs);
  }

  const shutdown = () => {
    if (timer) clearInterval(timer);
    server.close(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("[predict-pulse] Fatal startup error:", err);
  process.exit(1);
});
