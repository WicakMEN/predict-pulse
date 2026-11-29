import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { BN } from "@anchor-lang/core";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import type { CommitmentVaultAccount, MarketAccount, PmAmmClient } from "@pm-amm/sdk";
import {
  DEVNET_USDC_MINT_STR,
  ORACLE_ASSET_LIST,
  computeOracleConsensus,
  type OracleConsensusResult,
  type PulseAssetSymbol,
} from "@predict-pulse/shared";
import { AuditStore } from "../src/audit-store";
import { loadResolverConfig, type ResolverConfig } from "../src/env";
import { PulseKeeper, type OracleFeedProvider } from "../src/keeper";
import { OracleAggregator, type OracleSnapshot } from "../src/oracle-aggregator";
import { createResolverApp } from "../src/server";
import { loadOrCreateResolverKeypair } from "../src/wallet";
import { utils } from "@anchor-lang/core";

function toQ64(val: number): BN {
  const scaled = (BigInt(Math.round(val * 1_000_000)) * (1n << 48n)) / 1_000_000n;
  return new BN(scaled.toString());
}

function makeTempAuditPath(): { dir: string; filePath: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "predict-pulse-test-"));
  return { dir, filePath: path.join(dir, "resolutions.json") };
}

function makeTestConfig(auditLogPath: string, overrides: Partial<ResolverConfig> = {}): ResolverConfig {
  const base = loadResolverConfig({
    SOLANA_CLUSTER: "devnet",
    SOLANA_RPC_URL: "https://api.devnet.solana.com",
    AUDIT_LOG_PATH: auditLogPath,
  });
  return {
    ...base,
    auditLogPath,
    maxPublicSeedUsdc: 25,
    ...overrides,
  };
}

function makeSnapshot(spotOverrides: Partial<Record<PulseAssetSymbol, number>> = {}, quorum = true): OracleSnapshot {
  const now = Math.floor(Date.now() / 1000);
  const defaults: Record<PulseAssetSymbol, number> = {
    SOL: 70.6,
    BTC: 59400,
    ETH: 1648,
    JUP: 0.24,
  };
  const out = {} as OracleSnapshot;
  for (const feed of ORACLE_ASSET_LIST) {
    const price = spotOverrides[feed.symbol] ?? defaults[feed.symbol];
    out[feed.symbol] = computeOracleConsensus({
      symbol: feed.symbol,
      now,
      minSources: quorum ? 2 : 5,
      quotes: [
        { source: "jupiter-v3", price, timestamp: now - 2 },
        { source: "defillama", price: price * 1.0005, timestamp: now - 5 },
      ],
    });
  }
  return out;
}

class MockOracle implements OracleFeedProvider {
  constructor(public snapshot: OracleSnapshot) {}

  async getSnapshot(): Promise<OracleSnapshot> {
    return this.snapshot;
  }

  async getAssetConsensus(symbol: PulseAssetSymbol): Promise<OracleConsensusResult> {
    return this.snapshot[symbol];
  }
}

function makeMockMarket(params: {
  pda: PublicKey;
  authority: PublicKey;
  name: string;
  endTs: number;
  resolved?: boolean;
  winningSide?: number;
  collateralMint?: PublicKey;
}): { publicKey: PublicKey; account: MarketAccount } {
  const lZero = 500_000;
  const lEff = lZero * Math.sqrt(Math.max(params.endTs - Math.floor(Date.now() / 1000), 1));
  const reserve = lEff * (1 / Math.sqrt(2 * Math.PI));
  const nameBytes = new Array<number>(64).fill(0);
  const encoded = new TextEncoder().encode(params.name);
  encoded.forEach((b, idx) => {
    if (idx < 64) nameBytes[idx] = b;
  });

  return {
    publicKey: params.pda,
    account: {
      authority: params.authority,
      marketId: new BN(1),
      collateralMint: params.collateralMint ?? new PublicKey(DEVNET_USDC_MINT_STR),
      yesMint: PublicKey.default,
      noMint: PublicKey.default,
      vault: PublicKey.default,
      startTs: new BN(params.endTs - 900),
      endTs: new BN(params.endTs),
      lZero: toQ64(lZero),
      reserveYes: toQ64(reserve),
      reserveNo: toQ64(reserve),
      lastAccrualTs: new BN(Math.floor(Date.now() / 1000)),
      cumYesPerShare: new BN(0),
      cumNoPerShare: new BN(0),
      totalYesDistributed: new BN(0),
      totalNoDistributed: new BN(0),
      totalLpShares: toQ64(50_000_000),
      resolved: params.resolved ?? false,
      winningSide: params.winningSide ?? 0,
      bump: 255,
      name: nameBytes,
      initialPriceBps: 5000,
      group: PublicKey.default,
      unclaimedExcessYes: new BN(0),
      unclaimedExcessNo: new BN(0),
    },
  };
}

