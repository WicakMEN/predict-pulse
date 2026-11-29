import { useEffect, useState } from "react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import {
  Activity,
  Check,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  RefreshCw,
  RotateCcw,
  Settings2,
  ShieldCheck,
  Sparkles,
  Upload,
  Wallet,
  X,
} from "lucide-react";
import { maskRpcUrl, shortenAddress, type ClusterConfig } from "@predict-pulse/shared";
import type { BurnerStatus } from "../hooks/useBurnerWallet";
import type { BurnerBalances, FundBurnerResult } from "../lib/burner";
import type { ResolverHealthView } from "../lib/market-client";
import { getSavedRpcOverride, isValidHttpUrl, setSavedRpcOverride } from "../lib/env";

export type WalletMode = "burner" | "adapter";

interface WalletBarProps {
  clusterConfig: ClusterConfig;
  walletMode: WalletMode;
  onWalletModeChange: (mode: WalletMode) => void;
  activePubkey: string | null;
  burnerStatus: BurnerStatus;
  burnerError: string | null;
  burnerBalances: BurnerBalances | null;
  adapterBalances: BurnerBalances | null;
  lastFund: FundBurnerResult | null;
  resolverHealth: ResolverHealthView | null;
  viaResolver: boolean;
  onRefreshBalances: () => Promise<void>;
  onRefillBurner: () => Promise<FundBurnerResult | null>;
  onRefillAdapter?: () => Promise<FundBurnerResult | null>;
  onExportBurner: () => string | null;
  onImportBurner: (secret: string) => void;
  onResetBurner: () => void;
  onNotify: (kind: "success" | "error" | "info", msg: string) => void;
}

