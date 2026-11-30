export type ChartTimeframe = "1m" | "5m" | "15m" | "1h" | "ALL";

export interface SparklineGeometry {
  linePath: string;
  areaPath: string;
  strikeY: number;
  lastX: number;
  lastY: number;
  minVal: number;
  maxVal: number;
}

export interface ChartPointInput {
  timeMs: number;
  price: number;
}

export interface ChartEntryMarkerInput {
  id: string;
  timeMs: number;
  price?: number;
  side: "yes" | "no";
  stakeUsdc: number;
  label?: string;
}

export interface ChartCoordPoint {
  x: number;
  y: number;
  timeMs: number;
  price: number;
}

export interface ChartPlottedMarker extends ChartEntryMarkerInput {
  x: number;
  y: number;
  resolvedPrice: number;
  pinnedToLeftEdge: boolean;
}

export interface InteractiveChartGeometry {
  viewWidth: number;
  viewHeight: number;
  plotLeft: number;
  plotRight: number;
  plotTop: number;
  plotBottom: number;
  linePath: string;
  areaPath: string;
  strikeY: number;
  strikeInView: boolean;
  lastX: number;
  lastY: number;
  minVal: number;
  maxVal: number;
  startTimeMs: number;
  endTimeMs: number;
  yTicks: Array<{ value: number; y: number }>;
  coords: ChartCoordPoint[];
  markers: ChartPlottedMarker[];
}

export const TIMEFRAME_WINDOW_MS: Record<ChartTimeframe, number> = {
  "1m": 90_000,
  "5m": 5 * 60_000,
  "15m": 15 * 60_000,
  "1h": 60 * 60_000,
  ALL: Number.POSITIVE_INFINITY,
};

/** Computes crisp SVG path coordinates for spot series vs horizontal strike line. */
export function buildSparklineGeometry(
  rawPoints: number[],
  strike: number,
  width = 320,
  height = 84,
): SparklineGeometry {
  const points = rawPoints.filter((n) => Number.isFinite(n) && n > 0);
  const series =
    points.length >= 2
      ? points
      : points.length === 1
        ? [points[0], points[0]]
        : [strike, strike];

  let minVal = Math.min(...series, strike);
  let maxVal = Math.max(...series, strike);
  if (maxVal - minVal < strike * 0.002) {
    const pad = Math.max(strike * 0.0025, 0.01);
    minVal -= pad;
    maxVal += pad;
  } else {
    const pad = (maxVal - minVal) * 0.14;
    minVal -= pad;
    maxVal += pad;
  }

  const topPad = 8;
  const bottomPad = 8;
  const usableH = Math.max(10, height - topPad - bottomPad);
  const toY = (val: number) =>
    topPad + ((maxVal - val) / Math.max(maxVal - minVal, 1e-9)) * usableH;

  const stepX = width / Math.max(series.length - 1, 1);
  const coords = series.map((val, idx) => ({
    x: Number((idx * stepX).toFixed(2)),
    y: Number(toY(val).toFixed(2)),
  }));

  const linePath = coords
    .map((pt, idx) => `${idx === 0 ? "M" : "L"}${pt.x},${pt.y}`)
    .join(" ");
  const last = coords[coords.length - 1];
  const areaPath = `${linePath} L${last.x},${height} L0,${height} Z`;
  const strikeY = Number(toY(strike).toFixed(2));

  return {
    linePath,
    areaPath,
    strikeY,
    lastX: last.x,
    lastY: last.y,
    minVal,
    maxVal,
  };
}

/**
 * Computes full zoomable & scrubbable SVG chart geometry with Y-axis ticks,
 * dual-zone target threshold coordinates, and user bet entry markers.
 */
