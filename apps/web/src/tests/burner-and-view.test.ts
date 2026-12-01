import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import type { CommitmentVaultAccount, MarketAccount, PmAmmClient } from "@pm-amm/sdk";
import type * as BurnerMod from "../lib/burner";
import type * as CollateralTxMod from "../lib/collateral-tx";
import type * as EnvMod from "../lib/env";
import type * as MarketClientMod from "../lib/market-client";
import type * as SharedMod from "@predict-pulse/shared";

const req = createRequire(import.meta.url);
const { BN } = req("@anchor-lang/core") as { BN: new (val: string | number) => MarketAccount["marketId"] };
const { Connection, Keypair, PublicKey } = req("@solana/web3.js") as typeof import("@solana/web3.js");
const { DEVNET_USDC_MINT_STR, resolveClusterConfig } = req("@predict-pulse/shared") as typeof SharedMod;
const {
  exportBurner,
  importBurner,
  loadOrCreateBurner,
  resetBurner,
} = req("../lib/burner.ts") as typeof BurnerMod;
const { loadWebRuntimeConfig, isValidHttpUrl, setSavedRpcOverride, getSavedRpcOverride } = req("../lib/env.ts") as typeof EnvMod;
const {
  buildMarketViewFromAccount,
  clearDirectClientCaches,
  fetchDirectChainBundle,
  formatMicroFloor,
  formatOnChainError,
  shouldIncludeDirectMarket,
  shouldIncludeDirectVault,
} = req("../lib/market-client.ts") as typeof MarketClientMod;

