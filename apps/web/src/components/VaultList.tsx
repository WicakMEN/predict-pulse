import { useEffect, useState } from "react";
import type { PmAmmClient } from "@pm-amm/sdk";
import { PublicKey } from "@solana/web3.js";
import {
  ArrowRight,
  Clock,
  ExternalLink,
  Rocket,
  RotateCcw,
  Users,
} from "lucide-react";
import {
  ORACLE_FEEDS,
  deriveVaultTiming,
  formatCollateralAmount,
  formatCountdown,
  formatStrikeUsd,
  type ClusterConfig,
  type VaultPhase,
} from "@predict-pulse/shared";
import {
  sendRefundCommitWithCollateral,
  sendVaultCommitWithCollateral,
} from "../lib/collateral-tx";
import {
  fetchUserVaultPositionsBatch,
  formatOnChainError,
  type PulseVaultView,
  type UserVaultPosition,
} from "../lib/market-client";
import { formatUsd } from "./OracleTickerStrip";
import { useLiveClockSecs } from "../hooks/useClock";

interface VaultListProps {
  vaults: PulseVaultView[];
  client: PmAmmClient | null;
  readClient: PmAmmClient;
  activePubkey: string | null;
  collateralBalance: number | null;
  includeAllDevnet: boolean;
  clusterConfig: ClusterConfig;
  nowSecs?: number;
  onRefreshAll: () => Promise<void>;
  onOpenMarketByPda: (marketPda: string) => void;
  onOpenLaunchVault: () => void;
  onToggleIncludeAll: () => void;
  onNotify: (kind: "success" | "error" | "info", msg: string, txSig?: string) => void;
}

const PHASE_BADGE_CLASSES: Record<VaultPhase, string> = {
  committing: "bg-cyan-500/15 text-cyan-300 ring-1 ring-cyan-400/30",
  ready_to_launch: "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/40",
  launched: "bg-sky-500/15 text-sky-300 ring-1 ring-sky-400/30",
  refundable: "bg-amber-500/15 text-amber-300 ring-1 ring-amber-400/30",
  expired: "bg-slate-800 text-slate-400 ring-1 ring-slate-700",
};