export function WalletBar(props: WalletBarProps) {
  const {
    clusterConfig,
    walletMode,
    onWalletModeChange,
    activePubkey,
    burnerStatus,
    burnerError,
    burnerBalances,
    adapterBalances,
    lastFund,
    resolverHealth,
    viaResolver,
    onRefreshBalances,
    onRefillBurner,
    onRefillAdapter,
    onExportBurner,
    onImportBurner,
    onResetBurner,
    onNotify,
  } = props;

  const [copied, setCopied] = useState(false);
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [showRpcModal, setShowRpcModal] = useState(false);
  const [importInput, setImportInput] = useState("");
  const [rpcInput, setRpcInput] = useState(() => getSavedRpcOverride());
  const [rpcError, setRpcError] = useState<string | null>(null);
  const [refilling, setRefilling] = useState(false);
  const [refreshingBal, setRefreshingBal] = useState(false);

  const balances = walletMode === "burner" ? burnerBalances : adapterBalances;
  const needsDevnetSol =
    !clusterConfig.isMainnet &&
    activePubkey !== null &&
    balances !== null &&
    balances.sol < 0.002;

  useEffect(() => {
    if (!showKeyModal && !showRpcModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowKeyModal(false);
        setShowRpcModal(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showKeyModal, showRpcModal]);

  const copyText = async (text: string, successMessage?: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      if (successMessage) onNotify("success", successMessage);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      onNotify("error", "Clipboard access blocked by browser — copy manually.");
    }
  };

  const handleCopy = async () => {
    if (!activePubkey) return;
    await copyText(activePubkey);
  };

  const handleRefreshBalances = async () => {
    setRefreshingBal(true);
    try {
      await onRefreshBalances();
    } finally {
      setRefreshingBal(false);
    }
  };

  const handleRefill = async (targetMode: WalletMode = walletMode) => {
    setRefilling(true);
    try {
      const res =
        targetMode === "burner"
          ? await onRefillBurner()
          : onRefillAdapter
            ? await onRefillAdapter()
            : null;
      if (!res) return;
      if (res.funded) {
        onNotify(
          "success",
          res.solSkipped
            ? `Faucet sent ${res.usdc} mUSDC (SOL reserve empty — use faucet.solana.com for gas)`
            : `Faucet funded ${res.usdc} mUSDC + ${res.sol} SOL`,
        );
      } else {
        onNotify("info", res.reason);
      }
    } finally {
      setRefilling(false);
    }
  };

  return (
    <>
      <header className="border-b border-slate-800/80 bg-[#070b12]/90 backdrop-blur-xl md:sticky md:top-0 md:z-30">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          {/* Brand + Cluster Status */}
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400/20 via-cyan-400/15 to-slate-900 ring-1 ring-emerald-400/40">
              <Activity className="h-5 w-5 text-emerald-400" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-base font-bold tracking-tight text-white">
                  PredictPulse
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-wider ${
                    clusterConfig.isMainnet
                      ? "bg-amber-500/15 text-amber-300 ring-1 ring-amber-400/30"
                      : "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/30"
                  }`}
                >
                  <span className="uppercase">{clusterConfig.cluster}</span> •{" "}
                  {clusterConfig.collateralSymbol}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                <button
                  type="button"
                  onClick={() => setShowRpcModal(true)}
                  className="inline-flex items-center gap-1 hover:text-cyan-300 transition-colors"
                  title="Configure custom RPC (OrbitFlare / Helius / QuickNode)"
                >
                  <Settings2 className="h-3 w-3" />
                  <span className="font-mono">{maskRpcUrl(clusterConfig.rpcUrl)}</span>
                </button>
                <span className="text-slate-600">•</span>
                <span
                  className={`inline-flex items-center gap-1 ${
                    viaResolver && resolverHealth?.ok
                      ? "text-emerald-400"
                      : "text-amber-300"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      viaResolver && resolverHealth?.ok
                        ? "bg-emerald-400 animate-pulse"
                        : "bg-amber-400"
                    }`}
                  />
                  {viaResolver && resolverHealth?.ok
                    ? "Oracle Keeper Live"
                    : "Direct RPC Mode"}
                </span>
              </div>
            </div>
          </div>

          {/* Wallet Controls */}
          <div className="flex flex-wrap items-center gap-2">
            {!clusterConfig.isMainnet && (
              <div className="flex rounded-lg bg-slate-900/90 p-0.5 ring-1 ring-slate-800">
                <button
                  type="button"
                  onClick={() => onWalletModeChange("burner")}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-all ${
                    walletMode === "burner"
                      ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/30"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  1-Tap Burner
                </button>
                <button
                  type="button"
                  onClick={() => onWalletModeChange("adapter")}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-all ${
                    walletMode === "adapter"
                      ? "bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-400/30"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <Wallet className="h-3.5 w-3.5" />
                  Extension
                </button>
              </div>
            )}

            {walletMode === "burner" && !clusterConfig.isMainnet ? (
              <div className="flex flex-wrap items-center gap-2 rounded-xl bg-slate-900/90 px-3 py-1.5 ring-1 ring-slate-800">
                {burnerStatus === "loading" || burnerStatus === "funding" ? (
                  <span className="text-xs text-cyan-300 animate-pulse">
                    {burnerStatus === "funding"
                      ? "Auto-funding burner..."
                      : "Initializing wallet..."}
                  </span>
                ) : burnerStatus === "error" ? (
                  <>
                    <span className="text-xs text-rose-400" title={burnerError ?? ""}>
                      Burner offline ({burnerError?.slice(0, 28)})
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleRefill("burner")}
                      disabled={refilling}
                      className="rounded-md bg-emerald-500/15 px-2 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
                      title="Retry faucet"
                    >
                      {refilling ? "..." : "Retry"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowKeyModal(true)}
                      className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                      title="Export / Import / Reset Burner Key"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                    </button>
                  </>
                ) : (
                  <>
                    <div className="flex items-center gap-2 text-xs tabular-nums">
                      <span className="font-semibold text-emerald-300">
                        {(balances?.usdc ?? 0).toFixed(2)} {clusterConfig.collateralSymbol}
                      </span>
                      <span className="text-slate-600">|</span>
                      <span
                        className={
                          (balances?.sol ?? 0) < 0.002
                            ? "font-semibold text-amber-300"
                            : "text-slate-300"
                        }
                      >
                        {(balances?.sol ?? 0).toFixed(4)} SOL
                      </span>
                    </div>

                    {activePubkey && (
                      <button
                        type="button"
                        onClick={handleCopy}
                        className="inline-flex items-center gap-1 rounded-md bg-slate-800/90 px-2 py-1 font-mono text-[11px] text-slate-300 hover:bg-slate-700"
                        title="Copy wallet address"
                      >
                        {shortenAddress(activePubkey)}
                        {copied ? (
                          <Check className="h-3 w-3 text-emerald-400" />
                        ) : (
                          <Copy className="h-3 w-3 text-slate-400" />
                        )}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => void handleRefill("burner")}
                      disabled={refilling}
                      className="rounded-md bg-emerald-500/15 px-2 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
                      title="Request mUSDC (+ SOL if available) from devnet faucet"
                    >
                      {refilling ? "..." : "Faucet"}
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleRefreshBalances()}
                      disabled={refreshingBal}
                      className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200 disabled:opacity-50"
                      title="Refresh balances"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${refreshingBal ? "animate-spin" : ""}`} />
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowKeyModal(true)}
                      className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                      title="Export / Import / Reset Burner Key"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                {activePubkey && balances && (
                  <div className="flex items-center gap-2 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs tabular-nums ring-1 ring-slate-800">
                    <span className="font-semibold text-emerald-300">
                      {balances.usdc.toFixed(2)} {clusterConfig.collateralSymbol}
                    </span>
                    <span className="text-slate-600">|</span>
                    <span
                      className={
                        !clusterConfig.isMainnet && balances.sol < 0.002
                          ? "font-semibold text-amber-300"
                          : "text-slate-300"
                      }
                    >
                      {balances.sol.toFixed(4)} SOL
                    </span>
                    {!clusterConfig.isMainnet && onRefillAdapter && (
                      <button
                        type="button"
                        onClick={() => void handleRefill("adapter")}
                        disabled={refilling}
                        className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
                        title="Request devnet mUSDC for connected wallet"
                      >
                        {refilling ? "..." : "Faucet"}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleRefreshBalances()}
                      disabled={refreshingBal}
                      className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200 disabled:opacity-50"
                      title="Refresh balances"
                    >
                      <RefreshCw className={`h-3 w-3 ${refreshingBal ? "animate-spin" : ""}`} />
                    </button>
                  </div>
                )}
                <WalletMultiButton />
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Helpful Devnet SOL Reserve Alert (non-sticky so mobile scroll stays roomy) */}
      {needsDevnetSol && (
        <div className="border-b border-amber-500/20 bg-amber-500/10 px-4 py-2">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 text-xs text-amber-200">
            <span>
              <strong>Devnet SOL needed for tx fees:</strong>{" "}
              {lastFund && lastFund.funded && lastFund.solSkipped
                ? `pm-AMM faucet dripped ${lastFund.usdc} mUSDC (${lastFund.solSkipped === "reserve" ? "SOL faucet reserve empty" : `${lastFund.solSkipped} SOL skipped`}). `
                : "Current SOL balance is 0. "}
              Send ~0.05 devnet SOL to{" "}
              <code className="break-all rounded bg-black/30 px-1.5 py-0.5 font-mono text-[11px]">
                {activePubkey}
              </code>{" "}
              or switch to Extension wallet.
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1 rounded bg-amber-400/20 px-2 py-0.5 font-medium text-amber-100 hover:bg-amber-400/30"
              >
                {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}{" "}
                {copied ? "Copied!" : "Copy Address"}
              </button>
              <a
                href="https://faucet.solana.com"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded bg-amber-400/20 px-2 py-0.5 font-medium text-amber-100 hover:bg-amber-400/30"
              >
                faucet.solana.com <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
        </div>
      )}

      {/* Burner Key Modal */}
      {showKeyModal && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowKeyModal(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#0b111c] p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-emerald-400" />
                <h3 className="text-base font-semibold text-white">
                  Devnet Burner Wallet Manager
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowKeyModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mb-4 text-xs text-slate-400">
              Your devnet burner keypair is stored locally in browser{" "}
              <code className="text-slate-300">localStorage</code> for instant 1-tap trading
              without popups. Export it as Base58 (Phantom-compatible) or import an existing
              funded devnet key.
            </p>

            <div className="space-y-3">
              <button
                type="button"
                onClick={async () => {
                  const key = onExportBurner();
                  if (key) {
                    await copyText(key, "Copied Base58 burner private key to clipboard");
                  }
                }}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-800 px-3 py-2.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                <Download className="h-4 w-4 text-cyan-400" />
                Copy Secret Key (Base58)
              </button>

              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
                <label className="mb-1.5 block text-[11px] font-medium text-slate-400">
                  Import Base58 or JSON Secret Key
                </label>
                <div className="flex gap-2">
                  <input
                    type="password"
                    value={importInput}
                    onChange={(e) => setImportInput(e.target.value)}
                    placeholder="Paste base58 secret key..."
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white focus:border-emerald-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      try {
                        onImportBurner(importInput);
                        setImportInput("");
                        setShowKeyModal(false);
                        onNotify("success", "Imported burner wallet");
                      } catch (err) {
                        onNotify(
                          "error",
                          err instanceof Error ? err.message : "Invalid Base58 secret key",
                        );
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                  >
                    <Upload className="h-3.5 w-3.5" /> Import
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  onResetBurner();
                  setShowKeyModal(false);
                  onNotify("info", "Generated fresh devnet burner wallet");
                }}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-300 hover:bg-rose-500/20"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Discard & Generate New Burner
              </button>
            </div>
          </div>
        </div>
      )}

      {/* RPC Endpoint Modal */}
      {showRpcModal && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowRpcModal(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#0b111c] p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-semibold text-white">
                RPC Endpoint Override
              </h3>
              <button
                type="button"
                onClick={() => setShowRpcModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mb-3 text-xs text-slate-400">
              Switch between Public Devnet, OrbitFlare SG, Helius, or QuickNode without
              rebuilding (active cluster:{" "}
              <code className="text-emerald-300">{clusterConfig.cluster}</code>). Leave
              empty to use <code className="text-slate-300">VITE_RPC_URL</code>.
            </p>
            <div className="mb-2.5 flex flex-wrap gap-1.5">
              {[
                { label: "Public Devnet", url: "https://api.devnet.solana.com" },
                { label: "OrbitFlare Template", url: "https://rpc.orbitflare.com/?api-key=" },
                { label: "Helius Template", url: "https://devnet.helius-rpc.com/?api-key=" },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setRpcInput(preset.url);
                    setRpcError(null);
                  }}
                  className="rounded-md border border-slate-800 bg-slate-900 px-2 py-1 text-[10px] font-medium text-slate-300 hover:border-cyan-500/40 hover:text-cyan-300"
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={rpcInput}
              onChange={(e) => {
                setRpcInput(e.target.value);
                setRpcError(null);
              }}
              placeholder="https://rpc.orbitflare.com/?api-key=..."
              className="mb-2 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
            />
            {rpcError && (
              <p className="mb-3 text-xs text-rose-400">{rpcError}</p>
            )}
            <div className="mt-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setSavedRpcOverride("");
                  window.location.reload();
                }}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
              >
                Reset Default
              </button>
              <button
                type="button"
                onClick={() => {
                  const trimmed = rpcInput.trim();
                  if (trimmed && !isValidHttpUrl(trimmed)) {
                    setRpcError("Please enter a valid http:// or https:// RPC URL");
                    return;
                  }
                  setSavedRpcOverride(trimmed);
                  window.location.reload();
                }}
                className="rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
              >
                Save & Reload
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
