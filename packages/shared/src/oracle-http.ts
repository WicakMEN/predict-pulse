import {
  ORACLE_ASSET_LIST,
  type OracleFeedConfig,
  type PulseAssetSymbol,
} from "./oracle-feeds";
import type { OracleSourceFailure, OracleSourceName } from "./oracle-consensus";

export interface HttpOracleQuote {
  symbol: PulseAssetSymbol;
  source: OracleSourceName;
  price: number;
  timestamp: number;
  confidence?: number;
  meta?: string;
}

export interface HttpOracleBatchResult {
  quotes: Partial<Record<PulseAssetSymbol, HttpOracleQuote>>;
  failure?: OracleSourceFailure;
}

const DEFAULT_TIMEOUT_MS = 6000;

async function fetchJsonWithTimeout<T>(
  url: string,
  init: RequestInit = {},
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchJupiterV3Prices(
  feeds: OracleFeedConfig[] = ORACLE_ASSET_LIST,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<HttpOracleBatchResult> {
  const ids = feeds.map((f) => f.jupiterMint).join(",");
  const url = `https://lite-api.jup.ag/price/v3?ids=${encodeURIComponent(ids)}`;
  try {
    const data = await fetchJsonWithTimeout<
      Record<string, { usdPrice?: number; blockId?: number; liquidity?: number }>
    >(url, {}, timeoutMs);
    const now = Math.floor(Date.now() / 1000);
    const quotes: Partial<Record<PulseAssetSymbol, HttpOracleQuote>> = {};
    for (const feed of feeds) {
      const entry = data?.[feed.jupiterMint];
      if (entry && typeof entry.usdPrice === "number" && Number.isFinite(entry.usdPrice) && entry.usdPrice > 0) {
        quotes[feed.symbol] = {
          symbol: feed.symbol,
          source: "jupiter-v3",
          price: entry.usdPrice,
          timestamp: now,
          meta: entry.blockId ? `block:${entry.blockId}` : undefined,
        };
      }
    }
    return { quotes };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { quotes: {}, failure: { source: "jupiter-v3", reason } };
  }
}

export async function fetchDeFiLlamaPrices(
  feeds: OracleFeedConfig[] = ORACLE_ASSET_LIST,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<HttpOracleBatchResult> {
  const keys = feeds.map((f) => `coingecko:${f.coingeckoId}`).join(",");
  const url = `https://coins.llama.fi/prices/current/${keys}`;
  try {
    const data = await fetchJsonWithTimeout<{
      coins?: Record<string, { price?: number; timestamp?: number; confidence?: number }>;
    }>(url, {}, timeoutMs);
    const now = Math.floor(Date.now() / 1000);
    const quotes: Partial<Record<PulseAssetSymbol, HttpOracleQuote>> = {};
    for (const feed of feeds) {
      const entry = data?.coins?.[`coingecko:${feed.coingeckoId}`];
      if (entry && typeof entry.price === "number" && Number.isFinite(entry.price) && entry.price > 0) {
        quotes[feed.symbol] = {
          symbol: feed.symbol,
          source: "defillama",
          price: entry.price,
          timestamp: typeof entry.timestamp === "number" ? entry.timestamp : now,
          meta: typeof entry.confidence === "number" ? `conf:${entry.confidence}` : undefined,
        };
      }
    }
    return { quotes };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { quotes: {}, failure: { source: "defillama", reason } };
  }
}

export async function fetchCoinGeckoPrices(
  feeds: OracleFeedConfig[] = ORACLE_ASSET_LIST,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<HttpOracleBatchResult> {
  const ids = feeds.map((f) => f.coingeckoId).join(",");
  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(ids)}&vs_currencies=usd&include_last_updated_at=true`;
  try {
    const data = await fetchJsonWithTimeout<
      Record<string, { usd?: number; last_updated_at?: number }>
    >(url, {}, timeoutMs);
    const now = Math.floor(Date.now() / 1000);
    const quotes: Partial<Record<PulseAssetSymbol, HttpOracleQuote>> = {};
    for (const feed of feeds) {
      const entry = data?.[feed.coingeckoId];
      if (entry && typeof entry.usd === "number" && Number.isFinite(entry.usd) && entry.usd > 0) {
        quotes[feed.symbol] = {
          symbol: feed.symbol,
          source: "coingecko",
          price: entry.usd,
          timestamp: typeof entry.last_updated_at === "number" ? entry.last_updated_at : now,
        };
      }
    }
    return { quotes };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { quotes: {}, failure: { source: "coingecko", reason } };
  }
}

export async function fetchPythHermesPrices(
  feeds: OracleFeedConfig[] = ORACLE_ASSET_LIST,
  opts: { hermesUrl?: string; apiKey?: string; timeoutMs?: number } = {},
): Promise<HttpOracleBatchResult> {
  const baseUrl = (opts.hermesUrl ?? "https://hermes.pyth.network").replace(/\/+$/, "");
  const query = feeds.map((f) => `ids[]=${encodeURIComponent(f.pythFeedId)}`).join("&");
  const url = `${baseUrl}/v2/updates/price/latest?${query}`;
  const headers: Record<string, string> = {};
  if (opts.apiKey && opts.apiKey.trim()) {
    headers["Authorization"] = `Bearer ${opts.apiKey.trim()}`;
    headers["X-API-Key"] = opts.apiKey.trim();
  }
  try {
    const data = await fetchJsonWithTimeout<{
      parsed?: Array<{
        id: string;
        price?: { price: string; conf: string; expo: number; publish_time: number };
      }>;
    }>(url, { headers }, opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);

    const quotes: Partial<Record<PulseAssetSymbol, HttpOracleQuote>> = {};
    for (const item of data?.parsed ?? []) {
      const normId = item.id.toLowerCase().replace(/^0x/, "");
      const feed = feeds.find((f) => f.pythFeedId.toLowerCase().replace(/^0x/, "") === normId);
      if (!feed || !item.price) continue;
      const scale = Math.pow(10, item.price.expo);
      const price = Number(item.price.price) * scale;
      const conf = Number(item.price.conf) * scale;
      if (Number.isFinite(price) && price > 0) {
        quotes[feed.symbol] = {
          symbol: feed.symbol,
          source: "pyth-hermes",
          price,
          confidence: conf,
          timestamp: item.price.publish_time,
          meta: "hermes-vaa",
        };
      }
    }
    return { quotes };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { quotes: {}, failure: { source: "pyth-hermes", reason } };
  }
}