class MemoryStorage implements BurnerMod.StorageLike {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

test("burner wallet storage helpers create, persist, export, import, and reset keys", () => {
  const store = new MemoryStorage();
  const key = "test-burner";

  const kp1 = loadOrCreateBurner(key, store);
  const kp2 = loadOrCreateBurner(key, store);
  assert.equal(kp1.publicKey.toBase58(), kp2.publicKey.toBase58());

  const exported = exportBurner(key, store);
  assert.ok(exported && exported.length > 30);

  const other = Keypair.generate();
  resetBurner(key, store);
  assert.equal(exportBurner(key, store), null);

  const store2 = new MemoryStorage();
  const created = loadOrCreateBurner(key, store);
  const secret = exportBurner(key, store)!;
  const imported = importBurner(secret, "imported-key", store2);
  assert.equal(imported.publicKey.toBase58(), created.publicKey.toBase58());
  assert.notEqual(other.publicKey.toBase58(), created.publicKey.toBase58());
});

test("loadWebRuntimeConfig provides safe devnet defaults when Vite env is absent", () => {
  const cfg = loadWebRuntimeConfig();
  assert.equal(cfg.clusterConfig.cluster, "devnet");
  assert.equal(cfg.clusterConfig.collateralSymbol, "mUSDC");
  assert.equal(cfg.resolverUrl, "http://localhost:8787");
});

test("buildMarketViewFromAccount parses oracle spec and computes fair BS price", () => {
  const now = Math.floor(Date.now() / 1000);
  const endTs = now + 900;
  const nameBytes = new Array<number>(64).fill(0);
  const encoded = new TextEncoder().encode(`PULSE SOL >= $70.00 @ 15m [${endTs}]`);
  encoded.forEach((b, i) => {
    nameBytes[i] = b;
  });

  const toQ64 = (val: number) =>
    new BN(((BigInt(Math.round(val * 1_000_000)) * (1n << 48n)) / 1_000_000n).toString());

  const lZero = 500_000;
  const lEff = lZero * Math.sqrt(900);
  const reserve = lEff * (1 / Math.sqrt(2 * Math.PI));

  const mockMarket: MarketAccount = {
    authority: PublicKey.default,
    marketId: new BN(12),
    collateralMint: PublicKey.default,
    yesMint: PublicKey.default,
    noMint: PublicKey.default,
    vault: PublicKey.default,
    startTs: new BN(now - 60),
    endTs: new BN(endTs),
    lZero: toQ64(lZero),
    reserveYes: toQ64(reserve),
    reserveNo: toQ64(reserve),
    lastAccrualTs: new BN(now),
    cumYesPerShare: new BN(0),
    cumNoPerShare: new BN(0),
    totalYesDistributed: new BN(0),
    totalNoDistributed: new BN(0),
    totalLpShares: toQ64(50_000_000),
    resolved: false,
    winningSide: 0,
    bump: 255,
    name: nameBytes,
    initialPriceBps: 5000,
    group: PublicKey.default,
    unclaimedExcessYes: new BN(0),
    unclaimedExcessNo: new BN(0),
  };

  const view = buildMarketViewFromAccount(
    Keypair.generate().publicKey,
    mockMarket,
    null,
    resolveClusterConfig(),
  );
  assert.ok(view.oracleSpec);
  assert.equal(view.oracleSpec.asset, "SOL");
  assert.equal(view.oracleSpec.strike, 70);
  assert.ok(Math.abs(view.state.price - 0.5) < 0.01);
});

test("formatOnChainError maps Anchor custom errors and common Solana runtime errors cleanly", () => {
  const msg = formatOnChainError(new Error("custom program error: 0x1777"));
  assert.match(msg, /SlippageExceeded/i);

  const noSol = formatOnChainError(
    new Error("Attempt to debit an account but found no record of a prior credit."),
  );
  assert.match(noSol, /faucet\.solana\.com/i);

  const rejected = formatOnChainError(new Error("User rejected the request."));
  assert.match(rejected, /cancelled/i);

  const rateLimited = formatOnChainError(new Error("429 Too Many Requests"));
  assert.match(rateLimited, /429/);

  assert.ok(Connection);
});

test("importBurner accepts JSON secret byte arrays and rejects empty inputs", () => {
  const store = new MemoryStorage();
  const kp = Keypair.generate();
  const jsonBytes = JSON.stringify(Array.from(kp.secretKey));
  const imported = importBurner(jsonBytes, "json-burner", store);
  assert.equal(imported.publicKey.toBase58(), kp.publicKey.toBase58());
  assert.throws(() => importBurner("   ", "json-burner", store));
  assert.throws(() => importBurner("[1,2,3]", "json-burner", store));
});

test("formatMicroFloor preserves exact 6dp balances without rounding up", () => {
  assert.equal(formatMicroFloor(9_130_381), "9.130381");
  assert.equal(formatMicroFloor(5_000_000), "5");
  assert.equal(formatMicroFloor(5_250_000), "5.25");
  assert.equal(formatMicroFloor(0), "0");
  assert.equal(formatMicroFloor(-10), "0");
});

test("isValidHttpUrl rejects invalid RPC schemes", () => {
  assert.equal(isValidHttpUrl("https://rpc.orbitflare.com/?api-key=abc"), true);
  assert.equal(isValidHttpUrl("http://localhost:8899"), true);
  assert.equal(isValidHttpUrl("ftp://bad.example.com"), false);
  assert.equal(isValidHttpUrl("not-a-url"), false);
  assert.throws(() => setSavedRpcOverride("not-a-url"));
  assert.equal(getSavedRpcOverride(), "");
});

test("loadWebRuntimeConfig defaults resolverUrl to localhost only on local/non-browser origins and empty on remote HTTPS", () => {
  const localHostCfg = loadWebRuntimeConfig({ env: {}, location: { hostname: "localhost" } });
  assert.equal(localHostCfg.resolverUrl, "http://localhost:8787");

  const loopbackCfg = loadWebRuntimeConfig({ env: {}, location: { hostname: "127.0.0.1" } });
  assert.equal(loopbackCfg.resolverUrl, "http://localhost:8787");

  const ipv6LoopbackCfg = loadWebRuntimeConfig({ env: {}, location: { hostname: "[::1]" } });
  assert.equal(ipv6LoopbackCfg.resolverUrl, "http://localhost:8787");

  const upperLocalCfg = loadWebRuntimeConfig({ env: {}, location: { hostname: "LOCALHOST" } });
  assert.equal(upperLocalCfg.resolverUrl, "http://localhost:8787");

  const subLocalCfg = loadWebRuntimeConfig({ env: {}, location: { hostname: "app.localhost" } });
  assert.equal(subLocalCfg.resolverUrl, "http://localhost:8787");

  const emptyHostnameCfg = loadWebRuntimeConfig({ env: {}, location: { hostname: "" } });
  assert.equal(emptyHostnameCfg.resolverUrl, "");

  const forcedDirectLocalCfg = loadWebRuntimeConfig({
    env: { VITE_RESOLVER_URL: "" },
    location: { hostname: "localhost" },
  });
  assert.equal(forcedDirectLocalCfg.resolverUrl, "");

  const remoteCfg = loadWebRuntimeConfig({
    env: {},
    location: { hostname: "predict-pulse.vercel.app" },
  });
  assert.equal(remoteCfg.resolverUrl, "");

  const explicitRemoteCfg = loadWebRuntimeConfig({
    env: { VITE_RESOLVER_URL: "https://keeper.predictpulse.xyz/" },
    location: { hostname: "predict-pulse.vercel.app" },
  });
  assert.equal(explicitRemoteCfg.resolverUrl, "https://keeper.predictpulse.xyz");

  // Also verify zero-arg reading from globalThis.location when present
  const prevDesc = Object.getOwnPropertyDescriptor(globalThis, "location");
  try {
    Object.defineProperty(globalThis, "location", {
      configurable: true,
      writable: true,
      value: { hostname: "predict-pulse.vercel.app" },
    });
    assert.equal(loadWebRuntimeConfig().resolverUrl, "");

    Object.defineProperty(globalThis, "location", {
      configurable: true,
      writable: true,
      value: { hostname: "127.0.0.1" },
    });
    assert.equal(loadWebRuntimeConfig().resolverUrl, "http://localhost:8787");
  } finally {
    if (prevDesc) {
      Object.defineProperty(globalThis, "location", prevDesc);
    } else {
      delete (globalThis as { location?: unknown }).location;
    }
  }
});

test("fetchDirectChainBundle aligns includeAll=false market filter with PulseKeeper.listMarkets(includeOracle)", async () => {
  const now = Math.floor(Date.now() / 1000);
  const toQ64 = (val: number) =>
    new BN(((BigInt(Math.round(val * 1_000_000)) * (1n << 48n)) / 1_000_000n).toString());

  const devnetMint = new PublicKey(DEVNET_USDC_MINT_STR);
  const foreignMint = Keypair.generate().publicKey;

  const makeAccount = (
    name: string,
    endTs: number,
    resolved = false,
    collateralMint = devnetMint,
    group = PublicKey.default,
  ): MarketAccount => {
    const lZero = 500_000;
    const lEff = lZero * Math.sqrt(Math.max(endTs - now, 1));
    const reserve = lEff * (1 / Math.sqrt(2 * Math.PI));
    const nameBytes = new Array<number>(64).fill(0);
    new TextEncoder().encode(name).forEach((b, i) => {
      if (i < 64) nameBytes[i] = b;
    });
    return {
      authority: PublicKey.default,
      marketId: new BN(1),
      collateralMint,
      yesMint: PublicKey.default,
      noMint: PublicKey.default,
      vault: PublicKey.default,
      startTs: new BN(endTs - 900),
      endTs: new BN(endTs),
      lZero: toQ64(lZero),
      reserveYes: toQ64(reserve),
      reserveNo: toQ64(reserve),
      lastAccrualTs: new BN(now),
      cumYesPerShare: new BN(0),
      cumNoPerShare: new BN(0),
      totalYesDistributed: new BN(0),
      totalNoDistributed: new BN(0),
      totalLpShares: toQ64(50_000_000),
      resolved,
      winningSide: resolved ? 1 : 0,
      bump: 255,
      name: nameBytes,
      initialPriceBps: 5000,
      group,
      unclaimedExcessYes: new BN(0),
      unclaimedExcessNo: new BN(0),
    };
  };

  const mockMarkets = [
    {
      publicKey: Keypair.generate().publicKey,
      account: makeAccount(`PULSE SOL >= $70.00 @ 15m [${now + 600}]`, now + 600, false),
    },
    {
      publicKey: Keypair.generate().publicKey,
      account: makeAccount(`PULSE BTC >= $60000 @ 15m [${now - 60}]`, now - 60, false),
    },
    {
      publicKey: Keypair.generate().publicKey,
      account: makeAccount(`PULSE ETH >= $1650 @ 15m [${now - 120}]`, now - 120, true),
    },
    {
      publicKey: Keypair.generate().publicKey,
      account: makeAccount("SOL>=70.00 by 2026-12-04", now + 1800, false),
    },
    {
      publicKey: Keypair.generate().publicKey,
      account: makeAccount("SOL>=65.00 abandoned expired", now - 300, false),
    },
    {
      publicKey: Keypair.generate().publicKey,
      account: makeAccount("SOL>=65.00 settled oracle", now - 600, true),
    },
    {
      publicKey: Keypair.generate().publicKey,
      account: makeAccount("ETH>=1900.00 foreign mint", now + 1800, false, foreignMint),
    },
    {
      publicKey: Keypair.generate().publicKey,
      account: makeAccount("Grizzlies vs. Hornets", now + 1200, false),
    },
  ];

  const mockReadClient = {
    fetchAllMarkets: async () => mockMarkets,
    fetchAllVaults: async () => [],
  } as unknown as PmAmmClient;

  clearDirectClientCaches();
  const clusterCfg = resolveClusterConfig();
  const oracleBundle = await fetchDirectChainBundle(mockReadClient, null, clusterCfg, false);
  const oracleNames = oracleBundle.markets.map((m) => m.name);

  assert.equal(oracleNames.length, 5);
  assert.ok(oracleNames.some((n) => n.startsWith("PULSE SOL")));
  assert.ok(oracleNames.some((n) => n.startsWith("PULSE BTC")));
  assert.ok(oracleNames.some((n) => n.startsWith("PULSE ETH")));
  assert.ok(oracleNames.includes("SOL>=70.00 by 2026-12-04"));
  assert.ok(oracleNames.includes("SOL>=65.00 settled oracle"));
  assert.ok(!oracleNames.includes("SOL>=65.00 abandoned expired"));
  assert.ok(!oracleNames.includes("ETH>=1900.00 foreign mint"));
  assert.ok(!oracleNames.includes("Grizzlies vs. Hornets"));

  const allBundle = await fetchDirectChainBundle(mockReadClient, null, clusterCfg, true);
  assert.equal(allBundle.markets.length, 8);

  // Verify resolver-owned non-oracle markets align with PulseKeeper.listMarkets(includeOracle)
  const resolverOwnedView = buildMarketViewFromAccount(
    Keypair.generate().publicKey,
    makeAccount("Custom Resolver Market", now - 300, false, devnetMint, Keypair.generate().publicKey),
    null,
    clusterCfg,
    PublicKey.default.toBase58(),
  );
  assert.equal(resolverOwnedView.isResolverAuthority, true);
  assert.equal(resolverOwnedView.isGroupLeg, true);
  assert.equal(shouldIncludeDirectMarket(resolverOwnedView, false), true);

  // Verify vault filtering parity (oracle vaults + optional resolver-owned vaults + mint check)
  const resolverAuthority = Keypair.generate().publicKey;
  const makeVaultAccount = (
    name: string,
    authority = PublicKey.default,
    collateralMint = devnetMint,
  ): CommitmentVaultAccount => {
    const nameBytes = new Array<number>(64).fill(0);
    new TextEncoder().encode(name).forEach((b, i) => {
      if (i < 64) nameBytes[i] = b;
    });
    return {
      authority,
      vaultId: new BN(1),
      collateralMint,
      name: nameBytes,
      commitEndTs: new BN(now + 120),
      marketEndTs: new BN(now + 1020),
      yesTotal: new BN(5_000_000),
      noTotal: new BN(5_000_000),
      commitCount: 2,
      minTotal: new BN(10_000_000),
      launched: false,
      winningPriceBps: 0,
      market: PublicKey.default,
      lpPosition: PublicKey.default,
      bump: 255,
    };
  };

  const mockVaults = [
    {
      publicKey: Keypair.generate().publicKey,
      account: makeVaultAccount(`PULSE SOL >= $70.00 @ 15m [${now + 1020}]`),
    },
    {
      publicKey: Keypair.generate().publicKey,
      account: makeVaultAccount("Community Non-Oracle Vault", resolverAuthority),
    },
    {
      publicKey: Keypair.generate().publicKey,
      account: makeVaultAccount("SOL above $100 foreign mint", PublicKey.default, foreignMint),
    },
    {
      publicKey: Keypair.generate().publicKey,
      account: makeVaultAccount("Random Unrelated Vault"),
    },
  ];
  const vaultClient = {
    fetchAllMarkets: async () => [],
    fetchAllVaults: async () => mockVaults,
  } as unknown as PmAmmClient;

  clearDirectClientCaches();
  const directOracleVaults = await fetchDirectChainBundle(vaultClient, null, clusterCfg, false);
  assert.equal(directOracleVaults.vaults.length, 1);
  assert.ok(directOracleVaults.vaults[0].name.startsWith("PULSE SOL"));

  const withResolverVaults = await fetchDirectChainBundle(
    vaultClient,
    null,
    clusterCfg,
    false,
    resolverAuthority.toBase58(),
    true,
  );
  assert.equal(withResolverVaults.vaults.length, 2);
  assert.ok(withResolverVaults.vaults.some((v) => v.name === "Community Non-Oracle Vault"));
  assert.equal(shouldIncludeDirectVault(withResolverVaults.vaults[0], false), true);

  const allVaults = await fetchDirectChainBundle(vaultClient, null, clusterCfg, true);
  assert.equal(allVaults.vaults.length, 4);

  // Whitespace VITE_RESOLVER_URL collapses cleanly to empty string (Direct RPC Mode)
  const whitespaceResolverCfg = loadWebRuntimeConfig({
    env: { VITE_RESOLVER_URL: "   " },
    location: { hostname: "localhost" },
  });
  assert.equal(whitespaceResolverCfg.resolverUrl, "");

  // Cluster override cleanly switches devnet env -> mainnet-beta & ignores mismatched devnet RPC
  const mainnetOverrideCfg = loadWebRuntimeConfig({
    env: {
      VITE_SOLANA_CLUSTER: "devnet",
      VITE_RPC_URL: "https://api.devnet.solana.com",
    },
    clusterOverride: "mainnet-beta",
    location: { hostname: "localhost" },
  });
  assert.equal(mainnetOverrideCfg.clusterConfig.cluster, "mainnet-beta");
  assert.equal(mainnetOverrideCfg.clusterConfig.isMainnet, true);
  assert.equal(mainnetOverrideCfg.clusterConfig.collateralSymbol, "USDC");
  assert.equal(mainnetOverrideCfg.clusterConfig.rpcUrl, "https://api.mainnet-beta.solana.com");
});

test("multi-collateral SOL mode computes spendable balance, wrap deficits, and 9dp floor", () => {
  const {
    SOL_GAS_RESERVE_SOL,
    buildWsolWrapIxs,
    computeSpendableCollateralBalance,
  } = req("../lib/collateral-tx.ts") as typeof CollateralTxMod;

  const owner = Keypair.generate().publicKey;
  assert.equal(formatMicroFloor(123_456_789, 9), "0.123456789");
  assert.equal(formatMicroFloor(1_500_000_000, 9), "1.5");

  const spendable = computeSpendableCollateralBalance({
    solBalance: 1.0,
    splCollateralBalance: 0.2,
    isNativeSol: true,
  });
  assert.ok(
    spendable !== null && Math.abs(spendable - (1.0 - SOL_GAS_RESERVE_SOL + 0.2)) < 1e-9,
  );
  assert.equal(
    computeSpendableCollateralBalance({
      solBalance: 0.005,
      splCollateralBalance: 0,
      isNativeSol: true,
    }),
    0,
  );

  // Full wrap needed: CreateATA + SystemTransfer + SyncNative = 3 instructions
  const fullWrap = buildWsolWrapIxs(owner, 100_000_000, 0);
  assert.equal(fullWrap.length, 3);
  // Already covered by existing wSOL: only Idempotent CreateATA = 1 instruction
  const alreadyCovered = buildWsolWrapIxs(owner, 100_000_000, 200_000_000);
  assert.equal(alreadyCovered.length, 1);

  const solRuntime = loadWebRuntimeConfig({
    env: { VITE_SOLANA_CLUSTER: "devnet" },
    collateralKind: "sol",
    location: { hostname: "localhost" },
  });
  assert.equal(solRuntime.clusterConfig.collateralSymbol, "SOL");
  assert.equal(solRuntime.clusterConfig.collateralDecimals, 9);
  assert.equal(solRuntime.clusterConfig.isNativeSolCollateral, true);
});
