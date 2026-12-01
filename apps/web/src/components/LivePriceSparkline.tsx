import { memo, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ORACLE_FEEDS,
  evaluateOracleOutcome,
  formatStrikeUsd,
  type OracleOperator,
  type PulseAssetSymbol,
} from "@predict-pulse/shared";
import {
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Target,
  TrendingDown,
  TrendingUp,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { getAssetLiveSnapshot, useAssetLiveFeed } from "../lib/live-price-feed";
import {
  buildInteractiveChartGeometry,
  buildSparklineGeometry,
  type ChartCoordPoint,
  type ChartEntryMarkerInput,
  type ChartPlottedMarker,
  type ChartTimeframe,
  type SparklineGeometry,
} from "../lib/sparkline-math";
import type { AccountActivityItem, WalletTradeRecord } from "../lib/wallet-history";

export { buildInteractiveChartGeometry, buildSparklineGeometry, type SparklineGeometry };

export interface LivePriceSparklineProps {
  asset: PulseAssetSymbol;
  strike: number;
  operator?: OracleOperator;
  spotPrice: number | null;
  winningSideNow: "yes" | "no" | null;
  height?: number;
  marketPda?: string;
  collateralSymbol?: string;
  defaultTimeframe?: ChartTimeframe;
  userHolding?: { yesBalance: number; noBalance: number } | null;
  userTrades?: WalletTradeRecord[];
  activePositions?: AccountActivityItem[];
  onSelectMarketPda?: (marketPda: string) => void;
  onClaimMarketPda?: (marketPda: string) => void;
}

const TIMEFRAMES: ChartTimeframe[] = ["1m", "5m", "15m", "1h", "ALL"];

function formatTickPrice(asset: PulseAssetSymbol, value: number): string {
  const decimals = Math.min(4, Math.max(2, ORACLE_FEEDS[asset].priceDecimals));
  return `$${value.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

function formatClockTime(timeMs: number): string {
  return new Date(timeMs).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

function formatShortTime(timeMs: number): string {
  return new Date(timeMs).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export const LivePriceSparkline = memo(function LivePriceSparkline({
  asset,
  strike,
  operator = ">=",
  spotPrice,
  winningSideNow,
  height = 148,
  marketPda,
  collateralSymbol = "mUSDC",
  defaultTimeframe = "15m",
  userHolding,
  userTrades = [],
  activePositions = [],
  onSelectMarketPda,
  onClaimMarketPda,
}: LivePriceSparklineProps) {
  const feed = useAssetLiveFeed(asset, spotPrice);
  const [timeframe, setTimeframe] = useState<ChartTimeframe>(defaultTimeframe);
  const [zoomScale, setZoomScale] = useState<number>(1);
  const [panPct, setPanPct] = useState<number>(0);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [hoveredMarker, setHoveredMarker] = useState<ChartPlottedMarker | null>(null);
  const dragRef = useRef<{ startX: number; startPan: number; moved: boolean } | null>(null);
  const scrubRafRef = useRef<number>(0);

  useEffect(
    () => () => {
      if (scrubRafRef.current) window.cancelAnimationFrame(scrubRafRef.current);
    },
    [],
  );

  const aboveClipId = useId();
  const belowClipId = useId();
  const yesGradId = useId();
  const noGradId = useId();

  const svgWidth = 480;
  const svgHeight = Math.max(132, height);
  const isBullishYes = operator === ">=" || operator === ">";

  const livePrice = feed.latestPrice ?? spotPrice;
  const effectiveWinner: "yes" | "no" =
    livePrice !== null && livePrice > 0
      ? evaluateOracleOutcome({ operator, strike }, livePrice)
      : winningSideNow === "no"
        ? "no"
        : "yes";

  const isAboveStrike = livePrice !== null ? livePrice >= strike : isBullishYes;
  const diffFromStrike = livePrice !== null ? livePrice - strike : 0;
  const diffPctFromStrike =
    livePrice !== null && strike > 0 ? (diffFromStrike / strike) * 100 : 0;

  const marketMarkers = useMemo<ChartEntryMarkerInput[]>(() => {
    const filtered = marketPda
      ? userTrades.filter(
          (t) => t.marketPda === marketPda && (t.action === "bet_yes" || t.action === "bet_no"),
        )
      : [];
    return filtered.slice(0, 12).map((t) => ({
      id: t.id,
      timeMs: t.timestampMs,
      price: t.entryPriceUsd,
      side: t.action === "bet_yes" ? "yes" : "no",
      stakeUsdc: t.stakeUsdc,
    }));
  }, [userTrades, marketPda]);

  const geom = useMemo(
    () =>
      buildInteractiveChartGeometry({
        rawPoints: feed.ticks,
        strike,
        timeframe,
        zoomScale,
        panPct,
        width: svgWidth,
        height: svgHeight,
        markers: marketMarkers,
      }),
    [feed.ticks, strike, timeframe, zoomScale, panPct, svgHeight, marketMarkers],
  );

  const aboveColor = isBullishYes ? "#10b981" : "#fb7185";
  const belowColor = isBullishYes ? "#fb7185" : "#10b981";
  const liveStrokeColor = effectiveWinner === "yes" ? "#10b981" : "#fb7185";

  const hoveredPoint: ChartCoordPoint | null =
    hoverIdx !== null && geom.coords[hoverIdx] ? geom.coords[hoverIdx] : null;
  const displayPoint = hoveredPoint ?? geom.coords[geom.coords.length - 1] ?? null;

  const heldYes = userHolding?.yesBalance ?? 0;
  const heldNo = userHolding?.noBalance ?? 0;
  const hasMarketPosition = heldYes >= 0.001 || heldNo >= 0.001;
  const userStakeOnMarket = useMemo(
    () =>
      marketPda
        ? userTrades
            .filter(
              (t) =>
                t.marketPda === marketPda &&
                (t.action === "bet_yes" || t.action === "bet_no"),
            )
            .reduce((acc, t) => acc + t.stakeUsdc, 0)
        : 0,
    [userTrades, marketPda],
  );

  const userWinningTokensNow =
    effectiveWinner === "yes" ? heldYes : heldNo;
  const userIsWinningMarketNow =
    hasMarketPosition &&
    ((effectiveWinner === "yes" && heldYes >= 0.001) ||
      (effectiveWinner === "no" && heldNo >= 0.001));

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const svgEl = e.currentTarget;
    const clientX = e.clientX;
    const buttons = e.buttons;
    if (scrubRafRef.current) return;

    scrubRafRef.current = window.requestAnimationFrame(() => {
      scrubRafRef.current = 0;
      const rect = svgEl.getBoundingClientRect();
      if (rect.width <= 0 || geom.coords.length === 0) return;

      if (dragRef.current && buttons === 1) {
        const dx = clientX - dragRef.current.startX;
        if (Math.abs(dx) > 4) {
          dragRef.current.moved = true;
          const panShift = (dx / rect.width) * 0.8;
          setPanPct(Math.min(1, Math.max(0, dragRef.current.startPan + panShift)));
        }
        return;
      }

      const relX = ((clientX - rect.left) / rect.width) * svgWidth;
      let bestIdx = 0;
      let bestDist = Number.POSITIVE_INFINITY;
      for (let i = 0; i < geom.coords.length; i++) {
        const d = Math.abs(geom.coords[i].x - relX);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      setHoverIdx((prev) => (prev === bestIdx ? prev : bestIdx));
    });
  };

  const handleZoomIn = () => {
    setZoomScale((z) => Math.min(8, Number((z * 1.5).toFixed(2))));
  };

  const handleZoomOut = () => {
    setZoomScale((z) => {
      const next = Math.max(1, Number((z / 1.5).toFixed(2)));
      if (next <= 1.05) setPanPct(0);
      return next;
    });
  };

  const handleResetView = () => {
    setTimeframe("15m");
    setZoomScale(1);
    setPanPct(0);
  };

  const isZoomedOrPanned = zoomScale > 1.05 || panPct > 0.01 || timeframe !== defaultTimeframe;
  const visiblePositions = activePositions.slice(0, 5);
  const pinnedEarlierMarkers = geom.markers.filter((m) => m.pinnedToLeftEdge);

  return (
    <div className="relative overflow-hidden rounded-xl border border-white/[0.08] bg-zinc-950/85 p-3">
      {/* Row 1: Live Spot Price + Animated Up/Down Delta + Higher/Lower vs Target Badge */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300 ring-1 ring-emerald-400/25">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
            LIVE {asset}/USD
          </span>

          {livePrice !== null && (
            <span className="font-mono text-sm font-extrabold text-white tabular-nums">
              {formatTickPrice(asset, livePrice)}
            </span>
          )}

          {feed.direction !== "flat" && Math.abs(feed.delta) > 0 && (
            <span
              key={feed.updatedAtMs}
              className={`pp-tick-pop inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums ${
                feed.direction === "up"
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "bg-rose-500/20 text-rose-300"
              }`}
            >
              {feed.direction === "up" ? (
                <TrendingUp className="h-3 w-3" />
              ) : (
                <TrendingDown className="h-3 w-3" />
              )}
              {feed.delta >= 0 ? "+" : "-"}
              {formatTickPrice(asset, Math.abs(feed.delta))}
            </span>
          )}
        </div>

        {/* Clear Higher/Lower vs Target status */}
        <div
          className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums ring-1 ${
            effectiveWinner === "yes"
              ? "bg-emerald-500/15 text-emerald-300 ring-emerald-400/30"
              : "bg-rose-500/15 text-rose-300 ring-rose-400/30"
          }`}
        >
          <span>
            {isAboveStrike ? "▲" : "▼"} {diffFromStrike >= 0 ? "+" : ""}
            {diffFromStrike.toFixed(ORACLE_FEEDS[asset].priceDecimals)} ({diffPctFromStrike >= 0 ? "+" : ""}
            {diffPctFromStrike.toFixed(2)}%) vs Target
          </span>
          <span className="text-zinc-500">•</span>
          <span>{effectiveWinner === "yes" ? "YES Leading" : "NO Leading"}</span>
        </div>
      </div>

      {/* Row 2: Zoom Timeframes + +/- Zoom + Pan Controls */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[10px]">
        <div className="flex flex-wrap items-center gap-1">
          {TIMEFRAMES.map((tf) => (
            <button
              key={tf}
              type="button"
              onClick={() => {
                setTimeframe(tf);
                setPanPct(0);
              }}
              className={`rounded-md px-2 py-0.5 font-mono font-semibold transition-all ${
                timeframe === tf
                  ? "bg-emerald-500 text-slate-950 shadow-sm"
                  : "bg-zinc-900 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
              }`}
            >
              {tf}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1">
          {zoomScale > 1.05 && (
            <>
              <button
                type="button"
                onClick={() => setPanPct((p) => Math.min(1, p + 0.2))}
                className="rounded-md border border-white/[0.08] bg-zinc-900 p-1 text-zinc-300 hover:bg-zinc-800 hover:text-white"
                title="Pan chart left (earlier history)"
              >
                <ChevronLeft className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => setPanPct((p) => Math.max(0, p - 0.2))}
                className="rounded-md border border-white/[0.08] bg-zinc-900 p-1 text-zinc-300 hover:bg-zinc-800 hover:text-white"
                title="Pan chart right (latest live spot)"
              >
                <ChevronRight className="h-3 w-3" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={handleZoomOut}
            disabled={zoomScale <= 1}
            className="rounded-md border border-white/[0.08] bg-zinc-900 p-1 text-zinc-300 hover:bg-zinc-800 hover:text-white disabled:opacity-40"
            title="Zoom Out (-)"
            aria-label="Zoom out chart"
          >
            <ZoomOut className="h-3 w-3" />
          </button>
          <span className="min-w-[34px] text-center font-mono text-[10px] text-zinc-300 tabular-nums">
            {zoomScale.toFixed(1)}x
          </span>
          <button
            type="button"
            onClick={handleZoomIn}
            disabled={zoomScale >= 8}
            className="rounded-md border border-white/[0.08] bg-zinc-900 p-1 text-zinc-300 hover:bg-zinc-800 hover:text-white disabled:opacity-40"
            title="Zoom In (+) or double-click chart"
            aria-label="Zoom in chart"
          >
            <ZoomIn className="h-3 w-3" />
          </button>
          {isZoomedOrPanned && (
            <button
              type="button"
              onClick={handleResetView}
              className="inline-flex items-center gap-0.5 rounded-md border border-white/[0.08] bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:bg-zinc-800 hover:text-white"
              title="Reset Zoom"
            >
              <RotateCcw className="h-2.5 w-2.5" />
            </button>
          )}
        </div>
      </div>

      {/* Interactive Dual-Color SVG Chart */}
      <div className="relative select-none">
        {hoveredPoint && (
          <div className="pointer-events-none absolute left-2 top-1 z-10 rounded-lg border border-white/[0.12] bg-zinc-900/95 px-2.5 py-1 text-[10px] shadow-lg backdrop-blur-sm">
            <span className="font-mono text-zinc-400">
              {formatClockTime(hoveredPoint.timeMs)}
            </span>
            <span className="mx-1.5 text-zinc-600">•</span>
            <span className="font-mono font-bold text-white">
              {formatTickPrice(asset, hoveredPoint.price)}
            </span>
            <span
              className={`ml-1.5 font-mono font-semibold ${
                hoveredPoint.price >= strike ? "text-emerald-300" : "text-rose-300"
              }`}
            >
              ({hoveredPoint.price >= strike ? "+" : ""}
              {(hoveredPoint.price - strike).toFixed(ORACLE_FEEDS[asset].priceDecimals)})
            </span>
          </div>
        )}

        {hoveredMarker && (
          <div className="pointer-events-none absolute right-20 top-1 z-10 rounded-lg border border-cyan-400/35 bg-zinc-900/95 px-2.5 py-1 text-[10px] shadow-lg">
            <span
              className={`font-bold ${
                hoveredMarker.side === "yes" ? "text-emerald-300" : "text-rose-300"
              }`}
            >
              Entry {hoveredMarker.side.toUpperCase()}
            </span>{" "}
            <span className="font-mono text-zinc-200">
              ${hoveredMarker.stakeUsdc.toFixed(2)} @{" "}
              {formatTickPrice(asset, hoveredMarker.resolvedPrice)}
            </span>{" "}
            <span className="text-zinc-400">({formatShortTime(hoveredMarker.timeMs)})</span>
          </div>
        )}

        <svg
          viewBox={`0 0 ${svgWidth} ${svgHeight}`}
          className="w-full cursor-crosshair overflow-visible touch-none"
          style={{ height: svgHeight }}
          role="img"
          aria-label={`${asset} interactive live price chart vs target ${strike}`}
          onPointerDown={(e) => {
            dragRef.current = { startX: e.clientX, startPan: panPct, moved: false };
          }}
          onPointerMove={handleSvgPointerMove}
          onPointerUp={() => {
            dragRef.current = null;
          }}
          onPointerLeave={() => {
            dragRef.current = null;
            setHoverIdx(null);
            setHoveredMarker(null);
          }}
          onDoubleClick={() => {
            setZoomScale((z) => (z >= 4 ? 1 : Number((z * 1.6).toFixed(2))));
          }}
        >
          <defs>
            <clipPath id={aboveClipId}>
              <rect
                x={geom.plotLeft}
                y={0}
                width={geom.plotRight - geom.plotLeft}
                height={Math.max(0, geom.strikeY)}
              />
            </clipPath>
            <clipPath id={belowClipId}>
              <rect
                x={geom.plotLeft}
                y={geom.strikeY}
                width={geom.plotRight - geom.plotLeft}
                height={Math.max(0, svgHeight - geom.strikeY)}
              />
            </clipPath>
            <linearGradient id={yesGradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={aboveColor} stopOpacity="0.28" />
              <stop offset="100%" stopColor={aboveColor} stopOpacity="0.02" />
            </linearGradient>
            <linearGradient id={noGradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={belowColor} stopOpacity="0.03" />
              <stop offset="100%" stopColor={belowColor} stopOpacity="0.26" />
            </linearGradient>
          </defs>

          {/* Horizontal Y Grid Lines & Right-Side Scale Labels */}
          {geom.yTicks.map((tick, idx) => (
            <g key={idx}>
              <line
                x1={geom.plotLeft}
                y1={tick.y}
                x2={geom.plotRight}
                y2={tick.y}
                stroke="currentColor"
                className="text-zinc-500/20"
                strokeWidth="1"
                strokeDasharray="2 4"
              />
              <text
                x={geom.plotRight + 6}
                y={tick.y + 3}
                fontSize="9"
                fontFamily="monospace"
                className="fill-current text-zinc-400"
              >
                {formatTickPrice(asset, tick.value)}
              </text>
            </g>
          ))}

          {/* Dual-Zone Split Fill Above vs Below Target Strike */}
          <path d={geom.areaPath} fill={`url(#${yesGradId})`} clipPath={`url(#${aboveClipId})`} />
          <path d={geom.areaPath} fill={`url(#${noGradId})`} clipPath={`url(#${belowClipId})`} />

          {/* Target Strike Dashed Reference Line */}
          <line
            x1={geom.plotLeft}
            y1={geom.strikeY}
            x2={geom.plotRight}
            y2={geom.strikeY}
            stroke="#f59e0b"
            strokeOpacity={geom.strikeInView ? "0.8" : "0.4"}
            strokeWidth="1.35"
            strokeDasharray="5 4"
          />
          <g transform={`translate(${geom.plotRight + 4}, ${geom.strikeY})`}>
            <rect
              x={0}
              y={-8}
              width={58}
              height={16}
              rx={4}
              fill="#f59e0b"
              fillOpacity="0.2"
              stroke="#f59e0b"
              strokeOpacity="0.55"
              strokeWidth="0.8"
            />
            <text
              x={29}
              y={3}
              textAnchor="middle"
              fontSize="8.5"
              fontWeight="700"
              fontFamily="monospace"
              className="fill-current text-amber-300"
            >
              {geom.strikeInView
                ? formatStrikeUsd(asset, strike).replace("$", "")
                : strike > geom.maxVal
                  ? `↑${formatStrikeUsd(asset, strike).replace("$", "")}`
                  : `↓${formatStrikeUsd(asset, strike).replace("$", "")}`}
            </text>
          </g>

          {/* Dual-Tone Split Price Curve (Above vs Below Target Strike) */}
          <path
            d={geom.linePath}
            fill="none"
            stroke={aboveColor}
            strokeWidth="2.25"
            strokeLinecap="round"
            strokeLinejoin="round"
            clipPath={`url(#${aboveClipId})`}
          />
          <path
            d={geom.linePath}
            fill="none"
            stroke={belowColor}
            strokeWidth="2.25"
            strokeLinecap="round"
            strokeLinejoin="round"
            clipPath={`url(#${belowClipId})`}
          />

          {/* Live Horizontal Price Guide Line + Right-Axis Badge */}
          <line
            x1={geom.lastX}
            y1={geom.lastY}
            x2={geom.plotRight}
            y2={geom.lastY}
            stroke={liveStrokeColor}
            strokeOpacity="0.5"
            strokeWidth="1"
            strokeDasharray="2 2"
          />

          {/* User Entry Pins Plotted on Timeline */}
          {geom.markers.map((marker) => {
            const mColor = marker.side === "yes" ? "#10b981" : "#fb7185";
            return (
              <g
                key={marker.id}
                transform={`translate(${marker.x}, ${marker.y})`}
                className="cursor-pointer"
                onMouseEnter={() => setHoveredMarker(marker)}
                onMouseLeave={() => setHoveredMarker(null)}
              >
                <circle r="7" fill={mColor} fillOpacity="0.22" />
                <circle r="4.5" fill={mColor} stroke="#090a0f" strokeWidth="1.2" />
                <text
                  y="-9"
                  textAnchor="middle"
                  fontSize="8"
                  fontWeight="800"
                  fontFamily="monospace"
                  fill={mColor}
                >
                  {marker.side === "yes" ? "Y" : "N"}${marker.stakeUsdc.toFixed(0)}
                </text>
              </g>
            );
          })}

          {/* Hover Scrub Crosshair */}
          {hoveredPoint && (
            <g>
              <line
                x1={hoveredPoint.x}
                y1={geom.plotTop}
                x2={hoveredPoint.x}
                y2={geom.plotBottom}
                stroke="currentColor"
                className="text-cyan-400/55"
                strokeWidth="1"
                strokeDasharray="3 3"
              />
              <circle
                cx={hoveredPoint.x}
                cy={hoveredPoint.y}
                r="4"
                fill="#38bdf8"
                stroke="#090a0f"
                strokeWidth="1.5"
              />
            </g>
          )}

          {/* Animated Live Spot Sonar Tip */}
          <circle
            cx={geom.lastX}
            cy={geom.lastY}
            r="6"
            fill={liveStrokeColor}
            className="pp-sonar-dot"
          />
          <circle
            cx={geom.lastX}
            cy={geom.lastY}
            r="3.4"
            fill={liveStrokeColor}
            stroke="#090a0f"
            strokeWidth="1.2"
          />

          {/* Bottom Timeline Labels */}
          <text
            x={geom.plotLeft}
            y={svgHeight - 3}
            fontSize="8.5"
            fontFamily="monospace"
            className="fill-current text-zinc-400"
          >
            {formatShortTime(geom.startTimeMs)}
          </text>
          {displayPoint && (
            <text
              x={(geom.plotLeft + geom.plotRight) / 2}
              y={svgHeight - 3}
              textAnchor="middle"
              fontSize="8.5"
              fontFamily="monospace"
              className="fill-current text-zinc-400"
            >
              Target {formatStrikeUsd(asset, strike)}
            </text>
          )}
          <text
            x={geom.plotRight}
            y={svgHeight - 3}
            textAnchor="end"
            fontSize="8.5"
            fontFamily="monospace"
            className="fill-current text-zinc-400"
          >
            Now {formatClockTime(geom.endTimeMs)}
          </text>
        </svg>

        {pinnedEarlierMarkers.length > 0 && (
          <div className="mt-1 flex items-center gap-1 text-[10px] text-cyan-300">
            <span>◀ {pinnedEarlierMarkers.length} earlier bet entry pin(s) outside left edge (click ALL to view)</span>
          </div>
        )}
      </div>

      {/* Live Position Status + Active Bets Across Markets */}
      <div className="mt-2.5 space-y-2 border-t border-white/[0.07] pt-2.5">
        {hasMarketPosition ? (
          <div
            className={`flex flex-wrap items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-[11px] ring-1 ${
              userIsWinningMarketNow
                ? "bg-emerald-500/10 ring-emerald-400/30"
                : "bg-rose-500/10 ring-rose-400/30"
            }`}
          >
            <div>
              <div className="flex flex-wrap items-center gap-1.5 font-semibold text-white">
                <span>Your Position in This Round:</span>
                {heldYes >= 0.001 && (
                  <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                    {heldYes.toFixed(2)} YES
                  </span>
                )}
                {heldNo >= 0.001 && (
                  <span className="rounded bg-rose-500/20 px-1.5 py-0.5 font-mono text-[10px] text-rose-300">
                    {heldNo.toFixed(2)} NO
                  </span>
                )}
                {userStakeOnMarket > 0 && (
                  <span className="text-[10px] text-zinc-400">
                    (stake ~{userStakeOnMarket.toFixed(2)} {collateralSymbol})
                  </span>
                )}
              </div>
              <div className="mt-0.5 text-[10px] text-zinc-300">
                {userIsWinningMarketNow
                  ? `Currently winning! Pays +${userWinningTokensNow.toFixed(2)} ${collateralSymbol} if settled now${
                      userStakeOnMarket > 0
                        ? ` (net ${(userWinningTokensNow - userStakeOnMarket) >= 0 ? "+" : ""}${(userWinningTokensNow - userStakeOnMarket).toFixed(2)})`
                        : ""
                    }.`
                  : `Currently trailing — needs spot ${
                      isBullishYes ? "above" : "below"
                    } ${formatStrikeUsd(asset, strike)} to take the lead.`}
              </div>
            </div>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                userIsWinningMarketNow
                  ? "bg-emerald-500/25 text-emerald-200"
                  : "bg-rose-500/25 text-rose-200"
              }`}
            >
              {userIsWinningMarketNow ? "WINNING NOW" : "TRAILING"}
            </span>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-zinc-400">
            <span className="inline-flex items-center gap-1">
              <Target className="h-3 w-3 text-amber-400" />
              Your position in this round: no YES/NO shares yet (pick YES/NO below to plot entry markers on the chart).
            </span>
          </div>
        )}

        {visiblePositions.length > 0 && (
          <div className="space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
              Your Active Calls ({activePositions.length}):
            </div>
            <div className="flex flex-wrap gap-1.5">
              {visiblePositions.map((pos) => {
                const isCurrent = pos.marketPda === marketPda;
                const isClaimable = pos.status === "WON_UNCLAIMED";
                const isWonDone = pos.status === "WON_CLAIMED";
                const isLost = pos.status === "LOST";
                const symAsset = pos.market?.oracleSpec?.asset ?? "SOL";
                const strikeLabel = pos.market?.oracleSpec
                  ? formatStrikeUsd(symAsset, pos.market.oracleSpec.strike)
                  : "";
                const livePosSpot = pos.market?.oracleSpec
                  ? getAssetLiveSnapshot(symAsset, pos.market.spotPrice).latestPrice
                  : null;
                const liveLeadingNow =
                  pos.market && !pos.market.state.resolved && pos.market.oracleSpec && livePosSpot !== null
                    ? evaluateOracleOutcome(pos.market.oracleSpec, livePosSpot) === pos.side
                    : pos.leadingNow;
                return (
                  <button
                    key={pos.id}
                    type="button"
                    onClick={() => {
                      if (isClaimable && onClaimMarketPda) {
                        onClaimMarketPda(pos.marketPda);
                      } else {
                        onSelectMarketPda?.(pos.marketPda);
                      }
                    }}
                    className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-semibold transition-all active:scale-[0.97] ring-1 ${
                      isClaimable
                        ? "bg-amber-500/20 text-amber-200 ring-amber-400/45 hover:bg-amber-500/30"
                        : isCurrent
                          ? "bg-cyan-500/20 text-cyan-200 ring-cyan-400/50"
                          : liveLeadingNow === true
                            ? "bg-emerald-500/10 text-emerald-300 ring-emerald-400/25 hover:bg-emerald-500/20"
                            : isLost || liveLeadingNow === false
                              ? "bg-rose-500/10 text-rose-300 ring-rose-400/25 hover:bg-rose-500/20"
                              : "bg-zinc-900 text-zinc-300 ring-white/[0.1] hover:bg-zinc-800"
                    }`}
                    title={pos.question}
                  >
                    <span className="font-mono">
                      {symAsset} {strikeLabel}
                    </span>
                    <span className="text-zinc-500">•</span>
                    <span>
                      {pos.tokensHeldOrWon.toFixed(1)} {pos.side.toUpperCase()}
                    </span>
                    <span className="font-bold">
                      {isClaimable
                        ? "🏆 Claim"
                        : isWonDone
                          ? "✅ Won"
                          : isLost
                            ? "✕ Lost"
                            : liveLeadingNow === true
                              ? "↗ Winning"
                              : "↘ Trailing"}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
});
