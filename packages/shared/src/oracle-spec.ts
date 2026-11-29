import { capitalPhi } from "@pm-amm/sdk";
import { PROTOCOL_LIMITS } from "./config";
import { ORACLE_FEEDS, isSupportedAsset, type PulseAssetSymbol } from "./oracle-feeds";

export type OracleOperator = ">=" | "<=" | ">" | "<";

export interface OracleMarketSpec {
  asset: PulseAssetSymbol;
  operator: OracleOperator;
  strike: number;
  windowLabel: string;
  targetEndTs: number;
  canonicalName: string;
  isCanonicalPulse: boolean;
}

export function formatDurationLabel(durationSecs: number): string {
  if (durationSecs < 3600) {
    const mins = Math.max(1, Math.round(durationSecs / 60));
    return `${mins}m`;
  }
  if (durationSecs < 86400) {
    const hrs = Math.round(durationSecs / 3600);
    return `${hrs}h`;
  }
  const days = Math.round(durationSecs / 86400);
  return `${days}d`;
}

export function roundStrikeForAsset(asset: PulseAssetSymbol, price: number): number {
  const feed = ORACLE_FEEDS[asset];
  const step = feed.strikeStep;
  const rounded = Math.round(price / step) * step;
  return Number(rounded.toFixed(feed.priceDecimals));
}

export function formatStrikePrice(asset: PulseAssetSymbol, strike: number): string {
  const feed = ORACLE_FEEDS[asset];
  const minDec = feed.priceDecimals;
  const maxDec = Math.max(minDec, 6);
  const fixed = strike.toFixed(maxDec);
  const [intPart, fracPart = ""] = fixed.split(".");
  let trimmedFrac = fracPart.replace(/0+$/, "");
  if (trimmedFrac.length < minDec) {
    trimmedFrac = fracPart.slice(0, minDec);
  }
  return trimmedFrac.length > 0 ? `${intPart}.${trimmedFrac}` : intPart;
}

export function formatStrikeUsd(asset: PulseAssetSymbol, strike: number): string {
  if (!Number.isFinite(strike) || strike <= 0) return "$—";
  const feed = ORACLE_FEEDS[asset];
  const minDec = feed.priceDecimals;
  const maxDec = Math.max(minDec, 6);
  return `$${strike.toLocaleString("en-US", {
    minimumFractionDigits: minDec,
    maximumFractionDigits: maxDec,
  })}`;
}

/**
 * Encodes an oracle-resolvable micro-market rule deterministically inside the
 * on-chain 1..64 byte `MarketAccount.name` field so ANY verifier can check
 * the strike, asset, comparison operator, and timestamp directly from chain state.
 *
 * Example: `PULSE SOL >= $70.50 @ 15m [1795879000]` (37 bytes)
 */
export function formatPulseMarketName(params: {
  asset: PulseAssetSymbol;
  operator: OracleOperator;
  strike: number;
  durationSecs: number;
  endTs?: number;
}): string {
  const { asset, operator, strike, durationSecs, endTs } = params;
  if (!Number.isFinite(strike) || strike <= 0) {
    throw new Error(`Invalid strike price: ${strike}`);
  }
  const windowLabel = formatDurationLabel(durationSecs);
  const strikeStr = formatStrikePrice(asset, strike);
  if (Number(strikeStr) <= 0) {
    throw new Error(`Strike price too small to encode: ${strike}`);
  }
  const tsSuffix = endTs && Number.isFinite(endTs) ? ` [${Math.floor(endTs)}]` : "";
  const candidate = `PULSE ${asset} ${operator} $${strikeStr} @ ${windowLabel}${tsSuffix}`;
  const byteLen = new TextEncoder().encode(candidate).length;
  if (byteLen <= PROTOCOL_LIMITS.MAX_MARKET_NAME_BYTES) {
    return candidate;
  }
  // Fallback compact without window label if needed
  const compact = `PULSE ${asset} ${operator} $${strikeStr}${tsSuffix}`;
  const compactBytes = new TextEncoder().encode(compact).length;
  if (compactBytes <= PROTOCOL_LIMITS.MAX_MARKET_NAME_BYTES) {
    return compact;
  }
  throw new Error(
    `Encoded market name exceeds ${PROTOCOL_LIMITS.MAX_MARKET_NAME_BYTES} bytes (${compactBytes}): "${compact}"`,
  );
}

/**
 * Parses an on-chain market name into an OracleMarketSpec if it encodes a supported
 * asset price predicate. Returns `null` for non-oracle markets (e.g. generic devnet tests).
 */
