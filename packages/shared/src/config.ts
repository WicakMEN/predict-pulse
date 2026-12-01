import { PublicKey } from "@solana/web3.js";

export type SolanaCluster = "devnet" | "mainnet-beta";
export type CollateralKind = "usdc" | "sol";

export const PM_AMM_PROGRAM_ID_STR = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";
export const DEVNET_USDC_MINT_STR = "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ";
export const MAINNET_USDC_MINT_STR = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const WSOL_MINT_STR = "So11111111111111111111111111111111111111112";

export interface CollateralDescriptor {
  kind: CollateralKind;
  mint: string;
  symbol: string;
  decimals: number;
  scale: number;
  isNativeSol: boolean;
}

export function normalizeCollateralKind(value?: string | null): CollateralKind {
  const v = (value ?? "").trim().toLowerCase();
  if (v === "sol" || v === "wsol" || v === WSOL_MINT_STR.toLowerCase()) {
    return "sol";
  }
  return "usdc";
}

export function getCollateralMintForKind(
  kind: CollateralKind,
  cluster: SolanaCluster,
): string {
  if (kind === "sol") return WSOL_MINT_STR;
  return cluster === "mainnet-beta" ? MAINNET_USDC_MINT_STR : DEVNET_USDC_MINT_STR;
}

export function getCollateralDescriptor(
  mintStr: string,
  cluster: SolanaCluster,
): CollateralDescriptor {
  const clean = mintStr.trim();
  if (clean === WSOL_MINT_STR) {
    return {
      kind: "sol",
      mint: WSOL_MINT_STR,
      symbol: "SOL",
      decimals: 9,
      scale: 1_000_000_000,
      isNativeSol: true,
    };
  }
  return {
    kind: "usdc",
    mint: clean,
    symbol: cluster === "mainnet-beta" ? "USDC" : "mUSDC",
    decimals: 6,
    scale: 1_000_000,
    isNativeSol: false,
  };
}

export function formatCollateralAmount(amount: number, decimals = 6): string {
  if (!Number.isFinite(amount)) return decimals >= 9 ? "0.000" : "0.00";
  if (decimals >= 9) {
    const abs = Math.abs(amount);
    if (abs === 0) return "0.00";
    if (abs < 0.01) return amount.toFixed(4);
    if (abs < 10) return amount.toFixed(3);
    return amount.toFixed(2);
  }
  return amount.toFixed(2);
}

export const DEFAULT_DEVNET_RPC = "https://api.devnet.solana.com";
export const DEFAULT_MAINNET_RPC = "https://api.mainnet-beta.solana.com";
export const DEVNET_FAUCET_URL = "https://pm-amm-devnet.vercel.app/api/faucet";
export const REFERENCE_APP_URL = "https://pm-amm-devnet.vercel.app";

/** Current pm-AMM MarketAccount size in bytes (skips legacy devnet accounts). */
export const MARKET_ACCOUNT_SIZE = 443;

/** On-chain enforced limits from pm-AMM protocol. */
export const PROTOCOL_LIMITS = {
  MIN_MARKET_DURATION_SECS: 300,
  MIN_VAULT_COMMIT_SECS: 60,
  MIN_VAULT_COMMIT_USDC: 1,
  MAX_MARKET_NAME_BYTES: 64,
  MAX_LEG_NAME_BYTES: 32,
  MIN_INITIAL_PRICE_BPS: 100,
  MAX_INITIAL_PRICE_BPS: 9900,
  SWAP_FEE_BPS: 200,
} as const;

/**
 * Adds a clock-drift & block-confirmation buffer for near-minimum durations
 * (e.g. 300s -> 325s) because `@pm-amm/sdk` sets `endTs = floor(Date.now()/1000) + durationSecs`
 * client-side while the on-chain program checks `endTs - clock.unix_timestamp >= 300`.
 */
export function safeMarketDurationSecs(
  requestedSecs: number,
  clockSkewBufferSecs = 25,
): number {
  const floored = Math.floor(requestedSecs);
  const safeMin = PROTOCOL_LIMITS.MIN_MARKET_DURATION_SECS + clockSkewBufferSecs;
  return floored < safeMin ? safeMin : floored;
}

export interface ClusterConfig {
  cluster: SolanaCluster;
  rpcUrl: string;
  mainnetPythRpcUrl: string;
  programId: PublicKey;
  collateralMint: PublicKey;
  collateralSymbol: string;
  collateralDecimals: number;
  collateralKind: CollateralKind;
  isNativeSolCollateral: boolean;
  isMainnet: boolean;
}

export interface ClusterConfigInput {
  cluster?: string | null;
  rpcUrl?: string | null;
  mainnetPythRpcUrl?: string | null;
  programId?: string | null;
  collateralMint?: string | null;
  collateralKind?: CollateralKind | null;
}

export function normalizeCluster(value?: string | null): SolanaCluster {
  const v = (value ?? "").trim().toLowerCase();
  if (v === "mainnet" || v === "mainnet-beta") return "mainnet-beta";
  return "devnet";
}

export function resolveClusterConfig(input: ClusterConfigInput = {}): ClusterConfig {
  const cluster = normalizeCluster(input.cluster);
  const isMainnet = cluster === "mainnet-beta";
  const defaultRpc = isMainnet ? DEFAULT_MAINNET_RPC : DEFAULT_DEVNET_RPC;
  const requestedKind = input.collateralKind ? normalizeCollateralKind(input.collateralKind) : "usdc";
  const defaultMint = getCollateralMintForKind(requestedKind, cluster);

  const rpcUrl = (input.rpcUrl ?? "").trim() || defaultRpc;
  const mainnetPythRpcUrl = (input.mainnetPythRpcUrl ?? "").trim() || DEFAULT_MAINNET_RPC;
  const programIdStr = (input.programId ?? "").trim() || PM_AMM_PROGRAM_ID_STR;
  const mintStr = (input.collateralMint ?? "").trim() || defaultMint;
  const desc = getCollateralDescriptor(mintStr, cluster);

  return {
    cluster,
    rpcUrl,
    mainnetPythRpcUrl,
    programId: new PublicKey(programIdStr),
    collateralMint: new PublicKey(mintStr),
    collateralSymbol: desc.symbol,
    collateralDecimals: desc.decimals,
    collateralKind: desc.kind,
    isNativeSolCollateral: desc.isNativeSol,
    isMainnet,
  };
}

/**
 * Masks query strings / tokens in RPC URLs so OrbitFlare / Helius API keys
 * are never accidentally exposed in UI badges or logs.
 */
export function maskRpcUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const hasKeyParam = parsed.search.length > 0;
    const pathParts = parsed.pathname.split("/").filter(Boolean);
    const safePath =
      pathParts.length > 0 && pathParts[pathParts.length - 1].length > 16
        ? `/${pathParts.slice(0, -1).join("/")}/***`
        : parsed.pathname === "/"
          ? ""
          : parsed.pathname;
    return `${parsed.protocol}//${parsed.host}${safePath}${hasKeyParam ? "?***" : ""}`;
  } catch {
    return "custom-rpc";
  }
}

export function decodeUtf8Bytes(bytes: number[] | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
  // Trim trailing zero padding if any
  let end = arr.length;
  while (end > 0 && arr[end - 1] === 0) end--;
  return new TextDecoder().decode(arr.subarray(0, end)).trim();
}
