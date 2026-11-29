import { useEffect, useId, useState } from "react";
import { ORACLE_FEEDS, formatStrikeUsd, type PulseAssetSymbol } from "@predict-pulse/shared";
import { buildSparklineGeometry, type SparklineGeometry } from "../lib/sparkline-math";

export { buildSparklineGeometry, type SparklineGeometry };

interface LivePriceSparklineProps {
  asset: PulseAssetSymbol;
  strike: number;
  spotPrice: number | null;
  winningSideNow: "yes" | "no" | null;
  height?: number;
}

const CHART_CACHE_TTL_MS = 90_000;
const chartHistoryCache = new Map<PulseAssetSymbol, { atMs: number; prices: number[] }>();

async function fetchRecentAssetSeries(asset: PulseAssetSymbol): Promise<number[]> {
  const cached = chartHistoryCache.get(asset);
  if (cached && Date.now() - cached.atMs < CHART_CACHE_TTL_MS) {
    return cached.prices;
  }

  const coin = `coingecko:${ORACLE_FEEDS[asset].coingeckoId}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(
      `https://coins.llama.fi/chart/${coin}?span=14&period=5m`,
      { signal: controller.signal },
    );
    if (!res.ok) return cached?.prices ?? [];
    const json = (await res.json()) as {
      coins?: Record<string, { prices?: Array<{ timestamp: number; price: number }> }>;
    };
    const raw = json.coins?.[coin]?.prices ?? [];
    const clean = raw
      .map((p) => p.price)
      .filter((n) => Number.isFinite(n) && n > 0)
      .slice(-18);
    if (clean.length > 0) {
      chartHistoryCache.set(asset, { atMs: Date.now(), prices: clean });
    }
    return clean;
  } catch {
    return cached?.prices ?? [];
  } finally {
    clearTimeout(timer);
  }
}

export function LivePriceSparkline({
  asset,
  strike,
  spotPrice,
  winningSideNow,
  height = 76,
}: LivePriceSparklineProps) {
  const [series, setSeries] = useState<number[]>([]);
  const gradId = useId();

  useEffect(() => {
    let cancelled = false;
    void fetchRecentAssetSeries(asset).then((pts) => {
      if (!cancelled && pts.length > 0) {
        setSeries(pts);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [asset]);

  const points =
    spotPrice && spotPrice > 0
      ? [...(series.length > 0 ? series : [spotPrice * 0.999, spotPrice]), spotPrice]
      : series;
  const geom = buildSparklineGeometry(points, strike, 320, height);
  const isWinningYes = winningSideNow !== "no";
  const strokeColor = isWinningYes ? "#34d399" : "#fb7185";

  return (
    <div className="relative overflow-hidden rounded-xl border border-white/[0.07] bg-zinc-950/75 px-2.5 py-2">
      <div className="mb-1 flex items-center justify-between text-[10px]">
        <span className="font-mono text-zinc-400">{asset}/USD • 1h trend</span>
        <span className="font-mono text-amber-300/90">
          Target {formatStrikeUsd(asset, strike)}
        </span>
      </div>
      <svg
        viewBox={`0 0 320 ${height}`}
        className="w-full overflow-visible"
        style={{ height }}
        role="img"
        aria-label={`${asset} price trend relative to target ${strike}`}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity="0.24" />
            <stop offset="100%" stopColor={strokeColor} stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {/* Target Strike Dashed Line */}
        <line
          x1={0}
          y1={geom.strikeY}
          x2={320}
          y2={geom.strikeY}
          stroke="#f59e0b"
          strokeOpacity="0.6"
          strokeWidth="1.25"
          strokeDasharray="4 4"
        />

        {/* Shaded Area & Live Price Curve */}
        <path d={geom.areaPath} fill={`url(#${gradId})`} />
        <path
          d={geom.linePath}
          fill="none"
          stroke={strokeColor}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Pulsing Live Spot Beacon */}
        <circle
          cx={geom.lastX}
          cy={geom.lastY}
          r="5"
          fill={strokeColor}
          fillOpacity="0.28"
        />
        <circle cx={geom.lastX} cy={geom.lastY} r="2.75" fill={strokeColor} />
      </svg>
    </div>
  );
}