export function parseOracleMarketName(
  rawName: string,
  onChainEndTs: number,
): OracleMarketSpec | null {
  const name = rawName.trim();
  if (!name) return null;

  // Canonical format: PULSE SOL >= $70.50 @ 15m [1795879000]
  const canonicalRe =
    /^PULSE\s+(SOL|BTC|ETH|JUP)\s+(>=|<=|>|<)\s+\$?([0-9][0-9,]*(?:\.[0-9]+)?)(?:\s+@\s+([0-9]+[mhd]))?(?:\s+\[(\d{9,12})\])?$/i;
  const m1 = name.match(canonicalRe);
  if (m1) {
    const assetUpper = m1[1].toUpperCase();
    if (!isSupportedAsset(assetUpper)) return null;
    const operator = m1[2] as OracleOperator;
    const strike = Number(m1[3].replace(/,/g, ""));
    if (!Number.isFinite(strike) || strike <= 0) return null;
    const windowLabel = m1[4] ?? "custom";
    const targetEndTs = m1[5] ? Number(m1[5]) : onChainEndTs;
    return {
      asset: assetUpper,
      operator,
      strike,
      windowLabel,
      targetEndTs,
      canonicalName: name,
      isCanonicalPulse: true,
    };
  }

  // Natural format support: e.g. "SOL/USD >= $84.80", "SOL-USD >= $70", "Will BTC > $60,000?", "AC SOL>70.25", "BTC>=64k 11/17"
  const naturalRe =
    /\b(SOL|BTC|ETH|JUP)(?:[\/-]USD[CT]?)?\s*(>=|<=|>|<)\s*\$?([0-9][0-9,]*(?:\.[0-9]+)?)([kK])?(?![a-zA-Z0-9%])/i;
  const m2 = name.match(naturalRe);
  if (m2) {
    const assetUpper = m2[1].toUpperCase();
    if (!isSupportedAsset(assetUpper)) return null;
    const operator = m2[2] as OracleOperator;
    const baseNum = Number(m2[3].replace(/,/g, ""));
    const multiplier = m2[4] ? 1000 : 1;
    const strike = baseNum * multiplier;
    if (!Number.isFinite(strike) || strike <= 0) return null;
    return {
      asset: assetUpper,
      operator,
      strike,
      windowLabel: "spot",
      targetEndTs: onChainEndTs,
      canonicalName: name,
      isCanonicalPulse: false,
    };
  }

  // English natural format support: e.g.
  // "Will SOL close above $322 on Nov 29, 2026?"
  // "SOL above $70 at 2026-11-30 12:00 UTC? (CoinGecko)"
  // "Will BTC close above $100k on Dec 31, 2026?"
  // "PriceCall: ETH below 1800 @ 2026-11-25T03:50:09Z"
  const englishRe =
    /\b(SOL|BTC|ETH|JUP)(?:[\/-]USD[CT]?)?\b(?:\s+(?:price|will))?(?:\s+(?:be|close|closes|trade|trades|finish|settle|stay))?\s+(at\s+or\s+above|at\s+or\s+below|above|over|below|under)\s+\$?([0-9][0-9,]*(?:\.[0-9]+)?)([kK])?(?![a-zA-Z0-9%])/i;
  const m3 = name.match(englishRe);
  if (m3) {
    const assetUpper = m3[1].toUpperCase();
    if (!isSupportedAsset(assetUpper)) return null;
    const phrase = m3[2].toLowerCase().replace(/\s+/g, " ");
    const operator: OracleOperator =
      phrase === "at or above"
        ? ">="
        : phrase === "at or below"
          ? "<="
          : phrase === "above" || phrase === "over"
            ? ">"
            : "<";
    const baseNum = Number(m3[3].replace(/,/g, ""));
    const multiplier = m3[4] ? 1000 : 1;
    const strike = baseNum * multiplier;
    if (!Number.isFinite(strike) || strike <= 0) return null;
    return {
      asset: assetUpper,
      operator,
      strike,
      windowLabel: "spot",
      targetEndTs: onChainEndTs,
      canonicalName: name,
      isCanonicalPulse: false,
    };
  }

  return null;
}

export function evaluateOracleOutcome(
  spec: Pick<OracleMarketSpec, "operator" | "strike">,
  observedPrice: number,
): "yes" | "no" {
  if (!Number.isFinite(observedPrice) || observedPrice <= 0) {
    throw new Error(`Invalid observed oracle price: ${observedPrice}`);
  }
  switch (spec.operator) {
    case ">=":
      return observedPrice >= spec.strike ? "yes" : "no";
    case ">":
      return observedPrice > spec.strike ? "yes" : "no";
    case "<=":
      return observedPrice <= spec.strike ? "yes" : "no";
    case "<":
      return observedPrice < spec.strike ? "yes" : "no";
  }
}

/**
 * Computes Black-Scholes binary digital option implied YES probability in bps [100..9900]
 * using the Gaussian CDF `capitalPhi` from `@pm-amm/sdk/math`!
 * Bridges perp spot/volatility directly to pm-AMM initial seed price.
 */
export function computeDigitalOptionBps(params: {
  spot: number;
  strike: number;
  operator: OracleOperator;
  durationSecs: number;
  annualVol: number;
}): number {
  const { spot, strike, operator, durationSecs, annualVol } = params;
  if (spot <= 0 || strike <= 0 || durationSecs <= 0 || annualVol <= 0) {
    return 5000;
  }
  const yearSecs = 365 * 86400;
  const tYears = Math.max(durationSecs, 60) / yearSecs;
  const volSqrtT = annualVol * Math.sqrt(tYears);
  // Risk-neutral log-moneyness d2 (r = 0 for short crypto binary options)
  const d2 = (Math.log(spot / strike) - 0.5 * annualVol * annualVol * tYears) / volSqrtT;
  const probAbove = capitalPhi(d2);
  const probYes = operator === ">=" || operator === ">" ? probAbove : 1 - probAbove;
  const bps = Math.round(probYes * 10000);
  return Math.max(
    PROTOCOL_LIMITS.MIN_INITIAL_PRICE_BPS,
    Math.min(PROTOCOL_LIMITS.MAX_INITIAL_PRICE_BPS, bps),
  );
}
