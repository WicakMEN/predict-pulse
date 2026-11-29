import { Award, BarChart3, ExternalLink, Flame, Layers, ShieldCheck, TrendingUp, Users } from "lucide-react";
import { solscanAccountUrl } from "@pm-amm/sdk";
import { shortenAddress, type ClusterConfig } from "@predict-pulse/shared";
import type {
  ProgramActivityStats,
  PulseMarketView,
  PulseVaultView,
  ResolutionProofView,
} from "../lib/market-client";
import {
  computeProtocolTractionSummary,
  formatHumanMarketQuestion,
} from "../lib/ux-helpers";

interface TractionStatsPanelProps {
  markets: PulseMarketView[];
  vaults: PulseVaultView[];
  resolutions: ResolutionProofView[];
  activityStats: ProgramActivityStats | null;
  clusterConfig: ClusterConfig;
  nowSecs: number;
  onSelectMarket: (market: PulseMarketView) => void;
}

export function TractionStatsPanel({
  markets,
  vaults,
  resolutions,
  activityStats,
  clusterConfig,
  nowSecs,
  onSelectMarket,
}: TractionStatsPanelProps) {
  const summary = computeProtocolTractionSummary(markets, vaults, resolutions, nowSecs);
  const programSolscan =
    activityStats?.programSolscanUrl ??
    solscanAccountUrl(clusterConfig.programId.toBase58(), clusterConfig.cluster);

  return (
    <div className="space-y-6">
      {/* KPI Header Grid */}
      <div className="rounded-2xl border border-slate-800 bg-gradient-to-br from-[#0c1424] to-[#090e19] p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-white">
              <TrendingUp className="h-4 w-4 text-emerald-400" />
              Live On-Chain Traction &amp; Ecosystem Telemetry
            </h2>
            <p className="text-xs text-slate-400">
              Verified directly from Solana{" "}
              <span className="uppercase">{clusterConfig.cluster}</span> pm-AMM state &amp;
              program signatures — zero mocked numbers.
            </p>
          </div>
          <a
            href={programSolscan}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs text-cyan-300 hover:bg-slate-800"
          >
            Program {shortenAddress(clusterConfig.programId.toBase58(), 5)}{" "}
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
            <div className="text-[10px] uppercase text-slate-500">Live Markets</div>
            <div className="mt-1 font-mono text-xl font-bold text-emerald-300 tabular-nums">
              {summary.liveMarketsCount}
            </div>
            <div className="text-[10px] text-slate-500">
              {summary.totalMarketsCount} scoped pools
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
            <div className="text-[10px] uppercase text-slate-500">Active Pool TVL</div>
            <div className="mt-1 font-mono text-xl font-bold text-white tabular-nums">
              ${summary.liveTvlUsdc.toLocaleString("en-US", { maximumFractionDigits: 2 })}
            </div>
            <div className="text-[10px] text-slate-500">
              {clusterConfig.collateralSymbol} reserves
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
            <div className="text-[10px] uppercase text-slate-500">Unique Builders</div>
            <div className="mt-1 font-mono text-xl font-bold text-cyan-300 tabular-nums">
              {summary.uniqueCreatorsCount}
            </div>
            <div className="text-[10px] text-slate-500">distinct authorities</div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
            <div className="text-[10px] uppercase text-slate-500">Crowd Vaults</div>
            <div className="mt-1 font-mono text-xl font-bold text-sky-300 tabular-nums">
              {summary.vaultsCount}
            </div>
            <div className="text-[10px] text-slate-500">
              ${summary.vaultCommittedUsdc.toFixed(1)} committed
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
            <div className="text-[10px] uppercase text-slate-500">Settled Markets</div>
            <div className="mt-1 font-mono text-xl font-bold text-amber-300 tabular-nums">
              {summary.resolvedCount}
            </div>
            <div className="text-[10px] text-slate-500">
              {resolutions.length} SHA-256 proofs
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
            <div className="text-[10px] uppercase text-slate-500">Program Txs (24h)</div>
            <div className="mt-1 font-mono text-xl font-bold text-emerald-300 tabular-nums">
              {activityStats ? activityStats.txsLast24h : "—"}
            </div>
            <div className="text-[10px] text-slate-500">
              {activityStats
                ? `${activityStats.confirmedTxCount}/${activityStats.sampledTxCount} confirmed`
                : "syncing chain logs"}
            </div>
          </div>
        </div>
      </div>

      {/* Leaderboards: Active Pools & Builders */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Top Pools */}
        <div className="rounded-2xl border border-slate-800 bg-[#0b111c] p-5">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-white">
            <Flame className="h-4 w-4 text-amber-400" />
            Deepest Live pm-AMM Pools
          </h3>
          {summary.topTvlMarkets.length === 0 ? (
            <p className="text-xs text-slate-400">No live pools active right now.</p>
          ) : (
            <div className="space-y-2">
              {summary.topTvlMarkets.map((m, idx) => (
                <button
                  key={m.marketPda}
                  type="button"
                  onClick={() => onSelectMarket(m)}
                  className="flex w-full items-center justify-between gap-3 rounded-xl border border-slate-800/80 bg-slate-950/60 px-3.5 py-2.5 text-left transition-colors hover:border-emerald-500/40 hover:bg-slate-900"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-slate-500">
                        #{idx + 1}
                      </span>
                      <span className="truncate text-xs font-semibold text-white">
                        {formatHumanMarketQuestion(m.oracleSpec, m.name)}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-400">
                      YES {(m.state.price * 100).toFixed(1)}% • NO{" "}
                      {((1 - m.state.price) * 100).toFixed(1)}%
                    </div>
                  </div>
                  <div className="shrink-0 text-right font-mono tabular-nums">
                    <div className="text-xs font-bold text-emerald-300">
                      {m.poolValueUsdc.toFixed(2)} {clusterConfig.collateralSymbol}
                    </div>
                    <div className="text-[10px] text-cyan-300">Trade →</div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Creator / Market Maker Leaderboard */}
        <div className="rounded-2xl border border-slate-800 bg-[#0b111c] p-5">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-white">
            <Award className="h-4 w-4 text-cyan-400" />
            Active Market Builders Leaderboard
          </h3>
          {summary.creatorLeaderboard.length === 0 ? (
            <p className="text-xs text-slate-400">No creator activity found yet.</p>
          ) : (
            <div className="space-y-2">
              {summary.creatorLeaderboard.map((row, idx) => (
                <div
                  key={row.authority}
                  className="flex items-center justify-between gap-3 rounded-xl border border-slate-800/80 bg-slate-950/60 px-3.5 py-2.5 text-xs"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-slate-800 font-mono text-[11px] font-bold text-emerald-300">
                      {idx + 1}
                    </span>
                    <div>
                      <a
                        href={solscanAccountUrl(row.authority, clusterConfig.cluster)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-mono font-semibold text-white hover:text-cyan-300"
                      >
                        {shortenAddress(row.authority, 5)}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                      <div className="text-[11px] text-slate-400">
                        {row.livePools} live • {row.resolvedPools} settled • {row.vaultCount}{" "}
                        vaults
                      </div>
                    </div>
                  </div>
                  <div className="font-mono font-bold text-cyan-300 tabular-nums">
                    ${row.totalTvlUsdc.toFixed(2)} TVL
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Why pm-AMM Technical Edge Summary */}
      <div className="rounded-2xl border border-slate-800 bg-[#0b111c] p-5">
        <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-white">
          <BarChart3 className="h-4 w-4 text-emerald-400" />
          Why PredictPulse Needs Paradigm pm-AMM (vs Order Books &amp; x·y=k)
        </h3>
        <div className="grid grid-cols-1 gap-3 text-xs text-slate-300 md:grid-cols-3">
          <div className="rounded-xl border border-slate-800/80 bg-slate-950/50 p-3.5">
            <div className="mb-1 flex items-center gap-1.5 font-semibold text-emerald-300">
              <Layers className="h-3.5 w-3.5" /> Safe 5–60m Liquidity
            </div>
            Constant-product AMMs (`x·y=k`) bleed LP capital right before expiry, while CLOB
            order books go empty on short crypto strikes. Time-decaying{" "}
            <code className="text-cyan-300">L_eff(t) = L₀√(T−t)</code> keeps LVR uniform.
          </div>
          <div className="rounded-xl border border-slate-800/80 bg-slate-950/50 p-3.5">
            <div className="mb-1 flex items-center gap-1.5 font-semibold text-cyan-300">
              <ShieldCheck className="h-3.5 w-3.5" /> Solving Manual Resolution
            </div>
            Core `@pm-amm/sdk` leaves `resolveMarket` manual. PredictPulse adds 4–5 source
            median consensus (Pyth on-chain, Jupiter v3, DeFiLlama, CoinGecko) with spread &amp;
            staleness guards.
          </div>
          <div className="rounded-xl border border-slate-800/80 bg-slate-950/50 p-3.5">
            <div className="mb-1 flex items-center gap-1.5 font-semibold text-amber-300">
              <Users className="h-3.5 w-3.5" /> Viral 1-Tap Crowd Flywheel
            </div>
            1-Tap Burner onboarding + Commitment Vault crowdfunding + X call sharing convert
            passive viewers into active on-chain traders in under 10 seconds.
          </div>
        </div>
      </div>
    </div>
  );
}
