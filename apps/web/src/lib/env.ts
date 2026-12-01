import {
  PM_AMM_PROGRAM_ID_STR,
  normalizeCluster,
  normalizeCollateralKind,
  resolveClusterConfig,
  type ClusterConfig,
  type CollateralKind,
  type SolanaCluster,
} from "@predict-pulse/shared";

export interface WebRuntimeConfig {
  clusterConfig: ClusterConfig;
  resolverUrl: string;
}

export interface LoadWebRuntimeOptions {
  env?: Record<string, string | undefined>;
  location?: { hostname?: string } | null;
  clusterOverride?: SolanaCluster | null;
  rpcOverride?: string;
  collateralKind?: CollateralKind | null;
}

const RPC_OVERRIDE_STORAGE_KEY = "predict-pulse:rpc-override";
const CLUSTER_OVERRIDE_STORAGE_KEY = "predict-pulse:cluster-override";
const COLLATERAL_KIND_STORAGE_KEY = "predict-pulse:collateral-kind";
const DEFAULT_LOCAL_RESOLVER_URL = "http://localhost:8787";
const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

function readStaticViteVar(getter: () => string | undefined): string | undefined {
  try {
    return getter();
  } catch {
    return undefined;
  }
}

function getViteEnv(): Record<string, string | undefined> {
  // Static `import.meta.env.VITE_*` member accesses are required so Vite inlines
  // build-time environment variables (e.g. from Vercel) into production bundles.
  return {
    VITE_SOLANA_CLUSTER: readStaticViteVar(() => import.meta.env.VITE_SOLANA_CLUSTER),
    VITE_RPC_URL: readStaticViteVar(() => import.meta.env.VITE_RPC_URL),
    VITE_MAINNET_PYTH_RPC_URL: readStaticViteVar(
      () => import.meta.env.VITE_MAINNET_PYTH_RPC_URL,
    ),
    VITE_PM_AMM_PROGRAM_ID: readStaticViteVar(
      () => import.meta.env.VITE_PM_AMM_PROGRAM_ID,
    ),
    VITE_COLLATERAL_MINT: readStaticViteVar(() => import.meta.env.VITE_COLLATERAL_MINT),
    VITE_RESOLVER_URL: readStaticViteVar(() => import.meta.env.VITE_RESOLVER_URL),
  };
}

export function isLocalBrowserHost(hostname?: string | null): boolean {
  if (!hostname) return false;
  const normalized = hostname.trim().toLowerCase();
  return LOCAL_HOSTNAMES.has(normalized) || normalized.endsWith(".localhost");
}

export function resolveDefaultResolverUrl(
  locationOverride?: { hostname?: string } | null,
): string {
  const loc =
    locationOverride !== undefined
      ? locationOverride
      : (globalThis as { location?: { hostname?: string } }).location;
  // Non-browser runtimes (e.g. Node unit tests) keep the local resolver default.
  if (!loc) return DEFAULT_LOCAL_RESOLVER_URL;
  return isLocalBrowserHost(loc.hostname) ? DEFAULT_LOCAL_RESOLVER_URL : "";
}

export function isValidHttpUrl(url: string): boolean {
  const clean = url.trim();
  if (!clean) return false;
  try {
    const parsed = new URL(clean);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function getSavedRpcOverride(): string {
  try {
    const raw = globalThis.localStorage?.getItem(RPC_OVERRIDE_STORAGE_KEY)?.trim() ?? "";
    return isValidHttpUrl(raw) ? raw : "";
  } catch {
    return "";
  }
}

export function setSavedRpcOverride(url: string): void {
  try {
    const clean = url.trim();
    if (!clean) {
      globalThis.localStorage?.removeItem(RPC_OVERRIDE_STORAGE_KEY);
    } else if (isValidHttpUrl(clean)) {
      globalThis.localStorage?.setItem(RPC_OVERRIDE_STORAGE_KEY, clean);
    } else {
      throw new Error("RPC URL must start with http:// or https://");
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes("http")) throw err;
    // ignore storage errors in restricted environments
  }
}

export function getSavedClusterOverride(): SolanaCluster | null {
  try {
    const raw = globalThis.localStorage?.getItem(CLUSTER_OVERRIDE_STORAGE_KEY)?.trim().toLowerCase();
    if (raw === "devnet") return "devnet";
    if (raw === "mainnet-beta" || raw === "mainnet") return "mainnet-beta";
    return null;
  } catch {
    return null;
  }
}

export function setSavedClusterOverride(cluster: SolanaCluster | ""): void {
  try {
    const prev = getSavedClusterOverride();
    if (!cluster) {
      globalThis.localStorage?.removeItem(CLUSTER_OVERRIDE_STORAGE_KEY);
    } else {
      globalThis.localStorage?.setItem(CLUSTER_OVERRIDE_STORAGE_KEY, normalizeCluster(cluster));
    }
    if (prev !== (cluster ? normalizeCluster(cluster) : null)) {
      // Clear RPC override when switching clusters so devnet/mainnet RPCs never mix.
      globalThis.localStorage?.removeItem(RPC_OVERRIDE_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export function getSavedCollateralKind(): CollateralKind {
  try {
    const raw = globalThis.localStorage?.getItem(COLLATERAL_KIND_STORAGE_KEY);
    return normalizeCollateralKind(raw);
  } catch {
    return "usdc";
  }
}

export function setSavedCollateralKind(kind: CollateralKind): void {
  try {
    globalThis.localStorage?.setItem(
      COLLATERAL_KIND_STORAGE_KEY,
      normalizeCollateralKind(kind),
    );
  } catch {
    // ignore storage errors
  }
}

export function loadWebRuntimeConfig(
  options: LoadWebRuntimeOptions = {},
): WebRuntimeConfig {
  const env = options.env ?? getViteEnv();
  const rpcOverride = options.rpcOverride ?? getSavedRpcOverride();
  const envCluster = normalizeCluster(env.VITE_SOLANA_CLUSTER);
  const clusterOverride =
    options.clusterOverride !== undefined
      ? options.clusterOverride
      : getSavedClusterOverride();
  const activeCluster = clusterOverride ?? envCluster;
  const clusterOverriddenDifferent =
    clusterOverride !== null && clusterOverride !== envCluster;
  const collateralKind =
    options.collateralKind !== undefined && options.collateralKind !== null
      ? normalizeCollateralKind(options.collateralKind)
      : getSavedCollateralKind();

  const clusterConfig = resolveClusterConfig({
    cluster: activeCluster,
    rpcUrl: rpcOverride || (clusterOverriddenDifferent ? "" : env.VITE_RPC_URL),
    mainnetPythRpcUrl: env.VITE_MAINNET_PYTH_RPC_URL,
    programId: env.VITE_PM_AMM_PROGRAM_ID || PM_AMM_PROGRAM_ID_STR,
    collateralKind,
    collateralMint:
      collateralKind === "sol" || clusterOverriddenDifferent
        ? ""
        : env.VITE_COLLATERAL_MINT,
  });

  const defaultResolverUrl = resolveDefaultResolverUrl(options.location);
  const resolverUrl = (env.VITE_RESOLVER_URL ?? defaultResolverUrl)
    .trim()
    .replace(/\/+$/, "");

  return {
    clusterConfig,
    resolverUrl,
  };
}
