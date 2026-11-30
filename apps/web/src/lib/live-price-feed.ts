import { useEffect, useState } from "react";
import {
  ORACLE_ASSET_LIST,
  ORACLE_FEEDS,
  fetchJupiterV3Prices,
  type OracleConsensusResult,
  type PulseAssetSymbol,
} from "@predict-pulse/shared";

export interface PriceTick {
  timeMs: number;
  price: number;
}

export type TickDirection = "up" | "down" | "flat";

export interface AssetLiveFeedState {
  ticks: PriceTick[];
  latestPrice: number | null;
  prevPrice: number | null;
  delta: number;
  deltaPct: number;
  direction: TickDirection;
  updatedAtMs: number;
}

const MAX_TICKS_PER_ASSET = 720;
const HISTORY_CACHE_TTL_MS = 60_000;
const FAST_POLL_INTERVAL_MS = 2_500;

const assetTicks = new Map<PulseAssetSymbol, PriceTick[]>();
const assetMeta = new Map<
  PulseAssetSymbol,
  { prevPrice: number | null; delta: number; deltaPct: number; direction: TickDirection; updatedAtMs: number }
>();
const historyFetchedAt = new Map<PulseAssetSymbol, number>();
const listeners = new Set<() => void>();

let activeSubscribers = 0;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let pollInFlight = false;

function notifySubscribers(): void {
  for (const listener of listeners) {
    listener();
  }
}

function appendPoint(
  asset: PulseAssetSymbol,
  timeMs: number,
  price: number,
  trackDelta: boolean,
): boolean {
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(timeMs)) return false;

  const existing = assetTicks.get(asset) ?? [];
  const last = existing[existing.length - 1];
  if (last && timeMs < last.timeMs) {
    return false;
  }

  let nextList: PriceTick[];
  if (last && timeMs - last.timeMs < 400) {
    if (Math.abs(last.price - price) < 1e-12) return false;
    nextList = [...existing.slice(0, -1), { timeMs, price }];
  } else {
    nextList = [...existing, { timeMs, price }].slice(-MAX_TICKS_PER_ASSET);
  }
  assetTicks.set(asset, nextList);

  if (trackDelta) {
    const prevKnown = last?.price ?? assetMeta.get(asset)?.prevPrice ?? null;
    if (prevKnown !== null && prevKnown > 0) {
      const diff = price - prevKnown;
      const pct = (diff / prevKnown) * 100;
      const threshold = Math.max(prevKnown * 1e-6, 1e-8);
      const direction: TickDirection =
        diff > threshold ? "up" : diff < -threshold ? "down" : "flat";
      const prevMeta = assetMeta.get(asset);
      assetMeta.set(asset, {
        prevPrice: prevKnown,
        delta: direction === "flat" && prevMeta ? prevMeta.delta : diff,
        deltaPct: direction === "flat" && prevMeta ? prevMeta.deltaPct : pct,
        direction: direction === "flat" && prevMeta ? prevMeta.direction : direction,
        updatedAtMs: timeMs,
      });
    } else {
      assetMeta.set(asset, {
        prevPrice: price,
        delta: 0,
        deltaPct: 0,
        direction: "flat",
        updatedAtMs: timeMs,
      });
    }
  }
  return true;
}

/**
 * Merges timestamped consensus snapshots or fast spot prices into the shared
 * client rolling price series so every chart shares smooth, synced live movement.
 */
export function ingestLiveAssetPrices(
  prices: Partial<Record<PulseAssetSymbol, number>>,
  atMs = Date.now(),
): void {
  let changed = false;
  for (const feed of ORACLE_ASSET_LIST) {
    const price = prices[feed.symbol];
    if (typeof price === "number" && Number.isFinite(price) && price > 0) {
      if (appendPoint(feed.symbol, atMs, price, true)) {
        changed = true;
      }
    }
  }
  if (changed) notifySubscribers();
}

export function ingestOracleConsensusMap(
  consensus: Record<PulseAssetSymbol, OracleConsensusResult> | null,
): void {
  if (!consensus) return;
  const flat: Partial<Record<PulseAssetSymbol, number>> = {};
  for (const feed of ORACLE_ASSET_LIST) {
    const p = consensus[feed.symbol]?.consensusPrice;
    if (typeof p === "number" && Number.isFinite(p) && p > 0) {
      flat[feed.symbol] = p;
    }
  }
  ingestLiveAssetPrices(flat);
}

/**
 * Backfills up to ~60 minutes of 1m historical spot points for `asset` without
 * clobbering newer 2.5s live ticks already accumulated in memory.
 */