function makeMockVault(params: {
  pda: PublicKey;
  authority: PublicKey;
  name: string;
  commitEndTs: number;
  marketEndTs: number;
  yesTotalUsdc: number;
  noTotalUsdc: number;
  minTotalUsdc: number;
  launched?: boolean;
}): { publicKey: PublicKey; account: CommitmentVaultAccount } {
  const nameBytes = new Array<number>(64).fill(0);
  const encoded = new TextEncoder().encode(params.name);
  encoded.forEach((b, idx) => {
    if (idx < 64) nameBytes[idx] = b;
  });

  return {
    publicKey: params.pda,
    account: {
      authority: params.authority,
      vaultId: new BN(99),
      collateralMint: new PublicKey(DEVNET_USDC_MINT_STR),
      name: nameBytes,
      commitEndTs: new BN(params.commitEndTs),
      marketEndTs: new BN(params.marketEndTs),
      yesTotal: new BN(Math.round(params.yesTotalUsdc * 1_000_000)),
      noTotal: new BN(Math.round(params.noTotalUsdc * 1_000_000)),
      commitCount: 2,
      minTotal: new BN(Math.round(params.minTotalUsdc * 1_000_000)),
      launched: params.launched ?? false,
      winningPriceBps: 0,
      market: PublicKey.default,
      lpPosition: PublicKey.default,
      bump: 255,
    },
  };
}

function makeMockClient(opts: {
  resolverPubkey: PublicKey;
  markets?: Array<{ publicKey: PublicKey; account: MarketAccount }>;
  vaults?: Array<{ publicKey: PublicKey; account: CommitmentVaultAccount }>;
  onResolve?: (market: PublicKey, side: "yes" | "no") => string;
  onLaunchVault?: (vault: PublicKey) => { marketId: number; marketPda: string; signature: string };
  onCreateMarket?: (input: { name: string; durationSecs: number; initialPriceBps?: number; depositUsdc?: number }) => {
    marketId: number;
    marketPda: string;
    signature: string;
  };
  onCreateVault?: (input: { name: string; commitDurationSecs: number; marketDurationSecs: number; minTotalUsdc: number }) => {
    vaultId: number;
    vaultPda: string;
    signature: string;
  };
}): PmAmmClient {
  const markets = opts.markets ?? [];
  const vaults = opts.vaults ?? [];
  const connection = {
    getBalance: async () => 500_000_000,
    getTokenAccountBalance: async () => ({ value: { uiAmount: 250 } }),
  } as unknown as Connection;

  return {
    connection,
    walletPubkey: () => opts.resolverPubkey,
    fetchAllMarkets: async () => markets,
    fetchAllVaults: async () => vaults,
    program: {
      account: {
        market: {
          all: async () => markets,
          fetchMultiple: async (pdas: PublicKey[]) =>
            pdas.map((p) => markets.find((m) => m.publicKey.equals(p))?.account ?? null),
        },
      },
    },
    send: {
      resolveMarket: async (market: PublicKey, side: "yes" | "no") => {
        const sig = opts.onResolve ? opts.onResolve(market, side) : "sig-resolve-1";
        const found = markets.find((m) => m.publicKey.equals(market));
        if (found) {
          found.account.resolved = true;
          found.account.winningSide = side === "yes" ? 1 : 2;
        }
        return sig;
      },
      launchVaultMarket: async (vault: PublicKey) => {
        if (opts.onLaunchVault) return opts.onLaunchVault(vault);
        const launchedPda = Keypair.generate().publicKey.toBase58();
        return { marketId: 42, marketPda: launchedPda, signature: "sig-launch-1" };
      },
      createMarket: async (input: { name: string; durationSecs: number; initialPriceBps?: number; depositUsdc?: number }) => {
        if (opts.onCreateMarket) return opts.onCreateMarket(input);
        return {
          marketId: 101,
          marketPda: Keypair.generate().publicKey.toBase58(),
          signature: "sig-create-market-1",
        };
      },
      createVault: async (input: { name: string; commitDurationSecs: number; marketDurationSecs: number; minTotalUsdc: number }) => {
        if (opts.onCreateVault) return opts.onCreateVault(input);
        return {
          vaultId: 202,
          vaultPda: Keypair.generate().publicKey.toBase58(),
          signature: "sig-create-vault-1",
        };
      },
    },
  } as unknown as PmAmmClient;
}

