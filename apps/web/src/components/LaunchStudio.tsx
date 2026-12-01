import { useEffect, useMemo, useState } from "react";
import type { PmAmmClient } from "@pm-amm/sdk";
import { Bot, Rocket, Sparkles, Users, Wallet } from "lucide-react";
import {
  ORACLE_ASSET_LIST,
  ORACLE_FEEDS,
  computeDigitalOptionBps,
  formatCollateralAmount,
  formatPulseMarketName,
  roundStrikeForAsset,
  safeMarketDurationSecs,
  type ClusterConfig,
  type CollateralKind,
  type OracleConsensusResult,
  type OracleOperator,
  type PulseAssetSymbol,
} from "@predict-pulse/shared";
import {
  sendCreateMarketWithCollateral,
  sendCreateVaultWithCollateral,
} from "../lib/collateral-tx";
import {
  createMarketViaResolver,
  createVaultViaResolver,
  formatOnChainError,
  type ResolverHealthView,
} from "../lib/market-client";
import { formatUsd } from "./OracleTickerStrip";

interface LaunchStudioProps {
  prices: Record<PulseAssetSymbol, OracleConsensusResult> | null;
  client: PmAmmClient | null;
  collateralBalance: number | null;
  solBalance: number | null;
  initialMode?: "market" | "vault";
  clusterConfig: ClusterConfig;
  onCollateralKindChange: (kind: CollateralKind) => void;
  resolverUrl: string;
  viaResolver: boolean;
  resolverHealth: ResolverHealthView | null;
  onCreated: (tab: "markets" | "vaults") => Promise<void>;
  onNotify: (kind: "success" | "error" | "info", msg: string, txSig?: string) => void;
}