export function VaultList(props: VaultListProps) {
  const {
    vaults,
    client,
    readClient,
    activePubkey,
    collateralBalance,
    includeAllDevnet,
    clusterConfig,
    onRefreshAll,
    onOpenMarketByPda,
    onOpenLaunchVault,
    onToggleIncludeAll,
    onNotify,
  } = props;
  const nowSecs = useLiveClockSecs(true);
  const isSolCollateral = clusterConfig.isNativeSolCollateral;
  const colDecimals = clusterConfig.collateralDecimals;
  const minCommit = isSolCollateral ? 0.01 : 1;

  const [commitAmounts, setCommitAmounts] = useState<Record<string, string>>({});
  const [positions, setPositions] = useState<Record<string, UserVaultPosition | null>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);

  useEffect(() => {
    if (!activePubkey || vaults.length === 0) {
      setPositions({});
      return;
    }
    let cancelled = false;
    const owner = new PublicKey(activePubkey);
    fetchUserVaultPositionsBatch(
      readClient,
      vaults.slice(0, 50).map((v) => v.vaultPda),
      owner,
      colDecimals,
    )
      .then((map) => {
        if (!cancelled) setPositions(map);
      })
      .catch(() => {
        if (!cancelled) setPositions({});
      });
    return () => {
      cancelled = true;
    };
  }, [activePubkey, vaults, readClient, colDecimals]);

  const execAction = async (
    key: string,
    label: string,
    fn: () => Promise<string>,
  ) => {
    if (!client) {
      onNotify("error", "Connect a wallet or wait for burner wallet to finish funding");
      return;
    }
    setBusyKey(key);
    try {
      const sig = await fn();
      onNotify("success", `${label} succeeded!`, sig);
      await onRefreshAll();
    } catch (err) {
      onNotify("error", `${label} failed: ${formatOnChainError(err)}`);
    } finally {
      setBusyKey(null);
    }
  };

  if (vaults.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-[#0b111c] p-10 text-center">
        <Users className="mx-auto mb-3 h-8 w-8 text-cyan-400/70" />
        <h3 className="text-base font-semibold text-white">
          No Oracle Commitment Vaults Yet
        </h3>
        <p className="mx-auto mt-1 max-w-md text-xs text-slate-400">
          Launch a Crowd Commitment Vault in the Launch Studio to let users crowdfund
          liquidity, set opening YES/NO odds by commitment ratio, and automatically become
          pm-AMM LPs upon launch.
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <button
            type="button"
            onClick={onOpenLaunchVault}
            className="rounded-xl bg-cyan-400 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-300"
          >
            Create Commitment Vault
          </button>
          {!includeAllDevnet && (
            <button
              type="button"
              onClick={onToggleIncludeAll}
              className="rounded-xl border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800"
            >
              Browse All {clusterConfig.cluster} Vaults
            </button>
          )}
        </div>
      </div>
    );
  }

  const expectedCollateralMint = clusterConfig.collateralMint.toBase58();

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-cyan-500/25 bg-cyan-500/5 px-4 py-2.5 text-xs text-slate-300">
        <strong className="text-cyan-300">How Crowd Vaults work:</strong> Commit{" "}
        {clusterConfig.collateralSymbol} to YES or NO before a market launches. Once the
        funding goal is hit, anyone launches the pool and committers automatically receive
        pm-AMM LP shares (or 100% refund if underfunded).
      </div>
      {!client && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
          Wallet not connected — connect an Extension wallet or switch to 1-Tap Burner in
          the header to commit, launch, or claim Commitment Vault positions.
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {vaults.map((v) => {
          const commitAmountStr =
            commitAmounts[v.vaultPda] ?? (isSolCollateral ? "0.1" : "5");
          const commitAmount = Number(commitAmountStr);
          const pos = positions[v.vaultPda] ?? null;
          const liveTiming = deriveVaultTiming(v.state, nowSecs);
          const commitLeft = liveTiming.commitSecondsLeft;
          const marketLeft = liveTiming.marketSecondsLeft;
          const yesCommitPct = v.state.impliedPriceBps / 100;
          const spec = v.oracleSpec;
          const collateralMismatch = v.collateralMint !== expectedCollateralMint;

          return (
            <div
              key={v.vaultPda}
              className="flex flex-col justify-between rounded-2xl border border-slate-800/90 bg-[#0b111c] p-5"
            >
            <div>
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {spec && (
                    <span
                      className="rounded-md px-2 py-0.5 text-[11px] font-bold text-slate-950"
                      style={{
                        backgroundColor: ORACLE_FEEDS[spec.asset].accentColor,
                      }}
                    >
                      {spec.asset} Vault
                    </span>
                  )}
                  <span
                    className={`rounded-md px-2 py-0.5 text-[10px] font-semibold uppercase ${PHASE_BADGE_CLASSES[liveTiming.phase]}`}
                  >
                    {liveTiming.phase.replace(/_/g, " ")}
                  </span>
                  {collateralMismatch && (
                    <span className="rounded-md bg-amber-500/15 px-2 py-0.5 text-[10px] text-amber-300">
                      Other Mint
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 font-mono text-[11px] text-slate-400">
                  <Clock className="h-3.5 w-3.5 text-cyan-400" />
                  {v.state.launched
                    ? `Market: ${formatCountdown(marketLeft)}`
                    : `Commit: ${formatCountdown(commitLeft)}`}
                </div>
              </div>

              <h3 className="mb-1 text-sm font-bold text-white">
                {spec
                  ? `${spec.asset}/USD ${spec.operator} ${formatStrikeUsd(spec.asset, spec.strike)}`
                  : v.name}
              </h3>
              <p className="mb-3 truncate font-mono text-[10px] text-slate-500">
                {v.name}
              </p>

              {/* Funding Progress */}
              <div className="mb-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                <div className="mb-1.5 flex items-center justify-between text-xs tabular-nums">
                  <span className="text-slate-400">
                    Committed{" "}
                    <strong className="text-white">
                      {formatCollateralAmount(v.state.totalUsdc, colDecimals)} /{" "}
                      {formatCollateralAmount(v.state.minTotalUsdc, colDecimals)}{" "}
                      {clusterConfig.collateralSymbol}
                    </strong>
                  </span>
                  <span className="font-mono text-emerald-300">
                    {v.state.progressPct.toFixed(0)}%
                  </span>
                </div>
                <div className="mb-2 h-2 overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full bg-gradient-to-r from-emerald-400 to-cyan-400"
                    style={{ width: `${v.state.progressPct}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-400 tabular-nums">
                  <span>
                    YES: {formatCollateralAmount(v.state.yesTotalUsdc, colDecimals)} (
                    {yesCommitPct.toFixed(1)}%)
                  </span>
                  {spec && v.spotPrice && (
                    <span className="font-mono text-slate-300">
                      Spot {formatUsd(spec.asset, v.spotPrice)}
                    </span>
                  )}
                  <span>
                    NO: {formatCollateralAmount(v.state.noTotalUsdc, colDecimals)} (
                    {(100 - yesCommitPct).toFixed(1)}%)
                  </span>
                </div>
              </div>

              {pos && pos.totalUsdc > 0 && (
                <div className="mb-3 rounded-lg border border-cyan-500/20 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-200 tabular-nums">
                  Your Commit:{" "}
                  <strong>{formatCollateralAmount(pos.totalUsdc, colDecimals)}</strong>{" "}
                  {clusterConfig.collateralSymbol} (YES{" "}
                  {formatCollateralAmount(pos.yesAmountUsdc, colDecimals)} / NO{" "}
                  {formatCollateralAmount(pos.noAmountUsdc, colDecimals)}) •{" "}
                  {pos.claimed ? "LP Shares Claimed" : "Unclaimed"}
                </div>
              )}
            </div>

            {/* Actions */}
            <div className="space-y-2 border-t border-slate-800 pt-3">
              {!liveTiming.commitEnded && !v.state.launched && (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="number"
                      min={minCommit}
                      step="any"
                      value={commitAmountStr}
                      onChange={(e) =>
                        setCommitAmounts((prev) => ({
                          ...prev,
                          [v.vaultPda]: e.target.value,
                        }))
                      }
                      className="w-24 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-2 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={
                        busyKey === v.vaultPda ||
                        !client ||
                        collateralMismatch ||
                        !Number.isFinite(commitAmount) ||
                        commitAmount < minCommit ||
                        (collateralBalance !== null && commitAmount > collateralBalance)
                      }
                      onClick={() =>
                        execAction(v.vaultPda, "Commit YES to Vault", () =>
                          sendVaultCommitWithCollateral(
                            client!,
                            new PublicKey(v.vaultPda),
                            "yes",
                            commitAmount,
                            v.collateralMint,
                          ),
                        )
                      }
                      className="flex-1 rounded-xl bg-emerald-500/20 px-3 py-2 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-400/30 hover:bg-emerald-500 hover:text-slate-950 disabled:opacity-40"
                    >
                      Commit YES
                    </button>
                    <button
                      type="button"
                      disabled={
                        busyKey === v.vaultPda ||
                        !client ||
                        collateralMismatch ||
                        !Number.isFinite(commitAmount) ||
                        commitAmount < minCommit ||
                        (collateralBalance !== null && commitAmount > collateralBalance)
                      }
                      onClick={() =>
                        execAction(v.vaultPda, "Commit NO to Vault", () =>
                          sendVaultCommitWithCollateral(
                            client!,
                            new PublicKey(v.vaultPda),
                            "no",
                            commitAmount,
                            v.collateralMint,
                          ),
                        )
                      }
                      className="flex-1 rounded-xl bg-rose-500/20 px-3 py-2 text-xs font-semibold text-rose-300 ring-1 ring-rose-400/30 hover:bg-rose-500 hover:text-white disabled:opacity-40"
                    >
                      Commit NO
                    </button>
                  </div>
                  {collateralBalance !== null &&
                    Number.isFinite(commitAmount) &&
                    commitAmount > collateralBalance && (
                      <div className="text-[11px] text-rose-300">
                        Commit exceeds your available{" "}
                        {formatCollateralAmount(collateralBalance, colDecimals)}{" "}
                        {clusterConfig.collateralSymbol}.
                      </div>
                    )}
                </div>
              )}

              {liveTiming.canLaunch && (
                <button
                  type="button"
                  disabled={busyKey === v.vaultPda || !client || collateralMismatch}
                  onClick={() =>
                    execAction(v.vaultPda, "Launch Vault Market", async () => {
                      const res = await client!.send.launchVaultMarket(
                        new PublicKey(v.vaultPda),
                      );
                      return res.signature;
                    })
                  }
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-400 to-cyan-400 py-2.5 text-xs font-bold text-slate-950 disabled:opacity-40"
                >
                  <Rocket className="h-4 w-4" />
                  Launch pm-AMM Market (Permissionless)
                </button>
              )}

              {v.state.launched && v.marketPda && (
                <div className="flex flex-wrap gap-2">
                  {pos && pos.totalUsdc > 0 && !pos.claimed && (
                    <button
                      type="button"
                      disabled={busyKey === v.vaultPda || !client}
                      onClick={() =>
                        execAction(v.vaultPda, "Claim Committer LP Position", () =>
                          client!.send.claimCommitter(
                            new PublicKey(v.vaultPda),
                            new PublicKey(v.marketPda!),
                          ),
                        )
                      }
                      className="flex-1 rounded-xl bg-cyan-400 px-3 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-300 disabled:opacity-40"
                    >
                      Claim LP Shares
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onOpenMarketByPda(v.marketPda!)}
                    className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-400/30 hover:bg-emerald-500 hover:text-slate-950"
                  >
                    Open Market <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {liveTiming.canRefund && pos && pos.totalUsdc > 0 && !pos.claimed && (
                <button
                  type="button"
                  disabled={busyKey === v.vaultPda || !client || collateralMismatch}
                  onClick={() =>
                    execAction(v.vaultPda, "Refund Vault Commit", () =>
                      sendRefundCommitWithCollateral(
                        client!,
                        new PublicKey(v.vaultPda),
                        v.collateralMint,
                      ),
                    )
                  }
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/20 disabled:opacity-40"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Refund 1:1 Commit ({formatCollateralAmount(pos.totalUsdc, colDecimals)}{" "}
                  {clusterConfig.collateralSymbol})
                </button>
              )}

              <div className="flex justify-end">
                <a
                  href={v.solscanUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-cyan-300"
                >
                  Inspect Vault on Solscan <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>
          </div>
          );
        })}
      </div>
    </div>
  );
}
