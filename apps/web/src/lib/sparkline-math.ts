export interface SparklineGeometry {
  linePath: string;
  areaPath: string;
  strikeY: number;
  lastX: number;
  lastY: number;
  minVal: number;
  maxVal: number;
}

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