export function buildInteractiveChartGeometry(params: {
  rawPoints: ChartPointInput[];
  strike: number;
  timeframe: ChartTimeframe;
  zoomScale?: number;
  panPct?: number;
  width?: number;
  height?: number;
  markers?: ChartEntryMarkerInput[];
}): InteractiveChartGeometry {
  const {
    rawPoints,
    strike,
    timeframe,
    zoomScale = 1,
    panPct = 0,
    width = 460,
    height = 170,
    markers = [],
  } = params;

  const sorted = rawPoints
    .filter(
      (pt) =>
        Number.isFinite(pt.timeMs) && Number.isFinite(pt.price) && pt.price > 0,
    )
    .sort((a, b) => a.timeMs - b.timeMs);

  const fallbackNow = Date.now();
  const baseSeries: ChartPointInput[] =
    sorted.length >= 2
      ? sorted
      : sorted.length === 1
        ? [
            { timeMs: sorted[0].timeMs - 60_000, price: sorted[0].price },
            sorted[0],
          ]
        : [
            { timeMs: fallbackNow - 60_000, price: strike },
            { timeMs: fallbackNow, price: strike },
          ];

  const allStartMs = baseSeries[0].timeMs;
  const allEndMs = baseSeries[baseSeries.length - 1].timeMs;
  const fullSpanMs = Math.max(allEndMs - allStartMs, 20_000);

  const safeZoom = Math.min(8, Math.max(0.5, zoomScale));
  const safePan = Math.min(1, Math.max(0, panPct));
  const baseWindowMs =
    timeframe === "ALL" ? fullSpanMs : Math.min(fullSpanMs, TIMEFRAME_WINDOW_MS[timeframe]);
  const windowSpanMs = Math.max(15_000, baseWindowMs / safeZoom);
  const maxPanBack = Math.max(0, fullSpanMs - windowSpanMs);

  const endTimeMs = allEndMs - safePan * maxPanBack;
  const startTimeMs = endTimeMs - windowSpanMs;

  // Include 1 anchor point before startTimeMs so line continues smoothly to left edge
  const inRange = baseSeries.filter(
    (pt) => pt.timeMs >= startTimeMs && pt.timeMs <= endTimeMs,
  );
  const prevIdx = baseSeries.findIndex((pt) => pt.timeMs >= startTimeMs) - 1;
  let visible =
    prevIdx >= 0 && inRange.length > 0
      ? [baseSeries[prevIdx], ...inRange]
      : inRange;

  // Guarantee at least 4 points in narrow timeframes on fresh loads
  if (visible.length < 4) {
    const tailCount = Math.min(baseSeries.length, Math.max(4, Math.round(10 / safeZoom)));
    visible = baseSeries.slice(-tailCount);
  }

  const effectiveStart = visible[0].timeMs;
  const effectiveEnd = Math.max(visible[visible.length - 1].timeMs, effectiveStart + 1_000);

  const visiblePrices = visible.map((v) => v.price);
  const seriesMin = Math.min(...visiblePrices);
  const seriesMax = Math.max(...visiblePrices);
  const seriesSpread = Math.max(seriesMax - seriesMin, strike * 0.0004);

  // Include strike inside scale unless deeply zoomed far away from strike
  const distToStrike = Math.max(Math.abs(seriesMax - strike), Math.abs(strike - seriesMin));
  const includeStrike = safeZoom < 2.2 || distToStrike <= seriesSpread * 3.5;

  let minVal = includeStrike ? Math.min(seriesMin, strike) : seriesMin;
  let maxVal = includeStrike ? Math.max(seriesMax, strike) : seriesMax;

  const minRange = strike * (safeZoom >= 2 ? 0.0005 : 0.0014);
  if (maxVal - minVal < minRange) {
    const pad = Math.max(minRange * 0.5, 0.0005);
    minVal -= pad;
    maxVal += pad;
  } else {
    const pad = (maxVal - minVal) * 0.16;
    minVal -= pad;
    maxVal += pad;
  }

  const plotLeft = 8;
  const plotRight = Math.max(plotLeft + 40, width - 64);
  const plotTop = 12;
  const plotBottom = Math.max(plotTop + 30, height - 18);
  const usableW = plotRight - plotLeft;
  const usableH = plotBottom - plotTop;

  const toX = (t: number) =>
    plotLeft +
    Math.min(1, Math.max(0, (t - effectiveStart) / (effectiveEnd - effectiveStart))) * usableW;
  const toY = (val: number) =>
    plotTop + ((maxVal - val) / Math.max(maxVal - minVal, 1e-9)) * usableH;

  const coords: ChartCoordPoint[] = visible.map((pt) => ({
    x: Number(toX(pt.timeMs).toFixed(2)),
    y: Number(toY(pt.price).toFixed(2)),
    timeMs: pt.timeMs,
    price: pt.price,
  }));

  const linePath = coords
    .map((pt, idx) => `${idx === 0 ? "M" : "L"}${pt.x},${pt.y}`)
    .join(" ");
  const last = coords[coords.length - 1];
  const first = coords[0];
  const areaPath = `${linePath} L${last.x},${plotBottom} L${first.x},${plotBottom} Z`;

  const rawStrikeY = toY(strike);
  const strikeInView = rawStrikeY >= plotTop - 2 && rawStrikeY <= plotBottom + 2;
  const strikeY = Number(
    Math.min(plotBottom, Math.max(plotTop, rawStrikeY)).toFixed(2),
  );

  const yTicks = [0, 0.5, 1].map((frac) => {
    const val = maxVal - frac * (maxVal - minVal);
    return { value: val, y: Number((plotTop + frac * usableH).toFixed(2)) };
  });

  const plottedMarkers: ChartPlottedMarker[] = markers.map((m) => {
    const resolvedPrice =
      m.price && Number.isFinite(m.price) && m.price > 0 ? m.price : visible[visible.length - 1].price;
    const pinnedToLeftEdge = m.timeMs < effectiveStart;
    const clampedX = pinnedToLeftEdge
      ? plotLeft + 10
      : Number(Math.min(plotRight - 6, Math.max(plotLeft + 6, toX(m.timeMs))).toFixed(2));
    const clampedY = Number(
      Math.min(plotBottom - 4, Math.max(plotTop + 4, toY(resolvedPrice))).toFixed(2),
    );
    return {
      ...m,
      x: clampedX,
      y: clampedY,
      resolvedPrice,
      pinnedToLeftEdge,
    };
  });

  return {
    viewWidth: width,
    viewHeight: height,
    plotLeft,
    plotRight,
    plotTop,
    plotBottom,
    linePath,
    areaPath,
    strikeY,
    strikeInView,
    lastX: last.x,
    lastY: last.y,
    minVal,
    maxVal,
    startTimeMs: effectiveStart,
    endTimeMs: effectiveEnd,
    yTicks,
    coords,
    markers: plottedMarkers,
  };
}