export function LaunchStudio(props: LaunchStudioProps) {
  const {
    prices,
    client,
    collateralBalance,
    solBalance,
    initialMode = "market",
    clusterConfig,
    onCollateralKindChange,
    resolverUrl,
    viaResolver,
    resolverHealth,
    onCreated,
    onNotify,
  } = props;

  const isSolCollateral = clusterConfig.isNativeSolCollateral;
  const colDecimals = clusterConfig.collateralDecimals;
  const keeperHasSol = (resolverHealth?.balances?.sol ?? 0) >= (isSolCollateral ? 0.08 : 0.04);
  const keeperAllowsPublic = resolverHealth?.allowPublicMarketCreation ?? true;
  const keeperReady = viaResolver && keeperAllowsPublic && keeperHasSol;
  const maxPublicSeedUsdc = isSolCollateral ? 0.25 : resolverHealth?.maxPublicSeedUsdc ?? 25;
  const minMarketDeposit = isSolCollateral ? 0.02 : 1;
  const minVaultTarget = isSolCollateral ? 0.01 : 1;

  const [mode, setMode] = useState<"market" | "vault">(initialMode);
  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);
  const [asset, setAsset] = useState<PulseAssetSymbol>("SOL");
  const [operator, setOperator] = useState<OracleOperator>(">=");
  const [strikeStr, setStrikeStr] = useState("");
  const [strikeTouched, setStrikeTouched] = useState(false);
  const [durationSecs, setDurationSecs] = useState(900); // 15m
  const [commitDurationSecs, setCommitDurationSecs] = useState(120); // 2m
  const [depositUsdcStr, setDepositUsdcStr] = useState(isSolCollateral ? "0.1" : "15");
  const [minTotalStr, setMinTotalStr] = useState(isSolCollateral ? "0.1" : "10");
  useEffect(() => {
    setDepositUsdcStr(isSolCollateral ? "0.1" : "15");
    setMinTotalStr(isSolCollateral ? "0.1" : "10");
  }, [isSolCollateral]);
  const [authorityMode, setAuthorityMode] = useState<"keeper" | "wallet">(
    keeperReady ? "keeper" : "wallet",
  );
  const [authorityTouched, setAuthorityTouched] = useState(false);
  const [busy, setBusy] = useState(false);

  const spot = prices?.[asset]?.consensusPrice ?? 0;

  // Snap initial strike when switching assets or when spot first loads
  useEffect(() => {
    setStrikeTouched(false);
  }, [asset]);

  useEffect(() => {
    if (spot > 0 && !strikeTouched) {
      const snapped = roundStrikeForAsset(asset, spot);
      setStrikeStr(snapped.toFixed(ORACLE_FEEDS[asset].priceDecimals));
    }
  }, [asset, spot, strikeTouched]);

  useEffect(() => {
    if (!authorityTouched) {
      setAuthorityMode(keeperReady ? "keeper" : "wallet");
    }
  }, [keeperReady, authorityTouched]);

  const strike = Number(strikeStr);
  const fairBps = useMemo(() => {
    if (!spot || !Number.isFinite(strike) || strike <= 0) return 5000;
    return computeDigitalOptionBps({
      spot,
      strike,
      operator,
      durationSecs,
      annualVol: ORACLE_FEEDS[asset].defaultAnnualVol,
    });
  }, [spot, strike, operator, durationSecs, asset]);

  const preview = useMemo(() => {
    if (!Number.isFinite(strike) || strike <= 0) {
      return { name: null as string | null, error: "Enter a valid positive strike price" };
    }
    try {
      const endTs =
        Math.floor(Date.now() / 1000) +
        (mode === "vault" ? commitDurationSecs + durationSecs : durationSecs);
      return {
        name: formatPulseMarketName({
          asset,
          operator,
          strike,
          durationSecs,
          endTs,
        }),
        error: null as string | null,
      };
    } catch (err) {
      return {
        name: null as string | null,
        error: err instanceof Error ? err.message : "Invalid market name",
      };
    }
  }, [asset, operator, strike, durationSecs, commitDurationSecs, mode]);

  const depositUsdcNum = Number(depositUsdcStr);
  const minTotalNum = Number(minTotalStr);
  const walletDepositExceeds =
    mode === "market" &&
    authorityMode === "wallet" &&
    collateralBalance !== null &&
    Number.isFinite(depositUsdcNum) &&
    depositUsdcNum > collateralBalance;
  const invalidAmount =
    mode === "market"
      ? !Number.isFinite(depositUsdcNum) || depositUsdcNum < minMarketDeposit
      : !Number.isFinite(minTotalNum) || minTotalNum < minVaultTarget;
  const minWalletSol = mode === "market" ? 0.04 : 0.02;
  const walletMissingSol =
    authorityMode === "wallet" &&
    !clusterConfig.isMainnet &&
    solBalance !== null &&
    solBalance < minWalletSol;

  const applyOffset = (pct: number) => {
    if (spot <= 0) return;
    const raw = spot * (1 + pct / 100);
    const snapped = roundStrikeForAsset(asset, raw);
    setStrikeTouched(true);
    setStrikeStr(snapped.toFixed(ORACLE_FEEDS[asset].priceDecimals));
  };

  const handleSubmit = async () => {
    if (!Number.isFinite(strike) || strike <= 0) {
      onNotify("error", "Strike price must be a positive number");
      return;
    }

    setBusy(true);
    try {
      const effectiveDurationSecs =
        mode === "market" ? safeMarketDurationSecs(durationSecs) : durationSecs;
      const freshEndTs =
        Math.floor(Date.now() / 1000) +
        (mode === "vault"
          ? commitDurationSecs + durationSecs
          : effectiveDurationSecs);
      const freshName = formatPulseMarketName({
        asset,
        operator,
        strike,
        durationSecs,
        endTs: freshEndTs,
      });

      const collateralMintStr = clusterConfig.collateralMint.toBase58();

      if (mode === "market") {
        const depositUsdc = Number(depositUsdcStr);
        if (!Number.isFinite(depositUsdc) || depositUsdc < minMarketDeposit) {
          throw new Error(
            `Initial seed liquidity must be at least ${minMarketDeposit} ${clusterConfig.collateralSymbol}`,
          );
        }
        if (authorityMode === "keeper" && viaResolver) {
          const res = await createMarketViaResolver(resolverUrl, {
            asset,
            operator,
            strike,
            durationSecs,
            depositUsdc,
            collateralMint: collateralMintStr,
          });
          onNotify(
            "success",
            `Launched Auto-Resolved Pulse Market (${formatCollateralAmount(res.depositUsdc, colDecimals)} ${clusterConfig.collateralSymbol}): ${res.name}`,
            res.signature,
          );
        } else {
          if (!client) throw new Error("Wallet not connected");
          const res = await sendCreateMarketWithCollateral(client, {
            name: freshName,
            durationSecs: effectiveDurationSecs,
            initialPriceBps: fairBps,
            depositAmount: depositUsdc,
            collateralMintStr,
          });
          onNotify(
            "success",
            `Launched Self-Custody ${clusterConfig.collateralSymbol} Market: ${freshName}`,
            res.signature,
          );
        }
        await onCreated("markets");
      } else {
        const minTotalUsdc = Number(minTotalStr);
        if (!Number.isFinite(minTotalUsdc) || minTotalUsdc < minVaultTarget) {
          throw new Error(
            `Minimum vault target must be at least ${minVaultTarget} ${clusterConfig.collateralSymbol}`,
          );
        }
        if (authorityMode === "keeper" && viaResolver) {
          const res = await createVaultViaResolver(resolverUrl, {
            asset,
            operator,
            strike,
            commitDurationSecs,
            marketDurationSecs: durationSecs,
            minTotalUsdc,
            collateralMint: collateralMintStr,
          });
          onNotify(
            "success",
            `Created Oracle-Backed Commitment Vault: ${res.name}`,
            res.signature,
          );
        } else {
          if (!client) throw new Error("Wallet not connected");
          const res = await sendCreateVaultWithCollateral(client, {
            name: freshName,
            commitDurationSecs,
            marketDurationSecs: durationSecs,
            minTotal: minTotalUsdc,
            collateralMintStr,
          });
          onNotify(
            "success",
            `Created ${clusterConfig.collateralSymbol} Commitment Vault: ${freshName}`,
            res.signature,
          );
        }
        await onCreated("vaults");
      }
    } catch (err) {
      onNotify("error", formatOnChainError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl rounded-2xl border border-slate-800 bg-[#0b111c] p-6 shadow-xl">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
        <div>
          <h2 className="text-lg font-bold text-white">
            Pulse Market & Vault Launch Studio
          </h2>
          <p className="text-xs text-slate-400">
            Deterministic 64-byte on-chain predicates + Black-Scholes Φ(d2) fair odds seeding
          </p>
        </div>
        <div className="flex rounded-xl bg-slate-900 p-1 ring-1 ring-slate-800">
          <button
            type="button"
            onClick={() => setMode("market")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
              mode === "market"
                ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/30"
                : "text-slate-400"
            }`}
          >
            <Rocket className="h-3.5 w-3.5" />
            Instant Market
          </button>
          <button
            type="button"
            onClick={() => setMode("vault")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
              mode === "vault"
                ? "bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-400/30"
                : "text-slate-400"
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            Commitment Vault
          </button>
        </div>
      </div>

      <div className="space-y-5">
        {/* Stake / Collateral Currency Selector */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5">
          <div>
            <div className="text-xs font-semibold text-white">
              Betting Collateral Currency
            </div>
            <div className="text-[11px] text-slate-400">
              {isSolCollateral
                ? "Native SOL pools — auto-wraps SOL ↔ wSOL in 1 tx (1 winning share = 1.00 SOL)"
                : `Stable ${clusterConfig.isMainnet ? "Circle USDC" : "Demo mUSDC"} pools (1 winning share = 1.00 ${clusterConfig.collateralSymbol})`}
            </div>
          </div>
          <div className="flex rounded-lg bg-slate-900 p-0.5 ring-1 ring-slate-800">
            <button
              type="button"
              onClick={() => onCollateralKindChange("usdc")}
              className={`rounded-md px-3 py-1.5 text-xs font-bold transition-colors ${
                clusterConfig.collateralKind === "usdc"
                  ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/35"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {clusterConfig.isMainnet ? "USDC" : "mUSDC"}
            </button>
            <button
              type="button"
              onClick={() => onCollateralKindChange("sol")}
              className={`rounded-md px-3 py-1.5 text-xs font-bold transition-colors ${
                clusterConfig.collateralKind === "sol"
                  ? "bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-400/35"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              ◎ SOL
            </button>
          </div>
        </div>

        {/* Asset selector */}
        <div>
          <label className="mb-2 block text-xs font-medium text-slate-400">
            Underlying Asset
          </label>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {ORACLE_ASSET_LIST.map((feed) => {
              const p = prices?.[feed.symbol]?.consensusPrice ?? 0;
              return (
                <button
                  key={feed.symbol}
                  type="button"
                  onClick={() => setAsset(feed.symbol)}
                  className={`rounded-xl border p-3 text-left transition-all ${
                    asset === feed.symbol
                      ? "border-emerald-400/60 bg-emerald-500/10"
                      : "border-slate-800 bg-slate-950/60 hover:border-slate-700"
                  }`}
                >
                  <div className="text-xs font-bold text-white">{feed.pair}</div>
                  <div className="font-mono text-xs text-slate-400 tabular-nums">
                    {p > 0 ? formatUsd(feed.symbol, p) : "—"}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Operator & Strike */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-400">
              Condition
            </label>
            <div className="grid grid-cols-2 gap-2">
              {([">=", "<="] as const).map((op) => (
                <button
                  key={op}
                  type="button"
                  onClick={() => setOperator(op)}
                  className={`rounded-xl py-2.5 font-mono text-sm font-bold ${
                    operator === op
                      ? "bg-cyan-400 text-slate-950"
                      : "bg-slate-900 text-slate-300 ring-1 ring-slate-800"
                  }`}
                >
                  {op}
                </button>
              ))}
            </div>
          </div>

          <div className="sm:col-span-2">
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <span className="font-medium text-slate-400">Target Strike (USD)</span>
              <div className="flex gap-1">
                {[-1, -0.25, 0, 0.25, 1].map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => applyOffset(pct)}
                    className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300 hover:bg-slate-700"
                  >
                    {pct === 0 ? "ATM" : `${pct > 0 ? "+" : ""}${pct}%`}
                  </button>
                ))}
              </div>
            </div>
            <input
              type="number"
              step="any"
              value={strikeStr}
              onChange={(e) => {
                setStrikeTouched(true);
                setStrikeStr(e.target.value);
              }}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 font-mono text-sm text-white focus:border-emerald-400 focus:outline-none"
            />
          </div>
        </div>

        {/* Duration */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-400">
              Market Trading Window
            </label>
            <div className="grid grid-cols-5 gap-1.5">
              {[
                { label: "5m", secs: 300 },
                { label: "10m", secs: 600 },
                { label: "15m", secs: 900 },
                { label: "30m", secs: 1800 },
                { label: "1h", secs: 3600 },
              ].map((d) => (
                <button
                  key={d.secs}
                  type="button"
                  onClick={() => setDurationSecs(d.secs)}
                  className={`rounded-lg py-2 font-mono text-xs font-semibold ${
                    durationSecs === d.secs
                      ? "bg-emerald-500 text-slate-950"
                      : "bg-slate-900 text-slate-300 ring-1 ring-slate-800"
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>

          {mode === "market" ? (
            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <label className="font-medium text-slate-400">
                  Bootstrap Liquidity ({clusterConfig.collateralSymbol})
                </label>
                {authorityMode === "keeper" && (
                  <span className="font-mono text-[10px] text-slate-500">
                    Keeper cap: {maxPublicSeedUsdc} {clusterConfig.collateralSymbol}
                  </span>
                )}
              </div>
              <input
                type="number"
                min={minMarketDeposit}
                step="any"
                value={depositUsdcStr}
                onChange={(e) => setDepositUsdcStr(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 font-mono text-sm text-white focus:border-emerald-400 focus:outline-none"
              />
              {authorityMode === "keeper" && Number(depositUsdcStr) > maxPublicSeedUsdc && (
                <p className="mt-1 text-[11px] text-amber-300">
                  Keeper caps public bootstrap liquidity at {maxPublicSeedUsdc}{" "}
                  {clusterConfig.collateralSymbol}.
                </p>
              )}
              {authorityMode === "wallet" &&
                collateralBalance !== null &&
                Number(depositUsdcStr) > collateralBalance && (
                  <p className="mt-1 text-[11px] text-rose-300">
                    Exceeds your wallet balance (
                    {formatCollateralAmount(collateralBalance, colDecimals)}{" "}
                    {clusterConfig.collateralSymbol}).
                  </p>
                )}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-400">
                  Commit Window
                </label>
                <select
                  value={commitDurationSecs}
                  onChange={(e) => setCommitDurationSecs(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white"
                >
                  <option value={60}>1 min (fast demo)</option>
                  <option value={120}>2 min</option>
                  <option value={300}>5 min</option>
                  <option value={900}>15 min</option>
                </select>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-400">
                  Min Target ({clusterConfig.collateralSymbol})
                </label>
                <input
                  type="number"
                  min={minVaultTarget}
                  step="any"
                  value={minTotalStr}
                  onChange={(e) => setMinTotalStr(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-white"
                />
              </div>
            </div>
          )}
        </div>

        {/* Authority / Auto-Resolution Selector */}
        <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
          <div className="mb-2 text-xs font-medium text-slate-300">
            Resolution Authority Mode
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              disabled={!keeperReady}
              onClick={() => {
                setAuthorityTouched(true);
                setAuthorityMode("keeper");
              }}
              className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition-all disabled:cursor-not-allowed ${
                authorityMode === "keeper" && keeperReady
                  ? "border-cyan-400/60 bg-cyan-500/10"
                  : "border-slate-800 bg-slate-900/50 opacity-60"
              }`}
            >
              <Bot className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" />
              <div>
                <div className="text-xs font-semibold text-white">
                  Oracle Keeper Auto-Resolve{" "}
                  {!viaResolver ? "(Offline)" : !keeperHasSol ? "(Needs SOL)" : ""}
                </div>
                <div className="text-[11px] text-slate-400">
                  Keeper pays creation rent & auto-settles at expiry via multi-oracle
                  median + SHA-256 proof.
                  {viaResolver && resolverHealth?.balances && (
                    <span className="mt-1 block font-mono text-[10px] text-slate-300">
                      Keeper: {resolverHealth.balances.sol.toFixed(4)} SOL |{" "}
                      {resolverHealth.balances.collateral.toFixed(2)}{" "}
                      {clusterConfig.collateralSymbol}
                    </span>
                  )}
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setAuthorityTouched(true);
                setAuthorityMode("wallet");
              }}
              className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition-all ${
                authorityMode === "wallet"
                  ? "border-emerald-400/60 bg-emerald-500/10"
                  : "border-slate-800 bg-slate-900/50"
              }`}
            >
              <Wallet className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
              <div>
                <div className="text-xs font-semibold text-white">
                  Direct Wallet Authority
                </div>
                <div className="text-[11px] text-slate-400">
                  Signed by your connected/burner wallet (~0.04 SOL rent). You resolve
                  after expiry.
                  {collateralBalance !== null && (
                    <span className="mt-1 block font-mono text-[10px] text-slate-300">
                      Wallet: {(solBalance ?? 0).toFixed(4)} SOL |{" "}
                      {collateralBalance.toFixed(2)} {clusterConfig.collateralSymbol}
                    </span>
                  )}
                </div>
              </div>
            </button>
          </div>
        </div>

        {/* Preview Strip */}
        <div
          className={`rounded-xl border p-3.5 text-xs ${
            preview.error
              ? "border-rose-500/30 bg-rose-500/10"
              : "border-emerald-500/20 bg-emerald-500/5"
          }`}
        >
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <span
              className={`inline-flex items-center gap-1 font-semibold ${
                preview.error ? "text-rose-300" : "text-emerald-300"
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" /> On-Chain Market Preview
            </span>
            {mode === "market" && (
              <span className="font-mono text-cyan-300">
                Black-Scholes Φ(d₂): {(fairBps / 100).toFixed(1)}% YES (σ=
                {(ORACLE_FEEDS[asset].defaultAnnualVol * 100).toFixed(0)}%)
              </span>
            )}
          </div>
          <div
            className={`font-mono text-[11px] ${
              preview.error ? "text-rose-200" : "text-slate-200"
            }`}
          >
            {preview.name ?? preview.error}
          </div>
        </div>

        {authorityMode === "wallet" && !client && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
            Connect an Extension wallet or switch to 1-Tap Burner in the header to sign
            direct creation transactions.
          </div>
        )}

        {walletMissingSol && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
            Active wallet has {(solBalance ?? 0).toFixed(4)} SOL (needs ~{minWalletSol}{" "}
            SOL for rent). Fund devnet SOL via{" "}
            <a
              href="https://faucet.solana.com"
              target="_blank"
              rel="noreferrer"
              className="font-mono underline hover:text-white"
            >
              faucet.solana.com
            </a>{" "}
            or switch to Extension wallet.
          </div>
        )}

        <button
          type="button"
          disabled={
            busy ||
            preview.error !== null ||
            invalidAmount ||
            walletDepositExceeds ||
            (authorityMode === "wallet" && !client) ||
            (authorityMode === "keeper" && !keeperReady)
          }
          onClick={handleSubmit}
          className="w-full rounded-xl bg-gradient-to-r from-emerald-400 to-cyan-400 py-3 text-sm font-bold text-slate-950 transition-opacity hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy
            ? "Submitting On-Chain..."
            : mode === "market"
              ? "Launch Micro-Duration Pulse Market"
              : "Open Crowd Commitment Vault"}
        </button>
      </div>
    </div>
  );
}