export async function ensureAssetChartHistory(asset: PulseAssetSymbol): Promise<void> {
  const lastAt = historyFetchedAt.get(asset) ?? 0;
  if (Date.now() - lastAt < HISTORY_CACHE_TTL_MS) return;
  historyFetchedAt.set(asset, Date.now());

  const coin = `coingecko:${ORACLE_FEEDS[asset].coingeckoId}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(
      `https://coins.llama.fi/chart/${coin}?span=60&period=1m`,
      { signal: controller.signal },
    );
    if (!res.ok) return;
    const json = (await res.json()) as {
      coins?: Record<string, { prices?: Array<{ timestamp: number; price: number }> }>;
    };
    const raw = json.coins?.[coin]?.prices ?? [];
    const historical = raw
      .filter((pt) => Number.isFinite(pt.timestamp) && Number.isFinite(pt.price) && pt.price > 0)
      .map((pt) => ({
        timeMs: pt.timestamp > 1e12 ? pt.timestamp : pt.timestamp * 1000,
        price: pt.price,
      }));
    if (historical.length === 0) return;

    const current = assetTicks.get(asset) ?? [];
    const earliestCurrent = current[0]?.timeMs ?? Number.POSITIVE_INFINITY;
    const prefix = historical.filter((h) => h.timeMs < earliestCurrent - 500);
    const merged = [...prefix, ...current]
      .sort((a, b) => a.timeMs - b.timeMs)
      .slice(-MAX_TICKS_PER_ASSET);

    assetTicks.set(asset, merged);
    if (!assetMeta.has(asset) && merged.length >= 2) {
      const prev = merged[merged.length - 2].price;
      const latest = merged[merged.length - 1].price;
      const diff = latest - prev;
      assetMeta.set(asset, {
        prevPrice: prev,
        delta: diff,
        deltaPct: prev > 0 ? (diff / prev) * 100 : 0,
        direction: diff > 0 ? "up" : diff < 0 ? "down" : "flat",
        updatedAtMs: merged[merged.length - 1].timeMs,
      });
    }
    notifySubscribers();
  } catch {
    // Allow fast retry on next focus if transient network failure occurred
    historyFetchedAt.set(asset, Date.now() - HISTORY_CACHE_TTL_MS + 10_000);
  } finally {
    clearTimeout(timer);
  }
}

async function pollFastTicksOnce(): Promise<void> {
  if (pollInFlight) return;
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
  pollInFlight = true;
  try {
    const batch = await fetchJupiterV3Prices(ORACLE_ASSET_LIST, 3500);
    const flat: Partial<Record<PulseAssetSymbol, number>> = {};
    for (const feed of ORACLE_ASSET_LIST) {
      const q = batch.quotes[feed.symbol];
      if (q && Number.isFinite(q.price) && q.price > 0) {
        flat[feed.symbol] = q.price;
      }
    }
    ingestLiveAssetPrices(flat);
  } catch {
    // Keep last known prices silently on transient errors
  } finally {
    pollInFlight = false;
  }
}

function retainFastPoller(): () => void {
  activeSubscribers++;
  if (activeSubscribers === 1 && !pollTimer) {
    void pollFastTicksOnce();
    pollTimer = setInterval(() => {
      void pollFastTicksOnce();
    }, FAST_POLL_INTERVAL_MS);
  }
  return () => {
    activeSubscribers = Math.max(0, activeSubscribers - 1);
    if (activeSubscribers === 0 && pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  };
}

export function getAssetLiveSnapshot(
  asset: PulseAssetSymbol,
  fallbackSpot: number | null,
): AssetLiveFeedState {
  const ticks = assetTicks.get(asset) ?? [];
  const meta = assetMeta.get(asset);
  const lastTick = ticks[ticks.length - 1];
  const latestPrice = lastTick?.price ?? fallbackSpot ?? null;
  return {
    ticks,
    latestPrice,
    prevPrice: meta?.prevPrice ?? null,
    delta: meta?.delta ?? 0,
    deltaPct: meta?.deltaPct ?? 0,
    direction: meta?.direction ?? "flat",
    updatedAtMs: meta?.updatedAtMs ?? lastTick?.timeMs ?? 0,
  };
}

/** React hook providing live 2.5s spot updates + 1h history for a given asset. */
export function useAssetLiveFeed(
  asset: PulseAssetSymbol,
  fallbackSpot: number | null,
): AssetLiveFeedState {
  const [, setVersion] = useState(0);

  useEffect(() => {
    const onUpdate = () => setVersion((v) => v + 1);
    listeners.add(onUpdate);
    const release = retainFastPoller();
    void ensureAssetChartHistory(asset);
    return () => {
      listeners.delete(onUpdate);
      release();
    };
  }, [asset]);

  useEffect(() => {
    if (fallbackSpot !== null && fallbackSpot > 0) {
      const existing = assetTicks.get(asset) ?? [];
      if (existing.length === 0) {
        ingestLiveAssetPrices({ [asset]: fallbackSpot });
      }
    }
  }, [asset, fallbackSpot]);

  return getAssetLiveSnapshot(asset, fallbackSpot);
}

/** App-level hook syncing live fast ticks for hero cards and price strips. */
export function useLatestFastPrices(): Partial<Record<PulseAssetSymbol, number>> {
  const [snapshot, setSnapshot] = useState<Partial<Record<PulseAssetSymbol, number>>>({});

  useEffect(() => {
    const readMap = () => {
      const out: Partial<Record<PulseAssetSymbol, number>> = {};
      for (const feed of ORACLE_ASSET_LIST) {
        const ticks = assetTicks.get(feed.symbol);
        const last = ticks?.[ticks.length - 1];
        if (last) out[feed.symbol] = last.price;
      }
      setSnapshot(out);
    };
    listeners.add(readMap);
    const release = retainFastPoller();
    readMap();
    return () => {
      listeners.delete(readMap);
      release();
    };
  }, []);

  return snapshot;
}
