import { solscanAccountUrl, solscanTxUrl } from "@pm-amm/sdk";
import { CheckCircle2, Cpu, ExternalLink, FileCheck2, Shield } from "lucide-react";
import type { ClusterConfig } from "@predict-pulse/shared";
import type { ResolutionProofView } from "../lib/market-client";
import { formatUsd } from "./OracleTickerStrip";

interface ProofsAndMathViewProps {
  resolutions: ResolutionProofView[];
  clusterConfig: ClusterConfig;
}

export function ProofsAndMathView({
  resolutions,
  clusterConfig,
}: ProofsAndMathViewProps) {
  return (
    <div className="space-y-6">
      {/* Architecture & Paradigm Math Overview */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="rounded-2xl border border-slate-800 bg-[#0b111c] p-5">
          <div className="mb-2 inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-400">
            <Cpu className="h-4 w-4" /> Dynamic pm-AMM Curve
          </div>
          <p className="text-xs leading-relaxed text-slate-300">
            Uses Paradigm&apos;s invariant{" "}
            <code className="text-cyan-300">P = Φ((y − x) / L_eff)</code> with
            time-decaying liquidity{" "}
            <code className="text-cyan-300">L_eff(t) = L₀·√(T − t)</code>. Uniform
            loss-versus-rebalancing (LVR) makes 5–60 minute crypto expiries safe for LPs,
            while <code className="text-cyan-300">dC_t</code> accrual streams residual
            collateral continuously.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#0b111c] p-5">
          <div className="mb-2 inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-cyan-400">
            <Shield className="h-4 w-4" /> Multi-Oracle Consensus
          </div>
          <p className="text-xs leading-relaxed text-slate-300">
            Solves manual pm-AMM resolution by decoding on-chain Pyth{" "}
            <code className="text-emerald-300">PriceUpdateV2</code> accounts alongside
            Jupiter v3, DeFiLlama, and CoinGecko. Stale feeds (&gt;300s) and high-spread
            divergences are rejected before computing the median outcome.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#0b111c] p-5">
          <div className="mb-2 inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-amber-300">
            <FileCheck2 className="h-4 w-4" /> Digital Option Seeding
          </div>
          <p className="text-xs leading-relaxed text-slate-300">
            Bridges spot/perps volatility directly into prediction odds via Black-Scholes
            binary digital option pricing{" "}
            <code className="text-emerald-300">
              P_YES = Φ((ln(S/K) − 0.5σ²T) / (σ√T))
            </code>{" "}
            using <code className="text-cyan-300">@pm-amm/sdk/math</code>{" "}
            <code className="text-cyan-300">capitalPhi</code>.
          </p>
        </div>
      </div>

      {/* Audit Ledger */}
      <div className="rounded-2xl border border-slate-800 bg-[#0b111c] p-5">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-white">
              Verifiable Auto-Resolution Audit Ledger
            </h3>
            <p className="text-xs text-slate-400">
              Cryptographic SHA-256 consensus proofs persisted for every oracle-resolved
              market
            </p>
          </div>
          <span className="rounded-full bg-slate-800 px-2.5 py-1 font-mono text-xs text-slate-300">
            {resolutions.length} resolved
          </span>
        </div>

        {resolutions.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-400">
            No markets auto-resolved by this keeper instance yet. Once any 5m–60m Pulse
            market expires, the keeper automatically resolves it on-chain and records its
            multi-source proof here.
          </div>
        ) : (
          <div className="space-y-3">
            {resolutions.map((r) => (
              <div
                key={r.id}
                className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-xs"
              >
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                        r.winningSide === "yes"
                          ? "bg-emerald-500/20 text-emerald-300"
                          : "bg-rose-500/20 text-rose-300"
                      }`}
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      {r.winningSide.toUpperCase()}
                    </span>
                    <span className="font-semibold text-white">{r.marketName}</span>
                  </div>
                  <div className="flex items-center gap-3 text-[11px]">
                    <a
                      href={solscanAccountUrl(r.marketPda, clusterConfig.cluster)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-slate-400 hover:text-white"
                    >
                      Market <ExternalLink className="h-3 w-3" />
                    </a>
                    <a
                      href={solscanTxUrl(r.txSignature, clusterConfig.cluster)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-cyan-300 hover:underline"
                    >
                      Resolve Tx <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>

                <div className="mb-2 grid grid-cols-2 gap-2 text-[11px] text-slate-300 sm:grid-cols-4 tabular-nums">
                  <div>
                    <span className="text-slate-500">Observed Median: </span>
                    <strong className="font-mono text-white">
                      {formatUsd(r.asset, r.consensusPrice)}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Rule: </span>
                    <strong className="font-mono">
                      {r.operator} ${r.strike}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Spread: </span>
                    <strong className="font-mono">{r.spreadPct.toFixed(3)}%</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">Resolved: </span>
                    <strong className="font-mono">
                      {new Date(r.resolvedAt * 1000).toISOString().slice(11, 19)} UTC
                    </strong>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5 mb-2">
                  {r.sources.map((s) => (
                    <span
                      key={s.source}
                      className="rounded bg-slate-900 px-2 py-0.5 font-mono text-[10px] text-emerald-300 ring-1 ring-slate-800"
                    >
                      {s.source}: {formatUsd(r.asset, s.price)}
                    </span>
                  ))}
                </div>

                <div className="truncate font-mono text-[10px] text-slate-500">
                  SHA-256 Proof: {r.sha256Proof}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