test("AuditStore persists resolution proofs with SHA-256 digest and deduplicates", () => {
  const { dir, filePath } = makeTempAuditPath();
  try {
    const store = new AuditStore(filePath);
    const rec = store.recordResolution({
      marketPda: "Market111",
      marketName: "PULSE SOL >= $70.00 @ 15m",
      asset: "SOL",
      operator: ">=",
      strike: 70,
      marketEndTs: 1795879000,
      resolvedAt: 1795879005,
      winningSide: "yes",
      consensusPrice: 70.6,
      spreadPct: 0.05,
      txSignature: "5abc",
      cluster: "devnet",
      sources: [],
      staleSources: [],
      consensusProofHash: "0x1234",
    });

    assert.equal(rec.sha256Proof.length, 64);
    const dup = store.recordResolution({
      marketPda: "Market111",
      marketName: "PULSE SOL >= $70.00 @ 15m",
      asset: "SOL",
      operator: ">=",
      strike: 70,
      marketEndTs: 1795879000,
      resolvedAt: 1795879010,
      winningSide: "no",
      consensusPrice: 69,
      spreadPct: 0.05,
      txSignature: "5xyz",
      cluster: "devnet",
      sources: [],
      staleSources: [],
      consensusProofHash: "0x9999",
    });
    assert.equal(dup.id, rec.id);

    const reloaded = new AuditStore(filePath);
    assert.equal(reloaded.getResolutions().length, 1);
    assert.equal(reloaded.getResolutions()[0].sha256Proof, rec.sha256Proof);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("PulseKeeper auto-resolves expired oracle markets and auto-launches ready vaults", async () => {
  const { dir, filePath } = makeTempAuditPath();
  try {
    const resolver = Keypair.generate().publicKey;
    const otherAuth = Keypair.generate().publicKey;
    const now = Math.floor(Date.now() / 1000);

    const expiredYesMarket = makeMockMarket({
      pda: Keypair.generate().publicKey,
      authority: resolver,
      name: `PULSE SOL >= $70.00 @ 15m [${now - 10}]`,
      endTs: now - 10,
    });
    const expiredNoMarket = makeMockMarket({
      pda: Keypair.generate().publicKey,
      authority: resolver,
      name: `PULSE BTC >= $60000 @ 15m [${now - 20}]`,
      endTs: now - 20,
    });
    const activeMarket = makeMockMarket({
      pda: Keypair.generate().publicKey,
      authority: resolver,
      name: `PULSE ETH >= $1650 @ 15m [${now + 600}]`,
      endTs: now + 600,
    });
    const foreignMarket = makeMockMarket({
      pda: Keypair.generate().publicKey,
      authority: otherAuth,
      name: `PULSE SOL >= $70.00 @ 15m [${now - 10}]`,
      endTs: now - 10,
    });

    const readyVault = makeMockVault({
      pda: Keypair.generate().publicKey,
      authority: resolver,
      name: `PULSE SOL >= $71.00 @ 15m`,
      commitEndTs: now - 5,
      marketEndTs: now + 900,
      yesTotalUsdc: 12,
      noTotalUsdc: 8,
      minTotalUsdc: 10,
    });

    const resolveCalls: Array<{ pda: string; side: "yes" | "no" }> = [];
    const launchCalls: string[] = [];

    const client = makeMockClient({
      resolverPubkey: resolver,
      markets: [expiredYesMarket, expiredNoMarket, activeMarket, foreignMarket],
      vaults: [readyVault],
      onResolve: (pda, side) => {
        resolveCalls.push({ pda: pda.toBase58(), side });
        return `tx-${side}-${resolveCalls.length}`;
      },
      onLaunchVault: (vault) => {
        launchCalls.push(vault.toBase58());
        return {
          marketId: 777,
          marketPda: Keypair.generate().publicKey.toBase58(),
          signature: "tx-launch-777",
        };
      },
    });

    const config = makeTestConfig(filePath);
    const oracle = new MockOracle(makeSnapshot({ SOL: 70.6, BTC: 59400 }, true));
    const store = new AuditStore(filePath);
    const keeper = new PulseKeeper(config, client, oracle, store);

    const report = await keeper.runTick();
    assert.equal(report.errors.length, 0);
    assert.equal(report.resolved.length, 2);
    assert.equal(report.launchedVaults.length, 1);
    assert.equal(launchCalls[0], readyVault.publicKey.toBase58());

    const solResolution = resolveCalls.find((c) => c.pda === expiredYesMarket.publicKey.toBase58());
    const btcResolution = resolveCalls.find((c) => c.pda === expiredNoMarket.publicKey.toBase58());
    assert.equal(solResolution?.side, "yes");
    assert.equal(btcResolution?.side, "no");
    assert.equal(store.getResolutions().length, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("PulseKeeper refuses resolution when oracle quorum is not met", async () => {
  const { dir, filePath } = makeTempAuditPath();
  try {
    const resolver = Keypair.generate().publicKey;
    const now = Math.floor(Date.now() / 1000);
    const expiredMarket = makeMockMarket({
      pda: Keypair.generate().publicKey,
      authority: resolver,
      name: `PULSE SOL >= $70.00 @ 15m [${now - 10}]`,
      endTs: now - 10,
    });

    let resolvedCalled = false;
    const client = makeMockClient({
      resolverPubkey: resolver,
      markets: [expiredMarket],
      onResolve: () => {
        resolvedCalled = true;
        return "should-not-happen";
      },
    });

    const keeper = new PulseKeeper(
      makeTestConfig(filePath),
      client,
      new MockOracle(makeSnapshot({}, false)),
      new AuditStore(filePath),
    );

    const report = await keeper.runTick();
    assert.equal(resolvedCalled, false);
    assert.equal(report.resolved.length, 0);
    assert.equal(report.errors.length, 1);
    assert.match(report.errors[0], /quorum not met/i);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("loadResolverConfig anchors default resolverWalletPath to monorepo root", () => {
  const cfg = loadResolverConfig({
    RESOLVER_WALLET_PATH: "./resolver-wallet.json",
    AUDIT_LOG_PATH: "./apps/oracle-resolver/data/resolutions.json",
  });
  const root = path.dirname(cfg.resolverWalletPath);
  assert.equal(path.basename(cfg.resolverWalletPath), "resolver-wallet.json");
  assert.ok(fs.existsSync(path.join(root, "apps", "oracle-resolver", "package.json")));
  assert.equal(
    path.normalize(cfg.auditLogPath),
    path.normalize(path.join(root, "apps", "oracle-resolver", "data", "resolutions.json")),
  );
});

test("Express resolver API serves prices, markets, vaults, and validates creation requests", async () => {
  const { dir, filePath } = makeTempAuditPath();
  const resolver = Keypair.generate().publicKey;
  const now = Math.floor(Date.now() / 1000);
  const createdMarkets: Array<{ depositUsdc?: number; initialPriceBps?: number; name: string }> = [];

  const client = makeMockClient({
    resolverPubkey: resolver,
    markets: [
      makeMockMarket({
        pda: Keypair.generate().publicKey,
        authority: resolver,
        name: `PULSE SOL >= $70.50 @ 15m [${now + 600}]`,
        endTs: now + 600,
      }),
    ],
    onCreateMarket: (input) => {
      createdMarkets.push(input);
      return {
        marketId: 888,
        marketPda: Keypair.generate().publicKey.toBase58(),
        signature: "sig-api-created",
      };
    },
  });

  const config = makeTestConfig(filePath, { maxPublicSeedUsdc: 20 });
  const oracle = new MockOracle(makeSnapshot({ SOL: 70.6 }, true));
  const auditStore = new AuditStore(filePath);
  const keeper = new PulseKeeper(config, client, oracle, auditStore);
  const app = createResolverApp({ config, keeper, oracle, auditStore });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });

  try {
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    const rootInfo = await fetch(`${base}/`).then((r) => r.json() as Promise<Record<string, unknown>>);
    assert.equal(rootInfo.ok, true);
    assert.equal(rootInfo.service, "predict-pulse-oracle-resolver");

    const health = await fetch(`${base}/health`).then((r) => r.json() as Promise<Record<string, unknown>>);
    assert.equal(health.ok, true);
    assert.equal(health.resolverPubkey, resolver.toBase58());

    const prices = await fetch(`${base}/api/prices`).then((r) => r.json() as Promise<{ ok: boolean; prices: OracleSnapshot }>);
    assert.equal(prices.ok, true);
    assert.equal(prices.prices.SOL.quorumMet, true);

    const markets = await fetch(`${base}/api/markets`).then((r) => r.json() as Promise<{ ok: boolean; count: number }>);
    assert.equal(markets.ok, true);
    assert.equal(markets.count, 1);

    // Invalid duration (< 300s) -> 400
    const badRes = await fetch(`${base}/api/markets`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ asset: "SOL", operator: ">=", strike: 71, durationSecs: 60 }),
    });
    assert.equal(badRes.status, 400);

    // Valid market with depositUsdc=500 -> capped to maxPublicSeedUsdc=20
    const goodRes = await fetch(`${base}/api/markets`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        asset: "SOL",
        operator: ">=",
        strike: 70.5,
        durationSecs: 900,
        depositUsdc: 500,
      }),
    });
    assert.equal(goodRes.status, 201);
    const createdBody = (await goodRes.json()) as { ok: boolean; depositUsdc: number; initialPriceBps: number };
    assert.equal(createdBody.ok, true);
    assert.equal(createdBody.depositUsdc, 20);
    assert.ok(createdBody.initialPriceBps >= 100 && createdBody.initialPriceBps <= 9900);
    assert.equal(createdMarkets[0].depositUsdc, 20);

    // Valid vault creation -> 201
    const vaultRes = await fetch(`${base}/api/vaults`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        asset: "BTC",
        operator: ">=",
        strike: 60000,
        commitDurationSecs: 120,
        marketDurationSecs: 900,
        minTotalUsdc: 10,
      }),
    });
    assert.equal(vaultRes.status, 201);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("PulseKeeper.seedBalancedPulseMarkets and listMarkets(includeOracle) handle balanced seeding and filtering", async () => {
  const { dir, filePath } = makeTempAuditPath();
  try {
    const resolver = Keypair.generate().publicKey;
    const other = Keypair.generate().publicKey;
    const now = Math.floor(Date.now() / 1000);
    const createdNames: string[] = [];

    const oracleMarket = makeMockMarket({
      pda: Keypair.generate().publicKey,
      authority: other,
      name: "SOL>=70.00 by 2026-12-04",
      endTs: now + 1800,
    });
    const foreignMintMarket = makeMockMarket({
      pda: Keypair.generate().publicKey,
      authority: other,
      name: "ETH>=1800.00 by 2026-12-04",
      endTs: now + 1800,
      collateralMint: Keypair.generate().publicKey,
    });
    const unrelatedMarket = makeMockMarket({
      pda: Keypair.generate().publicKey,
      authority: other,
      name: "Grizzlies vs. Hornets",
      endTs: now + 1800,
    });

    const client = makeMockClient({
      resolverPubkey: resolver,
      markets: [oracleMarket, foreignMintMarket, unrelatedMarket],
      onCreateMarket: (input) => {
        createdNames.push(input.name);
        return {
          marketId: createdNames.length,
          marketPda: Keypair.generate().publicKey.toBase58(),
          signature: `sig-seed-${createdNames.length}`,
        };
      },
    });
    // Override account.market.all to simulate memcmp filter returning only resolver-owned markets (0 initially)
    (client.program.account as unknown as { market: { all: (f?: unknown[]) => Promise<unknown[]> } }).market.all = async (filters?: unknown[]) => {
      if (Array.isArray(filters) && filters.length > 1) return [];
      return [oracleMarket, foreignMintMarket, unrelatedMarket];
    };

    const config = makeTestConfig(filePath);
    const keeper = new PulseKeeper(
      config,
      client,
      new MockOracle(makeSnapshot()),
      new AuditStore(filePath),
    );

    const oracleOnly = await keeper.listMarkets({ includeOracle: true });
    assert.equal(oracleOnly.length, 1);
    assert.equal(oracleOnly[0].name, "SOL>=70.00 by 2026-12-04");

    const seeded = await keeper.seedBalancedPulseMarkets(2, 25);
    assert.equal(seeded.length, 2);
    assert.match(createdNames[0], /@ 5m \[/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("OracleAggregator coalesces concurrent cold getSnapshot calls into a single upstream batch", async () => {
  const { dir, filePath } = makeTempAuditPath();
  try {
    const config = makeTestConfig(filePath);
    const agg = new OracleAggregator(config, { cacheTtlMs: 5000 });
    let fetchCalls = 0;
    const fakeSnap = makeSnapshot();
    (agg as unknown as { fetchFreshSnapshot: () => Promise<OracleSnapshot> }).fetchFreshSnapshot = async () => {
      fetchCalls += 1;
      await new Promise((r) => setTimeout(r, 25));
      return fakeSnap;
    };

    const [a, b, c] = await Promise.all([
      agg.getSnapshot(false),
      agg.getSnapshot(false),
      agg.getSnapshot(false),
    ]);
    assert.equal(fetchCalls, 1);
    assert.equal(a, b);
    assert.equal(b, c);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("loadOrCreateResolverKeypair supports RESOLVER_PRIVATE_KEY (Base58 and JSON array)", () => {
  const kp = Keypair.generate();
  const base58 = utils.bytes.bs58.encode(kp.secretKey);
  const jsonArr = JSON.stringify(Array.from(kp.secretKey));

  const fromB58 = loadOrCreateResolverKeypair("/nonexistent/wallet.json", base58);
  assert.equal(fromB58.source, "env");
  assert.equal(fromB58.created, false);
  assert.equal(fromB58.keypair.publicKey.toBase58(), kp.publicKey.toBase58());

  const fromJson = loadOrCreateResolverKeypair("/nonexistent/wallet.json", jsonArr);
  assert.equal(fromJson.source, "env");
  assert.equal(fromJson.keypair.publicKey.toBase58(), kp.publicKey.toBase58());

  assert.throws(() => loadOrCreateResolverKeypair("/nonexistent/wallet.json", "not-valid-key"));
});

test("PulseKeeper skips foreign Commitment Vaults so third-party vaults do not drain resolver SOL", async () => {
  const { dir, filePath } = makeTempAuditPath();
  try {
    const resolver = Keypair.generate().publicKey;
    const other = Keypair.generate().publicKey;
    const now = Math.floor(Date.now() / 1000);

    const foreignVault = makeMockVault({
      pda: Keypair.generate().publicKey,
      authority: other,
      name: `PULSE SOL >= $70.00 @ 15m [${now + 900}]`,
      commitEndTs: now - 10,
      marketEndTs: now + 900,
      yesTotalUsdc: 10,
      noTotalUsdc: 10,
      minTotalUsdc: 10,
    });

    let launchCalled = false;
    const client = makeMockClient({
      resolverPubkey: resolver,
      vaults: [foreignVault],
      onLaunchVault: () => {
        launchCalled = true;
        return { marketId: 1, marketPda: Keypair.generate().publicKey.toBase58(), signature: "x" };
      },
    });

    const keeper = new PulseKeeper(
      makeTestConfig(filePath),
      client,
      new MockOracle(makeSnapshot()),
      new AuditStore(filePath),
    );

    const report = await keeper.runTick();
    assert.equal(launchCalled, false);
    assert.equal(report.launchedVaults.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
