import { useState } from "react";
import { solscanAccountUrl, solscanTxUrl } from "@pm-amm/sdk";
import { CheckCircle2, Cpu, ExternalLink, FileCheck2, Shield } from "lucide-react";
import {
  formatStrikeUsd,
  shortenAddress,
  type ClusterConfig,
} from "@predict-pulse/shared";
import type { PulseMarketView, ResolutionProofView } from "../lib/market-client";
import { formatUsd } from "./OracleTickerStrip";

interface ProofsAndMathViewProps {
  resolutions: ResolutionProofView[];
  markets: PulseMarketView[];
  clusterConfig: ClusterConfig;
  onOpenMarketByPda?: (marketPda: string) => void;
}

const SETTLED_PAGE_SIZE = 20;

export function ProofsAndMathView({
  resolutions,
  markets,
  clusterConfig,
  onOpenMarketByPda,
}: ProofsAndMathViewProps) {
  const [visibleSettledCount, setVisibleSettledCount] = useState(SETTLED_PAGE_SIZE);
  const proofPdaSet = new Set(resolutions.map((r) => r.marketPda));
  const settledOnChainOracleMarkets = markets.filter(
    (m) =>
      m.state.resolved &&
      m.state.winner !== null &&
      m.oracleSpec !== null &&
      !proofPdaSet.has(m.marketPda),
  );
  const visibleSettledMarkets = settledOnChainOracleMarkets.slice(0, visibleSettledCount);
  const totalSettledCount = resolutions.length + settledOnChainOracleMarkets.length;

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
            divergences (&gt;3.5%) are rejected before computing the median outcome.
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

      {/* Protocol Constants & Guardrails Strip */}
      <div className="grid grid-cols-2 gap-2.5 rounded-2xl border border-slate-800 bg-[#0b111c] p-4 text-xs sm:grid-cols-4">
        <div>
          <div className="text-[10px] uppercase text-slate-500">pm-AMM Program</div>
          <a
            href={solscanAccountUrl(
              clusterConfig.programId.toBase58(),
              clusterConfig.cluster,
            )}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-mono text-cyan-300 hover:underline"
          >
            {shortenAddress(clusterConfig.programId.toBase58(), 6)}{" "}
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
        <div>
          <div className="text-[10px] uppercase text-slate-500">
            Collateral ({clusterConfig.collateralSymbol})
          </div>
          <a
            href={solscanAccountUrl(
              clusterConfig.collateralMint.toBase58(),
              clusterConfig.cluster,
            )}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-mono text-emerald-300 hover:underline"
          >
            {shortenAddress(clusterConfig.collateralMint.toBase58(), 6)}{" "}
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
        <div>
          <div className="text-[10px] uppercase text-slate-500">Quorum &amp; Freshness</div>
          <div className="font-mono text-slate-200">≥ 2 sources • ≤ 300s age</div>
        </div>
        <div>
          <div className="text-[10px] uppercase text-slate-500">Spread Guard &amp; Fee</div>
          <div className="font-mono text-slate-200">≤ 3.5% spread • 2% USDC swap</div>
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
              Cryptographic SHA-256 consensus proofs from the keeper plus settled
              on-chain oracle markets
            </p>
          </div>
          <span className="rounded-full bg-slate-800 px-2.5 py-1 font-mono text-xs text-slate-300">
            {totalSettledCount} resolved
          </span>
        </div>

        {totalSettledCount === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-400">
            No settled oracle markets detected yet. Once any 5m–60m Pulse market expires,
            the keeper resolves it on-chain and records its multi-source SHA-256 proof
            here.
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
                    <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-medium text-cyan-300">
                      Keeper Proof
                    </span>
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
                      {r.operator} {formatStrikeUsd(r.asset, r.strike)}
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

                <div className="mb-2 flex flex-wrap gap-1.5">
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

            {visibleSettledMarkets.map((m) => (
              <div
                key={m.marketPda}
                className="rounded-xl border border-slate-800/90 bg-slate-950/50 p-4 text-xs"
              >
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                        m.state.winner === "yes"
                          ? "bg-emerald-500/20 text-emerald-300"
                          : "bg-rose-500/20 text-rose-300"
                      }`}
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      {m.state.winner?.toUpperCase()}
                    </span>
                    <span className="font-semibold text-white">{m.name}</span>
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
                      On-Chain Settled
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-[11px]">
                    {onOpenMarketByPda && (
                      <button
                        type="button"
                        onClick={() => onOpenMarketByPda(m.marketPda)}
                        className="font-medium text-emerald-300 hover:underline"
                      >
                        Claim / Inspect
                      </button>
                    )}
                    <a
                      href={m.solscanUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-cyan-300 hover:underline"
                    >
                      Solscan <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>
                {m.oracleSpec && (
                  <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-300 sm:grid-cols-3 tabular-nums">
                    <div>
                      <span className="text-slate-500">Rule: </span>
                      <strong className="font-mono">
                        {m.oracleSpec.asset}/USD {m.oracleSpec.operator}{" "}
                        {formatStrikeUsd(m.oracleSpec.asset, m.oracleSpec.strike)}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-500">Live Oracle Spot: </span>
                      <strong className="font-mono text-white">
                        {m.spotPrice !== null
                          ? formatUsd(m.oracleSpec.asset, m.spotPrice)
                          : "—"}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-500">Market End: </span>
                      <strong className="font-mono">
                        {new Date(m.endTs * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC
                      </strong>
                    </div>
                  </div>
                )}
              </div>
            ))}
            {settledOnChainOracleMarkets.length > visibleSettledMarkets.length && (
              <div className="pt-2 text-center">
                <button
                  type="button"
                  onClick={() =>
                    setVisibleSettledCount((prev) => prev + SETTLED_PAGE_SIZE)
                  }
                  className="rounded-xl border border-slate-700 bg-slate-900 px-4 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800"
                >
                  Show More Settled Markets ({visibleSettledMarkets.length} of{" "}
                  {settledOnChainOracleMarkets.length})
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
