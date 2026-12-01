import { memo, useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Eye, Radio, X } from "lucide-react";
import {
  ORACLE_ASSET_LIST,
  ORACLE_FEEDS,
  type OracleConsensusResult,
  type OracleFeedConfig,
  type PulseAssetSymbol,
} from "@predict-pulse/shared";
import { useAssetLiveFeed } from "../lib/live-price-feed";

interface OracleTickerStripProps {
  prices: Record<PulseAssetSymbol, OracleConsensusResult> | null;
  selectedAsset: PulseAssetSymbol | "ALL";
  onSelectAsset: (asset: PulseAssetSymbol | "ALL") => void;
}

export function formatUsd(sym: PulseAssetSymbol, price: number): string {
  if (!Number.isFinite(price) || price <= 0) return "—";
  const decimals = ORACLE_FEEDS[sym].priceDecimals;
  return `$${price.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

const TickerAssetCard = memo(function TickerAssetCard({
  feed,
  consensus,
  isSelected,
  onSelect,
  onInspect,
}: {
  feed: OracleFeedConfig;
  consensus?: OracleConsensusResult;
  isSelected: boolean;
  onSelect: () => void;
  onInspect: () => void;
}) {
  const live = useAssetLiveFeed(feed.symbol, consensus?.consensusPrice ?? null);
  const displayPrice = live.latestPrice ?? consensus?.consensusPrice ?? null;
  const isUp = live.direction === "up";
  const isDown = live.direction === "down";

  return (
    <div
      className={`pp-card-interactive group flex min-w-0 items-center justify-between gap-1 overflow-hidden rounded-xl border px-2 py-2 sm:px-3 ${
        isSelected
          ? "border-emerald-400/50 bg-emerald-500/10"
          : "border-white/[0.07] bg-[#111218]/90 hover:border-white/[0.16]"
      }`}
    >
      <button
        type="button"
        onClick={onSelect}
        className="flex min-w-0 flex-1 items-center gap-2 text-left sm:gap-2.5"
      >
        <span
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[11px] font-bold text-zinc-950 sm:h-7 sm:w-7 sm:text-xs"
          style={{ backgroundColor: feed.accentColor }}
        >
          {feed.symbol[0]}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1 sm:gap-1.5">
            <span className="truncate text-[11px] font-semibold text-white sm:text-xs">
              {feed.pair}
            </span>
            {consensus?.quorumMet ? (
              <span className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded bg-emerald-500/15 px-1 py-0.5 text-[9px] font-medium text-emerald-300 sm:px-1.5 sm:text-[10px]">
                <Radio className="h-2.5 w-2.5 shrink-0" />
                {consensus.activeSources.length}
                <span className="hidden sm:inline">feeds</span>
              </span>
            ) : (
              <span className="shrink-0 whitespace-nowrap text-[9px] text-amber-300 sm:text-[10px]">
                syncing
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <span className="truncate font-mono text-xs font-semibold text-zinc-100 tabular-nums sm:text-sm">
              {displayPrice !== null ? formatUsd(feed.symbol, displayPrice) : "—"}
            </span>
            {(isUp || isDown) && Math.abs(live.delta) > 0 && (
              <span
                key={live.updatedAtMs}
                className={`pp-tick-pop shrink-0 rounded px-1 py-0.5 font-mono text-[9px] font-bold tabular-nums ${
                  isUp
                    ? "bg-emerald-500/15 text-emerald-300"
                    : "bg-rose-500/15 text-rose-300"
                }`}
              >
                {isUp ? "▲" : "▼"}
              </span>
            )}
          </div>
        </div>
      </button>

      <button
        type="button"
        onClick={onInspect}
        className="shrink-0 rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-cyan-300 sm:p-1.5"
        title={`Inspect ${feed.symbol} multi-oracle feeds`}
      >
        <Eye className="h-3.5 w-3.5" />
      </button>
    </div>
  );
});

export const OracleTickerStrip = memo(function OracleTickerStrip({
  prices,
  selectedAsset,
  onSelectAsset,
}: OracleTickerStripProps) {
  const [inspectAsset, setInspectAsset] = useState<PulseAssetSymbol | null>(null);
  const inspected = inspectAsset && prices ? prices[inspectAsset] : null;

  useEffect(() => {
    if (!inspectAsset) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setInspectAsset(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [inspectAsset]);

  return (
    <>
      <div className="border-b border-white/[0.06] bg-[#090a0f]/85">
        <div
          data-tour="oracle-strip"
          className="mx-auto grid max-w-7xl grid-cols-2 gap-2 px-3 py-2.5 sm:px-4 lg:grid-cols-4"
        >
          {ORACLE_ASSET_LIST.map((feed) => {
            const consensus = prices?.[feed.symbol];
            const isSelected = selectedAsset === feed.symbol;
            return (
              <TickerAssetCard
                key={feed.symbol}
                feed={feed}
                consensus={consensus}
                isSelected={isSelected}
                onSelect={() => onSelectAsset(isSelected ? "ALL" : feed.symbol)}
                onInspect={() => setInspectAsset(feed.symbol)}
              />
            );
          })}
        </div>
      </div>

      {inspectAsset && inspected && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setInspectAsset(null);
          }}
          className="pp-animate-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
        >
          <div className="pp-animate-modal max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-white/[0.1] bg-[#111218] p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-white">
                  {inspectAsset}/USD Multi-Oracle Consensus Inspector
                </h3>
                <p className="text-xs text-slate-400">
                  Median of fresh sources (&le;{inspected.maxAgeSecs}s old) • Max
                  spread {inspected.maxSpreadPct}% • Proof{" "}
                  <span className="font-mono text-cyan-300">{inspected.proofHash}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectAsset(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mb-4 grid grid-cols-3 gap-2 rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-center">
              <div>
                <div className="text-[11px] text-slate-400">Consensus Median</div>
                <div className="font-mono text-base font-bold text-emerald-300 tabular-nums">
                  {formatUsd(inspectAsset, inspected.consensusPrice)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400">Source Spread</div>
                <div className="font-mono text-base font-semibold text-white tabular-nums">
                  {inspected.spreadPct.toFixed(3)}%
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400">Quorum</div>
                <div className="mt-0.5 inline-flex items-center gap-1 text-xs font-semibold">
                  {inspected.quorumMet ? (
                    <span className="text-emerald-400 inline-flex items-center gap-1">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Valid ({inspected.activeSources.length})
                    </span>
                  ) : (
                    <span className="text-amber-300 inline-flex items-center gap-1">
                      <AlertTriangle className="h-3.5 w-3.5" /> Not Met
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="space-y-2 text-xs">
              <div className="font-semibold text-slate-300">Active Fresh Sources</div>
              {inspected.activeSources.map((s) => (
                <div
                  key={s.source}
                  className="flex items-center justify-between rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3 py-2"
                >
                  <div>
                    <div className="font-mono font-medium text-emerald-300">
                      {s.source}
                    </div>
                    {s.meta && (
                      <div className="font-mono text-[10px] text-slate-400">
                        {s.meta}
                      </div>
                    )}
                  </div>
                  <div className="text-right font-mono tabular-nums">
                    <div className="font-semibold text-white">
                      {formatUsd(inspectAsset, s.price)}
                    </div>
                    <div className="text-[10px] text-slate-400">
                      age {s.ageSecs}s
                      {s.confidence !== undefined
                        ? ` • ±$${s.confidence.toFixed(4)}`
                        : ""}
                    </div>
                  </div>
                </div>
              ))}

              {inspected.staleSources.length > 0 && (
                <>
                  <div className="pt-2 font-semibold text-amber-300">
                    Excluded Stale Sources (&gt;{inspected.maxAgeSecs}s)
                  </div>
                  {inspected.staleSources.map((s) => (
                    <div
                      key={s.source}
                      className="flex items-center justify-between rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-amber-200/80"
                    >
                      <span className="font-mono">{s.source}</span>
                      <span className="font-mono tabular-nums">
                        {formatUsd(inspectAsset, s.price)} • age {s.ageSecs}s (skipped)
                      </span>
                    </div>
                  ))}
                </>
              )}

              {inspected.failedSources.length > 0 && (
                <div className="pt-2 text-[11px] text-slate-500">
                  Notes:{" "}
                  {inspected.failedSources
                    .map((f) => `${f.source}: ${f.reason}`)
                    .join(" | ")}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
});
