import { poolValue } from "@pm-amm/sdk";
import { ArrowUpRight, Bot, Clock, ExternalLink, Scale, ShieldCheck, Zap } from "lucide-react";
import {
  ORACLE_FEEDS,
  computeDigitalOptionBps,
  formatCountdown,
  formatStrikeUsd,
  shortenAddress,
} from "@predict-pulse/shared";
import type { PulseMarketView } from "../lib/market-client";
import { formatUsd } from "./OracleTickerStrip";

interface MarketCardProps {
  market: PulseMarketView;
  nowSecs: number;
  collateralSymbol: string;
  onOpenTrade: (market: PulseMarketView) => void;
}

export function MarketCard({
  market,
  nowSecs,
  collateralSymbol,
  onOpenTrade,
}: MarketCardProps) {
  const secondsLeft = Math.max(0, market.endTs - nowSecs);
  const expired = secondsLeft === 0;
  const resolved = market.state.resolved;
  const winner = market.state.winner;
  const yesPct = Math.max(0, Math.min(100, market.state.price * 100));
  const noPct = 100 - yesPct;
  const spec = market.oracleSpec;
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
  const liveLEff =
    market.lZero > 0 && !resolved
      ? market.lZero * Math.sqrt(Math.max(secondsLeft, 1))
      : market.state.lEff;
  const livePoolValueUsdc =
    !resolved && !expired && liveLEff > 0
      ? poolValue(market.state.price, liveLEff) / 1_000_000
      : market.poolValueUsdc;
  const accent = spec ? ORACLE_FEEDS[spec.asset].accentColor : "#38bdf8";

  const spotDeltaPct =
    spec && market.spotPrice && spec.strike > 0
      ? ((market.spotPrice - spec.strike) / spec.strike) * 100
      : null;

  return (
    <div className="group flex flex-col justify-between rounded-2xl border border-slate-800/90 bg-[#0b111c]/90 p-4 transition-all hover:border-emerald-500/40 hover:bg-[#0e1524]">
      <div>
        {/* Top Row: Asset + Status Badge */}
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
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
            {market.isResolverAuthority ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-medium text-cyan-300">
                <Bot className="h-3 w-3" /> Auto-Oracle
              </span>
            ) : (
              <span className="rounded-md bg-slate-800/80 px-1.5 py-0.5 text-[10px] text-slate-400">
                Auth {shortenAddress(market.authority, 3)}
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
              Resolved: {winner?.toUpperCase()}
            </span>
          ) : expired ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
              <Scale className="h-3 w-3" /> Awaiting Resolution
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] font-medium text-emerald-300 tabular-nums">
              <Clock className="h-3 w-3" /> {formatCountdown(secondsLeft)}
            </span>
          )}
        </div>

        {/* Title / Predicate */}
        <h3 className="mb-2 line-clamp-2 text-sm font-semibold leading-snug text-white">
          {spec
            ? `${spec.asset}/USD ${spec.operator} ${formatStrikeUsd(spec.asset, spec.strike)}`
            : market.name}
        </h3>
        {spec && (
          <p className="mb-3 truncate font-mono text-[10px] text-slate-500" title={market.name}>
            {market.name}
          </p>
        )}

        {/* Live Spot vs Strike Box */}
        {spec && market.spotPrice !== null && (
          <div className="mb-3 flex items-center justify-between rounded-xl border border-slate-800/80 bg-slate-950/60 px-3 py-2 text-xs">
            <div>
              <div className="text-[10px] uppercase tracking-wider text-slate-500">
                Oracle Spot
              </div>
              <div className="font-mono font-semibold text-slate-100 tabular-nums">
                {formatUsd(spec.asset, market.spotPrice)}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[10px] uppercase tracking-wider text-slate-500">
                vs Strike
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
                ({market.impliedWinnerNow?.toUpperCase()})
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
            {fairPct !== null && !resolved && !expired && (
              <span className="font-mono text-[10px] text-cyan-300" title="Black-Scholes digital option fair probability Φ(d2)">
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

      {/* Footer Metrics + Action */}
      <div className="mt-2 flex items-center justify-between border-t border-slate-800/80 pt-3">
        <div className="text-[11px] text-slate-400 tabular-nums">
          <span>
            Pool TVL{" "}
            <strong className="text-slate-200">
              {livePoolValueUsdc.toFixed(2)} {collateralSymbol}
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

        <button
          type="button"
          onClick={() => onOpenTrade(market)}
          className="inline-flex items-center gap-1 rounded-xl bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-400/30 transition-all hover:bg-emerald-500 hover:text-slate-950"
        >
          {resolved ? (
            <>
              Claim <ArrowUpRight className="h-3.5 w-3.5" />
            </>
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
  );
}
