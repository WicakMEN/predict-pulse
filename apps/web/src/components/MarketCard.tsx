import { memo } from "react";
import { poolValue, type SwapDirection } from "@pm-amm/sdk";
import {
  ArrowDownRight,
  ArrowUpRight,
  Bot,
  Clock,
  ExternalLink,
  Scale,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Zap,
} from "lucide-react";
import {
  ORACLE_FEEDS,
  WSOL_MINT_STR,
  computeDigitalOptionBps,
  formatCollateralAmount,
  formatCountdown,
  formatStrikeUsd,
  shortenAddress,
} from "@predict-pulse/shared";
import type { PulseMarketView, WalletMarketHolding } from "../lib/market-client";
import {
  buildShareToXUrl,
  computeMarketTimeProgressPct,
  estimateMarketBetPreview,
  formatHumanMarketQuestion,
  getOutcomeDirectionLabels,
  type UiViewMode,
} from "../lib/ux-helpers";
import { formatUsd } from "./OracleTickerStrip";
import { useLiveClockSecs } from "../hooks/useClock";

interface MarketCardProps {
  market: PulseMarketView;
  nowSecs?: number;
  collateralSymbol: string;
  expectedCollateralMint: string;
  viewMode: UiViewMode;
  holding?: WalletMarketHolding | null;
  onOpenTrade: (market: PulseMarketView, initialDirection?: SwapDirection) => void;
}

