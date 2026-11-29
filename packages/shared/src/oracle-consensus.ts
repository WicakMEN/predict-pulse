import type { PulseAssetSymbol } from "./oracle-feeds";

export type OracleSourceName =
  | "pyth-onchain-devnet"
  | "pyth-onchain-mainnet"
  | "pyth-hermes"
  | "jupiter-v3"
  | "defillama"
  | "coingecko";

export interface OracleSourceQuote {
  source: OracleSourceName;
  price: number;
  /** Unix timestamp in seconds when the upstream source published this price. */
  timestamp: number;
  /** Age in seconds relative to consensus evaluation time. */
  ageSecs: number;
  /** True when ageSecs exceeds maxAgeSecs (excluded from consensus median). */
  stale: boolean;
  /** Optional confidence interval in USD (e.g., Pyth conf). */
  confidence?: number;
  /** Optional verification level for Pyth PriceUpdateV2 accounts. */
  verificationLevel?: "full" | "partial";
  /** Optional metadata label (e.g. account pubkey or feed note). */
  meta?: string;
}

export interface OracleSourceFailure {
  source: OracleSourceName;
  reason: string;
}

export interface OracleConsensusResult {
  symbol: PulseAssetSymbol;
  consensusPrice: number;
  medianPrice: number;
  minPrice: number;
  maxPrice: number;
  spreadPct: number;
  activeSources: OracleSourceQuote[];
  staleSources: OracleSourceQuote[];
  failedSources: OracleSourceFailure[];
  quorumMet: boolean;
  disagreement: boolean;
  reason: string | null;
  maxAgeSecs: number;
  minSources: number;
  maxSpreadPct: number;
  computedAt: number;
  proofHash: string;
}

export interface ComputeConsensusInput {
  symbol: PulseAssetSymbol;
  quotes: Array<{
    source: OracleSourceName;
    price: number;
    timestamp: number;
    confidence?: number;
    verificationLevel?: "full" | "partial";
    meta?: string;
  }>;
  failedSources?: OracleSourceFailure[];
  now?: number;
  maxAgeSecs?: number;
  minSources?: number;
  maxSpreadPct?: number;
}

export function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Synchronous deterministic 128-bit digest (dual FNV-1a) safe in both Node and browser
 * without requiring node:crypto. Backends can also compute SHA-256 for archival logs.
 */
export function deterministicProofDigest(payload: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < payload.length; i++) {
    const code = payload.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= (code + i) & 0xff;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  const p1 = h1.toString(16).padStart(8, "0");
  const p2 = h2.toString(16).padStart(8, "0");
  const mix = ((h1 ^ (h2 >>> 1)) >>> 0).toString(16).padStart(8, "0");
  const mix2 = ((h2 ^ (h1 << 3)) >>> 0).toString(16).padStart(8, "0");
  return `0x${p1}${p2}${mix}${mix2}`;
}

export function computeOracleConsensus(input: ComputeConsensusInput): OracleConsensusResult {
  const now = input.now ?? Math.floor(Date.now() / 1000);
  const maxAgeSecs = input.maxAgeSecs ?? 300;
  const minSources = input.minSources ?? 2;
  const maxSpreadPct = input.maxSpreadPct ?? 3.5;
  const failedSources: OracleSourceFailure[] = [...(input.failedSources ?? [])];

  const activeSources: OracleSourceQuote[] = [];
  const staleSources: OracleSourceQuote[] = [];

  for (const q of input.quotes) {
    if (!Number.isFinite(q.price) || q.price <= 0) {
      failedSources.push({ source: q.source, reason: `invalid price (${q.price})` });
      continue;
    }
    if (!Number.isFinite(q.timestamp) || q.timestamp <= 0) {
      failedSources.push({ source: q.source, reason: `invalid or missing timestamp (${q.timestamp})` });
      continue;
    }
    const ts = Math.floor(q.timestamp);
    if (ts - now > 300) {
      failedSources.push({
        source: q.source,
        reason: `timestamp too far in future (${ts - now}s ahead)`,
      });
      continue;
    }
    const ageSecs = Math.max(0, now - ts);
    const stale = ageSecs > maxAgeSecs;
    const enriched: OracleSourceQuote = {
      source: q.source,
      price: q.price,
      timestamp: ts,
      ageSecs,
      stale,
      confidence: q.confidence,
      verificationLevel: q.verificationLevel,
      meta: q.meta,
    };
    if (stale) {
      staleSources.push(enriched);
    } else {
      activeSources.push(enriched);
    }
  }

  let medianPrice = 0;
  let minPrice = 0;
  let maxPrice = 0;
  let spreadPct = 0;
  let disagreement = false;
  let quorumMet = false;
  let reason: string | null = null;

  if (activeSources.length > 0) {
    const prices = activeSources.map((s) => s.price);
    medianPrice = computeMedian(prices);
    minPrice = Math.min(...prices);
    maxPrice = Math.max(...prices);
    spreadPct = medianPrice > 0 ? ((maxPrice - minPrice) / medianPrice) * 100 : 0;
    disagreement = spreadPct > maxSpreadPct;

    if (activeSources.length < minSources) {
      reason = `Insufficient fresh sources (${activeSources.length}/${minSources} required)`;
    } else if (disagreement) {
      reason = `Oracle spread ${spreadPct.toFixed(2)}% exceeds ${maxSpreadPct.toFixed(2)}% limit`;
    } else {
      quorumMet = true;
    }
  } else {
    reason =
      staleSources.length > 0
        ? `All ${staleSources.length} oracle sources exceeded max age (${maxAgeSecs}s)`
        : "No oracle sources returned valid prices";
  }

  const canonical = JSON.stringify({
    symbol: input.symbol,
    computedAt: now,
    consensusPrice: Number(medianPrice.toFixed(8)),
    sources: activeSources.map((s) => ({
      source: s.source,
      price: Number(s.price.toFixed(8)),
      timestamp: s.timestamp,
    })),
  });

  return {
    symbol: input.symbol,
    consensusPrice: medianPrice,
    medianPrice,
    minPrice,
    maxPrice,
    spreadPct,
    activeSources,
    staleSources,
    failedSources,
    quorumMet,
    disagreement,
    reason,
    maxAgeSecs,
    minSources,
    maxSpreadPct,
    computedAt: now,
    proofHash: deterministicProofDigest(canonical),
  };
}
