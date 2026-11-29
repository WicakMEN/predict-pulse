import path from "node:path";
import fs from "node:fs";
import dotenv from "dotenv";
import {
  resolveClusterConfig,
  type ClusterConfig,
} from "@predict-pulse/shared";

export interface ResolverConfig {
  clusterConfig: ClusterConfig;
  port: number;
  resolverWalletPath: string;
  resolverPrivateKey: string;
  auditLogPath: string;
  keeperEnabled: boolean;
  keeperPollIntervalMs: number;
  autoSeedOnBoot: boolean;
  minActivePulseMarkets: number;
  defaultSeedLiquidityUsdc: number;
  pythApiKey: string;
  pythHermesUrl: string;
  oracleMaxAgeSecs: number;
  oracleMinSources: number;
  oracleMaxSpreadPct: number;
  allowPublicMarketCreation: boolean;
  maxPublicSeedUsdc: number;
}

function loadEnvFiles(): void {
  const workspaceRoot = findWorkspaceRoot(__dirname);
  const candidates = [
    path.resolve(process.cwd(), ".env"),
    path.resolve(workspaceRoot, ".env"),
    path.resolve(__dirname, "../../.env"),
    path.resolve(__dirname, "../../../.env"),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      dotenv.config({ path: p, override: false });
    }
  }
}

function parseBool(val: string | undefined, fallback: boolean): boolean {
  if (val === undefined || val.trim() === "") return fallback;
  const v = val.trim().toLowerCase();
  return v === "true" || v === "1" || v === "yes";
}

function parseNum(val: string | undefined, fallback: number, min = 0): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n < min) return fallback;
  return n;
}

function findWorkspaceRoot(startDir: string): string {
  let dir = path.resolve(startDir);
  for (let i = 0; i < 6; i++) {
    const pkgPath = path.join(dir, "package.json");
    if (fs.existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8")) as { workspaces?: unknown };
        if (Array.isArray(pkg.workspaces)) {
          return dir;
        }
      } catch {
        // ignore parse errors
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}

export function loadResolverConfig(
  overrides: Partial<NodeJS.ProcessEnv> = {},
): ResolverConfig {
  loadEnvFiles();
  const env = { ...process.env, ...overrides };

  const clusterConfig = resolveClusterConfig({
    cluster: env.SOLANA_CLUSTER,
    rpcUrl: env.SOLANA_RPC_URL,
    mainnetPythRpcUrl: env.MAINNET_PYTH_RPC_URL,
    programId: env.PM_AMM_PROGRAM_ID,
    collateralMint: env.COLLATERAL_MINT,
  });

  const workspaceRoot = findWorkspaceRoot(__dirname);

  const rawWalletPath = (env.RESOLVER_WALLET_PATH ?? "./resolver-wallet.json").trim();
  const resolverWalletPath = path.isAbsolute(rawWalletPath)
    ? rawWalletPath
    : path.resolve(workspaceRoot, rawWalletPath);

  const rawAuditPath = (env.AUDIT_LOG_PATH ?? "./apps/oracle-resolver/data/resolutions.json").trim();
  const auditLogPath = path.isAbsolute(rawAuditPath)
    ? rawAuditPath
    : path.resolve(workspaceRoot, rawAuditPath);

  return {
    clusterConfig,
    port: parseNum(env.PORT, 8787, 1),
    resolverWalletPath,
    resolverPrivateKey: (env.RESOLVER_PRIVATE_KEY ?? "").trim(),
    auditLogPath,
    keeperEnabled: parseBool(env.KEEPER_ENABLED, true),
    keeperPollIntervalMs: parseNum(env.KEEPER_POLL_INTERVAL_MS, 15_000, 3_000),
    autoSeedOnBoot: parseBool(env.AUTO_SEED_ON_BOOT, false),
    minActivePulseMarkets: parseNum(env.MIN_ACTIVE_PULSE_MARKETS, 3, 0),
    defaultSeedLiquidityUsdc: parseNum(env.DEFAULT_SEED_LIQUIDITY_USDC, 50, 1),
    pythApiKey: (env.PYTH_API_KEY ?? "").trim(),
    pythHermesUrl: (env.PYTH_HERMES_URL ?? "https://hermes.pyth.network").trim(),
    oracleMaxAgeSecs: parseNum(env.ORACLE_MAX_AGE_SECS, 300, 10),
    oracleMinSources: parseNum(env.ORACLE_MIN_SOURCES, 2, 1),
    oracleMaxSpreadPct: parseNum(env.ORACLE_MAX_SPREAD_PCT, 3.5, 0.1),
    allowPublicMarketCreation: parseBool(env.ALLOW_PUBLIC_MARKET_CREATION, true),
    maxPublicSeedUsdc: parseNum(env.MAX_PUBLIC_SEED_USDC, 25, 1),
  };
}
