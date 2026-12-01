import cors from "cors";
import express, { type Express } from "express";
import {
  PROTOCOL_LIMITS,
  WSOL_MINT_STR,
  isSupportedAsset,
  maskRpcUrl,
  type OracleOperator,
} from "@predict-pulse/shared";
import type { ResolverConfig } from "./env";
import type { AuditStore } from "./audit-store";
import type { OracleFeedProvider, PulseKeeper } from "./keeper";
import { ensureDevnetResolverFunded } from "./wallet";

const ALLOWED_OPERATORS = new Set<OracleOperator>([">=", "<=", ">", "<"]);

function friendlyResolverTxError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (
    /Attempt to debit an account|no record of a prior credit|insufficient lamports/i.test(
      msg,
    )
  ) {
    return "Resolver wallet lacks SOL for account rent/fees. Fund it via https://faucet.solana.com or use Direct Wallet Authority.";
  }
  if (/insufficient funds|0x1\b/i.test(msg)) {
    return "Resolver wallet lacks collateral balance for bootstrap deposit.";
  }
  return msg;
}

export function createResolverApp(deps: {
  config: ResolverConfig;
  keeper: PulseKeeper;
  oracle: OracleFeedProvider;
  auditStore: AuditStore;
}): Express {
  const { config, keeper, oracle, auditStore } = deps;
  const app = express();

  app.use(cors());
  app.use(express.json({ limit: "256kb" }));

  app.get("/", (_req, res) => {
    res.json({
      ok: true,
      service: "predict-pulse-oracle-resolver",
      cluster: config.clusterConfig.cluster,
      programId: config.clusterConfig.programId.toBase58(),
      resolverPubkey: keeper.resolverPubkey.toBase58(),
      endpoints: [
        "/health",
        "/api/prices",
        "/api/markets",
        "/api/vaults",
        "/api/resolutions",
        "POST /api/markets",
        "POST /api/vaults",
        "POST /api/keeper/tick",
      ],
    });
  });

  app.get("/health", async (_req, res) => {
    try {
      const balances = await keeper.getBalances().catch(() => null);
      res.json({
        ok: true,
        service: "predict-pulse-oracle-resolver",
        cluster: config.clusterConfig.cluster,
        rpcUrl: maskRpcUrl(config.clusterConfig.rpcUrl),
        programId: config.clusterConfig.programId.toBase58(),
        collateralMint: config.clusterConfig.collateralMint.toBase58(),
        collateralSymbol: config.clusterConfig.collateralSymbol,
        resolverPubkey: keeper.resolverPubkey.toBase58(),
        balances,
        keeperEnabled: config.keeperEnabled,
        keeperPollIntervalMs: config.keeperPollIntervalMs,
        pythHermesConfigured: Boolean(config.pythApiKey),
        allowPublicMarketCreation: config.allowPublicMarketCreation,
        maxPublicSeedUsdc: config.maxPublicSeedUsdc,
        lastTick: keeper.getLastTick(),
        resolutionCount: auditStore.getResolutions().length,
        timestamp: Math.floor(Date.now() / 1000),
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.get("/api/prices", async (req, res) => {
    try {
      const force = req.query.refresh === "1" || req.query.refresh === "true";
      const prices = await oracle.getSnapshot(force);
      res.json({
        ok: true,
        cluster: config.clusterConfig.cluster,
        prices,
        timestamp: Math.floor(Date.now() / 1000),
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.get("/api/markets", async (req, res) => {
    try {
      const includeAll =
        req.query.includeAll === "1" || req.query.includeAll === "true";
      const includeOracle =
        req.query.includeOracle === "1" || req.query.includeOracle === "true";
      const collateralMint =
        typeof req.query.collateralMint === "string" && req.query.collateralMint.trim()
          ? req.query.collateralMint.trim()
          : undefined;
      const markets = await keeper.listMarkets({
        includeAll,
        includeOracle,
        collateralMint,
      });
      res.json({
        ok: true,
        resolverPubkey: keeper.resolverPubkey.toBase58(),
        count: markets.length,
        markets,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.get("/api/vaults", async (req, res) => {
    try {
      const includeAll =
        req.query.includeAll === "1" || req.query.includeAll === "true";
      const collateralMint =
        typeof req.query.collateralMint === "string" && req.query.collateralMint.trim()
          ? req.query.collateralMint.trim()
          : undefined;
      const vaults = await keeper.listVaults({ includeAll, collateralMint });
      res.json({
        ok: true,
        resolverPubkey: keeper.resolverPubkey.toBase58(),
        count: vaults.length,
        vaults,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.get("/api/resolutions", (_req, res) => {
    const resolutions = auditStore.getResolutions();
    res.json({
      ok: true,
      count: resolutions.length,
      resolutions,
    });
  });

  app.post("/api/markets", async (req, res) => {
    if (!config.allowPublicMarketCreation) {
      res.status(403).json({
        ok: false,
        error: "Public market creation via resolver is disabled on this node",
      });
      return;
    }

    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const asset = String(body.asset ?? "").toUpperCase();
      const operator = String(body.operator ?? ">=") as OracleOperator;
      const strike = Number(body.strike);
      const durationSecs = Number(body.durationSecs ?? 900);
      const requestedMint =
        typeof body.collateralMint === "string" ? body.collateralMint.trim() : "";
      const isWsol = requestedMint === WSOL_MINT_STR;
      const requestedDeposit =
        body.depositUsdc !== undefined ? Number(body.depositUsdc) : isWsol ? 0.1 : 10;

      if (!isSupportedAsset(asset)) {
        res.status(400).json({
          ok: false,
          error: "asset must be one of SOL, BTC, ETH, JUP",
        });
        return;
      }
      if (!ALLOWED_OPERATORS.has(operator)) {
        res.status(400).json({
          ok: false,
          error: "operator must be >=, <=, >, or <",
        });
        return;
      }
      if (!Number.isFinite(strike) || strike <= 0) {
        res.status(400).json({ ok: false, error: "strike must be > 0" });
        return;
      }
      if (
        !Number.isFinite(durationSecs) ||
        durationSecs < PROTOCOL_LIMITS.MIN_MARKET_DURATION_SECS ||
        durationSecs > 86_400 * 7
      ) {
        res.status(400).json({
          ok: false,
          error: `durationSecs must be between ${PROTOCOL_LIMITS.MIN_MARKET_DURATION_SECS} and 604800`,
        });
        return;
      }
      const minDeposit = isWsol ? 0.02 : 1;
      if (!Number.isFinite(requestedDeposit) || requestedDeposit < minDeposit) {
        res.status(400).json({
          ok: false,
          error: isWsol ? "SOL deposit must be >= 0.02 SOL" : "depositUsdc must be >= 1",
        });
        return;
      }

      const maxDeposit = isWsol ? 0.25 : config.maxPublicSeedUsdc;
      const depositUsdc = Math.min(requestedDeposit, maxDeposit);
      const created = await keeper.createPulseMarket({
        asset,
        operator,
        strike,
        durationSecs,
        depositUsdc,
        collateralMint: isWsol ? WSOL_MINT_STR : undefined,
      });

      res.status(201).json({ ok: true, ...created });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: friendlyResolverTxError(err),
      });
    }
  });

  app.post("/api/vaults", async (req, res) => {
    if (!config.allowPublicMarketCreation) {
      res.status(403).json({
        ok: false,
        error: "Public vault creation via resolver is disabled on this node",
      });
      return;
    }

    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const asset = String(body.asset ?? "").toUpperCase();
      const operator = String(body.operator ?? ">=") as OracleOperator;
      const strike = Number(body.strike);
      const commitDurationSecs = Number(body.commitDurationSecs ?? 120);
      const marketDurationSecs = Number(body.marketDurationSecs ?? 900);
      const requestedMint =
        typeof body.collateralMint === "string" ? body.collateralMint.trim() : "";
      const isWsol = requestedMint === WSOL_MINT_STR;
      const minTotalUsdc = Number(body.minTotalUsdc ?? (isWsol ? 0.1 : 10));

      if (!isSupportedAsset(asset)) {
        res.status(400).json({
          ok: false,
          error: "asset must be one of SOL, BTC, ETH, JUP",
        });
        return;
      }
      if (!ALLOWED_OPERATORS.has(operator)) {
        res.status(400).json({
          ok: false,
          error: "operator must be >=, <=, >, or <",
        });
        return;
      }
      if (!Number.isFinite(strike) || strike <= 0) {
        res.status(400).json({ ok: false, error: "strike must be > 0" });
        return;
      }
      if (
        !Number.isFinite(commitDurationSecs) ||
        commitDurationSecs < PROTOCOL_LIMITS.MIN_VAULT_COMMIT_SECS ||
        commitDurationSecs > 86_400 * 7
      ) {
        res.status(400).json({
          ok: false,
          error: `commitDurationSecs must be >= ${PROTOCOL_LIMITS.MIN_VAULT_COMMIT_SECS}`,
        });
        return;
      }
      if (
        !Number.isFinite(marketDurationSecs) ||
        marketDurationSecs < PROTOCOL_LIMITS.MIN_MARKET_DURATION_SECS ||
        marketDurationSecs > 86_400 * 30
      ) {
        res.status(400).json({
          ok: false,
          error: `marketDurationSecs must be >= ${PROTOCOL_LIMITS.MIN_MARKET_DURATION_SECS}`,
        });
        return;
      }
      const minFloor = isWsol ? 0.01 : 1;
      if (!Number.isFinite(minTotalUsdc) || minTotalUsdc < minFloor || minTotalUsdc > 1_000_000) {
        res.status(400).json({
          ok: false,
          error: `minTotalUsdc must be between ${minFloor} and 1,000,000`,
        });
        return;
      }

      const created = await keeper.createPulseVault({
        asset,
        operator,
        strike,
        commitDurationSecs,
        marketDurationSecs,
        minTotalUsdc,
        collateralMint: isWsol ? WSOL_MINT_STR : undefined,
      });

      res.status(201).json({ ok: true, ...created });
    } catch (err) {
      res.status(400).json({
        ok: false,
        error: friendlyResolverTxError(err),
      });
    }
  });

  app.post("/api/keeper/tick", async (req, res) => {
    try {
      const autoSeed =
        req.body && typeof req.body === "object" && (req.body as { autoSeed?: boolean }).autoSeed === true;
      const report = await keeper.runTick({ autoSeed });
      res.json({ ok: true, report });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.post("/api/faucet-check", async (_req, res) => {
    try {
      const result = await ensureDevnetResolverFunded(
        keeper.connection,
        keeper.resolverPubkey,
        config.clusterConfig,
      );
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  return app;
}