export const MarketCard = memo(function MarketCard({
  market,
  nowSecs: coarseNowProp,
  collateralSymbol,
  expectedCollateralMint,
  viewMode,
  holding,
  onOpenTrade,
}: MarketCardProps) {
  const baseNow = coarseNowProp ?? Math.floor(Date.now() / 1000);
  const needsPerSecondTick = !market.state.resolved && market.endTs > baseNow && market.endTs - baseNow <= 3600;
  const liveClock = useLiveClockSecs(needsPerSecondTick);
  const nowSecs = needsPerSecondTick ? liveClock : baseNow;
  const secondsLeft = Math.max(0, market.endTs - nowSecs);
  const expired = secondsLeft === 0;
  const resolved = market.state.resolved;
  const winner = market.state.winner;
  const yesPct = Math.max(0, Math.min(100, market.state.price * 100));
  const noPct = 100 - yesPct;
  const spec = market.oracleSpec;
  const isSimple = viewMode === "simple";

  const liveFairBps =
    spec && market.spotPrice !== null && !resolved && !expired
      ? computeDigitalOptionBps({
          spot: market.spotPrice,
          strike: spec.strike,
          operator: spec.operator,
          durationSecs: Math.max(60, secondsLeft),
          annualVol: ORACLE_FEEDS[spec.asset].defaultAnnualVol,
        })
      : market.fairYesBps;
  const fairPct = liveFairBps !== null ? liveFairBps / 100 : null;
  const isSolMarket = market.collateralMint === WSOL_MINT_STR;
  const colDecimals = isSolMarket ? 9 : 6;
  const colScale = isSolMarket ? 1_000_000_000 : 1_000_000;
  const displaySymbol = isSolMarket ? "SOL" : collateralSymbol;

  const liveLEff =
    market.lZero > 0 && !resolved
      ? market.lZero * Math.sqrt(Math.max(secondsLeft, 1))
      : market.state.lEff;
  const livePoolValueUsdc =
    !resolved && !expired && liveLEff > 0
      ? poolValue(market.state.price, liveLEff) / colScale
      : market.poolValueUsdc;
  const accent = spec ? ORACLE_FEEDS[spec.asset].accentColor : "#38bdf8";

  const spotDeltaPct =
    spec && market.spotPrice && spec.strike > 0
      ? ((market.spotPrice - spec.strike) / spec.strike) * 100
      : null;
  const foreignMint = market.collateralMint !== expectedCollateralMint;

  const humanQuestion = formatHumanMarketQuestion(spec, market.name);
  const labels = getOutcomeDirectionLabels(spec);
  const timeProgressPct = computeMarketTimeProgressPct(
    market.startTs,
    market.endTs,
    nowSecs,
  );
  const previewStake = isSolMarket ? 0.1 : 10;
  const yesPreview =
    !resolved && !expired && !foreignMint
      ? estimateMarketBetPreview(market, "usdcToYes", previewStake, nowSecs)
      : null;
  const noPreview =
    !resolved && !expired && !foreignMint
      ? estimateMarketBetPreview(market, "usdcToNo", previewStake, nowSecs)
      : null;

  const shareResolvedUrl =
    resolved && winner
      ? buildShareToXUrl({
          kind: "win",
          question: humanQuestion,
          sideLabel: winner.toUpperCase(),
          amountUsdc: `Pool TVL ${formatCollateralAmount(market.poolValueUsdc, colDecimals)} ${displaySymbol}`,
          appUrl: typeof window !== "undefined" ? window.location.origin : undefined,
        })
      : null;

  const heldYes = holding?.yesBalance ?? 0;
  const heldNo = holding?.noBalance ?? 0;
  const claimableWinTokens =
    resolved && winner && !foreignMint
      ? winner === "yes"
        ? heldYes
        : heldNo
      : 0;

  return (
    <div className="pp-spotlight pp-card-perf pp-card-interactive group flex flex-col justify-between rounded-2xl border border-white/[0.08] bg-[#111218] p-4 hover:-translate-y-0.5 hover:border-emerald-400/35 hover:bg-[#151720]">
      <div>
        {/* Top Row: Asset + Status Badge */}
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {spec ? (
              <span
                className="rounded-md px-2 py-0.5 text-[11px] font-bold text-slate-950"
                style={{ backgroundColor: accent }}
              >
                {spec.asset} • {spec.windowLabel}
              </span>
            ) : (
              <span className="rounded-md bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-300">
                pm-AMM
              </span>
            )}
            {(!isSimple || market.isResolverAuthority) &&
              (market.isResolverAuthority ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-medium text-cyan-300">
                  <Bot className="h-3 w-3" /> Auto-Oracle
                </span>
              ) : (
                <span className="rounded-md bg-slate-800/80 px-1.5 py-0.5 text-[10px] text-slate-400">
                  Auth {shortenAddress(market.authority, 3)}
                </span>
              ))}
            {market.isGroupLeg && (
              <span className="rounded-md bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                Group Leg
              </span>
            )}
            {isSolMarket && (
              <span className="rounded-md bg-cyan-500/20 px-1.5 py-0.5 text-[10px] font-bold text-cyan-300 ring-1 ring-cyan-400/35">
                ◎ SOL
              </span>
            )}
            {foreignMint && (
              <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                Other Mint
              </span>
            )}
          </div>

          {resolved ? (
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                winner === "yes"
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "bg-rose-500/20 text-rose-300"
              }`}
            >
              <ShieldCheck className="h-3 w-3" />
              {isSimple
                ? `${winner === "yes" ? labels.yesShort : labels.noShort} Won`
                : `Resolved: ${winner?.toUpperCase()}`}
            </span>
          ) : expired ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
              <Scale className="h-3 w-3" /> Awaiting Resolution
            </span>
          ) : (
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums ${
                secondsLeft <= 120
                  ? "bg-amber-500/15 text-amber-300"
                  : "bg-emerald-500/10 text-emerald-300"
              }`}
            >
              <Clock className="h-3 w-3" /> {formatCountdown(secondsLeft)}
              {isSimple ? " left" : ""}
            </span>
          )}
        </div>

        {/* Time progress bar for active rounds */}
        {!resolved && !expired && (
          <div className="mb-2.5 h-1 overflow-hidden rounded-full bg-slate-800/80">
            <div
              className={`h-full transition-all duration-500 ${
                secondsLeft <= 120
                  ? "bg-gradient-to-r from-amber-400 to-rose-400"
                  : "bg-gradient-to-r from-emerald-400 to-cyan-400"
              }`}
              style={{ width: `${Math.max(4, 100 - timeProgressPct)}%` }}
            />
          </div>
        )}

        {/* Title / Predicate */}
        <h3 className="mb-1.5 line-clamp-2 text-sm font-bold leading-snug text-white">
          {isSimple
            ? humanQuestion
            : spec
              ? `${spec.asset}/USD ${spec.operator} ${formatStrikeUsd(spec.asset, spec.strike)}`
              : market.name}
        </h3>
        {!isSimple && spec && (
          <p className="mb-3 truncate font-mono text-[10px] text-slate-500" title={market.name}>
            {market.name}
          </p>
        )}

        {/* Live Spot vs Strike Box */}
        {spec && market.spotPrice !== null && (
          <div className="mb-3 mt-2 flex items-center justify-between rounded-xl border border-slate-800/80 bg-slate-950/60 px-3 py-2 text-xs">
            <div>
              <div className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-slate-500">
                <span>{isSimple ? "Live Price" : "Oracle Spot"}</span>
                {!market.oracleQuorumMet && (
                  <span className="rounded bg-amber-500/15 px-1 py-0 text-[9px] normal-case text-amber-300">
                    low quorum
                  </span>
                )}
              </div>
              <div className="font-mono font-semibold text-slate-100 tabular-nums">
                {formatUsd(spec.asset, market.spotPrice)}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[10px] uppercase tracking-wider text-slate-500">
                {isSimple ? "Status Now" : "vs Strike"}
              </div>
              <div
                className={`font-mono font-semibold tabular-nums ${
                  market.impliedWinnerNow === "yes"
                    ? "text-emerald-400"
                    : "text-rose-400"
                }`}
              >
                {spotDeltaPct !== null
                  ? `${spotDeltaPct >= 0 ? "+" : ""}${spotDeltaPct.toFixed(2)}%`
                  : "—"}{" "}
                ({isSimple
                  ? market.impliedWinnerNow === "yes"
                    ? labels.yesShort
                    : labels.noShort
                  : market.impliedWinnerNow?.toUpperCase()})
              </div>
            </div>
          </div>
        )}

        {/* Probability Bar */}
        <div className="mb-3">
          <div className="mb-1 flex items-center justify-between text-xs tabular-nums">
            <span className="font-semibold text-emerald-400">
              YES {yesPct.toFixed(1)}%
            </span>
            {!isSimple && fairPct !== null && !resolved && !expired && (
              <span
                className="font-mono text-[10px] text-cyan-300"
                title="Black-Scholes digital option fair probability Φ(d2)"
              >
                BS Fair {fairPct.toFixed(1)}%
              </span>
            )}
            <span className="font-semibold text-rose-400">
              NO {noPct.toFixed(1)}%
            </span>
          </div>
          <div className="flex h-2 overflow-hidden rounded-full bg-rose-500/30">
            <div
              className="bg-gradient-to-r from-emerald-400 to-cyan-400 transition-all"
              style={{ width: `${yesPct}%` }}
            />
          </div>
        </div>
      </div>

      {/* Footer / Consumer Action Buttons */}
      {isSimple && !resolved && !expired && !foreignMint ? (
        <div className="mt-1 space-y-2.5 border-t border-slate-800/80 pt-3">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onOpenTrade(market, "usdcToYes")}
              className="flex items-center justify-between rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-2 text-xs font-bold text-emerald-200 transition-all hover:bg-emerald-500 hover:text-slate-950 active:scale-[0.97]"
            >
              <span className="inline-flex items-center gap-1 truncate">
                {labels.isBullishYes ? (
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <ArrowDownRight className="h-3.5 w-3.5 shrink-0" />
                )}
                <span className="truncate">{labels.yesAction}</span>
              </span>
              {yesPreview && (
                <span className="ml-1 shrink-0 rounded bg-black/25 px-1.5 py-0.5 font-mono text-[10px] tabular-nums">
                  {yesPreview.multiplier.toFixed(2)}x
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => onOpenTrade(market, "usdcToNo")}
              className="flex items-center justify-between rounded-xl border border-rose-400/35 bg-rose-500/15 px-2.5 py-2 text-xs font-bold text-rose-200 transition-all hover:bg-rose-500 hover:text-white active:scale-[0.97]"
            >
              <span className="inline-flex items-center gap-1 truncate">
                {labels.isBullishYes ? (
                  <ArrowDownRight className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
                )}
                <span className="truncate">{labels.noAction}</span>
              </span>
              {noPreview && (
                <span className="ml-1 shrink-0 rounded bg-black/25 px-1.5 py-0.5 font-mono text-[10px] tabular-nums">
                  {noPreview.multiplier.toFixed(2)}x
                </span>
              )}
            </button>
          </div>

          {(heldYes >= 0.01 || heldNo >= 0.01) && (
            <div className="mb-2 flex flex-wrap items-center gap-1.5 text-[10px]">
              {heldYes >= 0.01 && (
                <span className="rounded-md border border-emerald-400/35 bg-emerald-500/10 px-2 py-0.5 font-mono font-semibold text-emerald-300">
                  Holding {heldYes.toFixed(2)} YES
                </span>
              )}
              {heldNo >= 0.01 && (
                <span className="rounded-md border border-rose-400/35 bg-rose-500/10 px-2 py-0.5 font-mono font-semibold text-rose-300">
                  Holding {heldNo.toFixed(2)} NO
                </span>
              )}
            </div>
          )}

          <div className="flex items-center justify-between text-[11px] text-slate-400 tabular-nums">
            <span>
              Pool TVL{" "}
              <strong className="text-slate-200">
                {formatCollateralAmount(livePoolValueUsdc, colDecimals)} {displaySymbol}
              </strong>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onOpenTrade(market)}
                className="inline-flex items-center gap-1 text-slate-400 hover:text-cyan-300"
              >
                <SlidersHorizontal className="h-3 w-3" /> LP / Sell
              </button>
              <a
                href={market.solscanUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center text-slate-500 hover:text-cyan-300"
                title="Inspect market account on Solscan"
              >
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-3">
          <div className="text-[11px] text-slate-400 tabular-nums">
            <span>
              Pool TVL{" "}
              <strong className="text-slate-200">
                {formatCollateralAmount(livePoolValueUsdc, colDecimals)} {displaySymbol}
              </strong>
            </span>
            <a
              href={market.solscanUrl}
              target="_blank"
              rel="noreferrer"
              className="ml-2 inline-flex items-center gap-0.5 text-slate-500 hover:text-cyan-300"
              title="Inspect market account on Solscan"
            >
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>

          <div className="flex items-center gap-1.5">
            {shareResolvedUrl && (
              <a
                href={shareResolvedUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-slate-800"
                title="Share result on X"
              >
                <Share2 className="h-3 w-3" />
              </a>
            )}
            <button
              type="button"
              onClick={() => onOpenTrade(market)}
              className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold transition-all active:scale-[0.98] ${
                claimableWinTokens >= (isSolMarket ? 0.001 : 0.01)
                  ? "bg-emerald-500 font-bold text-zinc-950 shadow-lg shadow-emerald-950/30 hover:bg-emerald-400"
                  : "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/30 hover:bg-emerald-500 hover:text-slate-950"
              }`}
            >
              {resolved ? (
                claimableWinTokens >= (isSolMarket ? 0.001 : 0.01) ? (
                  <>
                    Claim +{formatCollateralAmount(claimableWinTokens, colDecimals)}{" "}
                    {displaySymbol} <ArrowUpRight className="h-3.5 w-3.5" />
                  </>
                ) : (
                  <>
                    Claim <ArrowUpRight className="h-3.5 w-3.5" />
                  </>
                )
              ) : expired ? (
                <>
                  Resolve <Scale className="h-3.5 w-3.5" />
                </>
              ) : (
                <>
                  Trade / LP <Zap className="h-3.5 w-3.5" />
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
});
