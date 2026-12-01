import { memo, useEffect, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import {
  Bell,
  Check,
  Compass,
  Copy,
  Download,
  ExternalLink,
  Home,
  KeyRound,
  Moon,
  MousePointer2,
  RefreshCw,
  RotateCcw,
  Settings2,
  ShieldCheck,
  Sparkles,
  Sun,
  Upload,
  Wallet,
  X,
} from "lucide-react";
import {
  maskRpcUrl,
  shortenAddress,
  type ClusterConfig,
  type CollateralKind,
} from "@predict-pulse/shared";
import type { BurnerStatus } from "../hooks/useBurnerWallet";
import type { BurnerBalances, FundBurnerResult } from "../lib/burner";
import type { ResolverHealthView } from "../lib/market-client";
import type { UiTheme } from "../lib/ux-helpers";
import { PredictPulseLogo } from "./PredictPulseLogo";
import {
  getSavedRpcOverride,
  isValidHttpUrl,
  setSavedClusterOverride,
  setSavedRpcOverride,
} from "../lib/env";

export type WalletMode = "burner" | "adapter";

interface WalletBarProps {
  clusterConfig: ClusterConfig;
  onCollateralKindChange: (kind: CollateralKind) => void;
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
  uiTheme: UiTheme;
  onSetTheme: (theme: UiTheme) => void;
  cursorFxEnabled: boolean;
  onToggleCursorFx: () => void;
  unreadNotifsCount?: number;
  onOpenActivity?: () => void;
  onReplayIntro?: () => void;
  onRefreshBalances: () => Promise<void>;
  onRefillBurner: () => Promise<FundBurnerResult | null>;
  onRefillAdapter?: () => Promise<FundBurnerResult | null>;
  onExportBurner: () => string | null;
  onImportBurner: (secret: string) => void;
  onResetBurner: () => void;
  onOpenGuide?: () => void;
  onNotify: (kind: "success" | "error" | "info", msg: string) => void;
}

export const WalletBar = memo(function WalletBar(props: WalletBarProps) {
  const {
    clusterConfig,
    onCollateralKindChange,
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
    uiTheme,
    onSetTheme,
    cursorFxEnabled,
    onToggleCursorFx,
    unreadNotifsCount = 0,
    onOpenActivity,
    onReplayIntro,
    onRefreshBalances,
    onRefillBurner,
    onRefillAdapter,
    onExportBurner,
    onImportBurner,
    onResetBurner,
    onOpenGuide,
    onNotify,
  } = props;

  const { wallets: adapterWallets, connected: adapterConnected } = useWallet();
  const hasExtensionWallet = adapterWallets.some(
    (w) => w.readyState === "Installed" || w.readyState === "Loadable",
  );

  const [copied, setCopied] = useState(false);
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [showRpcModal, setShowRpcModal] = useState(false);
  const [showExtensionHelpModal, setShowExtensionHelpModal] = useState(false);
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
    if (!showKeyModal && !showRpcModal && !showExtensionHelpModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowKeyModal(false);
        setShowRpcModal(false);
        setShowExtensionHelpModal(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showKeyModal, showRpcModal, showExtensionHelpModal]);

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
      <header className="border-b border-white/[0.08] bg-[#090d16]/92 backdrop-blur-md md:sticky md:top-0 md:z-30">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2.5 px-4 py-2.5">
          {/* Brand + Cluster Status */}
          <div data-tour="network-wallet" className="flex items-center gap-3">
            <PredictPulseLogo size={34} />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-extrabold tracking-tight text-white">
                  PredictPulse
                </span>
                <button
                  type="button"
                  onClick={() => setShowRpcModal(true)}
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold tracking-wider transition-transform active:scale-[0.97] ${
                    clusterConfig.isMainnet
                      ? "bg-amber-500/15 text-amber-300 ring-1 ring-amber-400/35 hover:bg-amber-500/25"
                      : "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/35 hover:bg-emerald-500/25"
                  }`}
                  title="Switch between Devnet (Free Demo) & Mainnet (Real Funds)"
                >
                  {clusterConfig.isMainnet
                    ? clusterConfig.isNativeSolCollateral
                      ? "MAINNET • REAL SOL"
                      : "MAINNET • REAL USDC"
                    : clusterConfig.isNativeSolCollateral
                      ? "DEVNET • SOL POOLS"
                      : "DEVNET • DEMO mUSDC"}
                </button>
                <div
                  className="inline-flex rounded-full bg-zinc-900/95 p-0.5 ring-1 ring-white/[0.12]"
                  role="group"
                  aria-label="Collateral currency switcher"
                >
                  <button
                    type="button"
                    onClick={() => onCollateralKindChange("usdc")}
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold transition-colors ${
                      clusterConfig.collateralKind === "usdc"
                        ? "bg-emerald-500/25 text-emerald-300 ring-1 ring-emerald-400/40"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                    title={`Trade ${clusterConfig.isMainnet ? "USDC" : "mUSDC"} markets (1 win = 1.00 ${clusterConfig.isMainnet ? "USDC" : "mUSDC"})`}
                  >
                    {clusterConfig.isMainnet ? "USDC" : "mUSDC"}
                  </button>
                  <button
                    type="button"
                    onClick={() => onCollateralKindChange("sol")}
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold transition-colors ${
                      clusterConfig.collateralKind === "sol"
                        ? "bg-cyan-500/25 text-cyan-300 ring-1 ring-cyan-400/40"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                    title="Trade native SOL markets (auto-wraps SOL ↔ wSOL in 1 tx)"
                  >
                    ◎ SOL
                  </button>
                </div>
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

          {/* Wallet, Activity Bell, Direct Light/Dark & Bubble Tour Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <div data-tour="theme-activity" className="flex flex-wrap items-center gap-1.5">
              {/* Direct 2-Mode Dark <-> Light Switcher */}
              <div
                className="flex rounded-lg bg-zinc-900/90 p-0.5 ring-1 ring-white/[0.1]"
                role="group"
                aria-label="Theme switcher"
              >
                <button
                  type="button"
                  onClick={() => onSetTheme("dark")}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition-all ${
                    uiTheme === "dark"
                      ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/30"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                  title="Dark Mode"
                >
                  <Moon className="h-3 w-3" /> Dark
                </button>
                <button
                  type="button"
                  onClick={() => onSetTheme("light")}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition-all ${
                    uiTheme === "light"
                      ? "bg-amber-400/25 text-amber-300 ring-1 ring-amber-400/40"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                  title="Light Mode"
                >
                  <Sun className="h-3 w-3" /> Light
                </button>
              </div>

              <button
                type="button"
                onClick={onToggleCursorFx}
                className={`hidden sm:inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-semibold transition-all active:scale-[0.98] ${
                  cursorFxEnabled
                    ? "border-emerald-400/35 bg-emerald-500/15 text-emerald-300"
                    : "border-white/[0.1] bg-zinc-900/90 text-zinc-400 hover:text-white"
                }`}
                title="Toggle cursor sparkle & spotlight animation"
              >
                <MousePointer2 className="h-3.5 w-3.5" />
              </button>

              {onOpenActivity && (
                <button
                  type="button"
                  onClick={onOpenActivity}
                  className="relative inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-zinc-900/90 px-2.5 py-1.5 text-xs font-semibold text-zinc-200 transition-all hover:border-cyan-400/40 hover:text-white active:scale-[0.98]"
                  title="Win/Loss Notifications & Account History"
                >
                  <Bell className="h-3.5 w-3.5 text-cyan-300" />
                  <span className="hidden md:inline">History</span>
                  {unreadNotifsCount > 0 && (
                    <span className="inline-flex min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white tabular-nums">
                      {unreadNotifsCount}
                    </span>
                  )}
                </button>
              )}

              {onOpenGuide && (
                <button
                  type="button"
                  onClick={onOpenGuide}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-zinc-900/90 px-2.5 py-1.5 text-xs font-semibold text-zinc-200 transition-all hover:border-emerald-400/40 hover:text-white active:scale-[0.98]"
                  title="Interactive Bubble Guide"
                >
                  <Compass className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Tour</span>
                </button>
              )}

              {onReplayIntro && (
                <button
                  type="button"
                  onClick={onReplayIntro}
                  className="hidden sm:inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-zinc-900/90 px-2 py-1.5 text-xs font-semibold text-zinc-300 transition-all hover:border-white/[0.2] hover:text-white active:scale-[0.98]"
                  title="View Intro / Welcome Screen"
                >
                  <Home className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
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
                      {clusterConfig.isNativeSolCollateral ? (
                        <>
                          <span
                            className={`font-semibold ${
                              (balances?.sol ?? 0) < 0.02 ? "text-amber-300" : "text-cyan-300"
                            }`}
                            title="Native SOL is auto-wrapped to wSOL in 1 tx when betting"
                          >
                            ◎ {(balances?.sol ?? 0).toFixed(4)} SOL
                          </span>
                          {(balances?.usdc ?? 0) > 0.0001 && (
                            <span className="text-[11px] text-slate-400">
                              (+{(balances?.usdc ?? 0).toFixed(3)} wSOL)
                            </span>
                          )}
                        </>
                      ) : (
                        <>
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
                        </>
                      )}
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
                    {clusterConfig.isNativeSolCollateral ? (
                      <>
                        <span
                          className={`font-semibold ${
                            balances.sol < 0.02 ? "text-amber-300" : "text-cyan-300"
                          }`}
                          title="Native SOL is auto-wrapped to wSOL in 1 tx when betting"
                        >
                          ◎ {balances.sol.toFixed(4)} SOL
                        </span>
                        {balances.usdc > 0.0001 && (
                          <span className="text-[11px] text-slate-400">
                            (+{balances.usdc.toFixed(3)} wSOL)
                          </span>
                        )}
                      </>
                    ) : (
                      <>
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
                      </>
                    )}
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
                {activePubkey && !balances && (
                  <div className="flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-200">
                    <button
                      type="button"
                      onClick={() => setShowRpcModal(true)}
                      className="font-semibold hover:underline"
                      title="Mainnet requires a private RPC URL — click to paste Helius/OrbitFlare RPC or switch to Devnet Demo"
                    >
                      {clusterConfig.isMainnet
                        ? "Setup Mainnet RPC"
                        : "Syncing Balance • Check RPC"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRefreshBalances()}
                      disabled={refreshingBal}
                      className="rounded p-0.5 text-amber-300 hover:bg-amber-500/20 disabled:opacity-50"
                      title="Retry reading wallet balances"
                    >
                      <RefreshCw className={`h-3 w-3 ${refreshingBal ? "animate-spin" : ""}`} />
                    </button>
                  </div>
                )}
                {!adapterConnected && !hasExtensionWallet ? (
                  <button
                    type="button"
                    onClick={() => setShowExtensionHelpModal(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-bold text-slate-950 transition-transform hover:bg-emerald-400 active:scale-[0.98]"
                  >
                    <Wallet className="h-3.5 w-3.5" />
                    Connect Phantom / Solflare
                  </button>
                ) : (
                  <WalletMultiButton />
                )}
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

      {/* Network & RPC Endpoint Modal */}
      {showRpcModal && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowRpcModal(false);
          }}
          className="pp-animate-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div className="pp-animate-modal w-full max-w-md rounded-2xl border border-white/[0.1] bg-[#111218] p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-bold text-white">
                Network &amp; RPC Settings
              </h3>
              <button
                type="button"
                onClick={() => setShowRpcModal(false)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Devnet vs Mainnet Switcher */}
            <div className="mb-4 rounded-xl border border-white/[0.08] bg-zinc-950/70 p-3">
              <div className="mb-2 text-[11px] font-semibold text-zinc-300">
                Select Network
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSavedClusterOverride("devnet");
                    window.location.reload();
                  }}
                  className={`rounded-xl px-3 py-2 text-left text-xs transition-all ${
                    !clusterConfig.isMainnet
                      ? "bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/40"
                      : "bg-zinc-900 text-zinc-400 hover:bg-zinc-800 hover:text-white"
                  }`}
                >
                  <div className="font-bold">Devnet Demo</div>
                  <div className="text-[10px] opacity-80">Free 1,000 mUSDC + Burner</div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSavedClusterOverride("mainnet-beta");
                    window.location.reload();
                  }}
                  className={`rounded-xl px-3 py-2 text-left text-xs transition-all ${
                    clusterConfig.isMainnet
                      ? "bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/40"
                      : "bg-zinc-900 text-zinc-400 hover:bg-zinc-800 hover:text-white"
                  }`}
                >
                  <div className="font-bold">Mainnet-Beta</div>
                  <div className="text-[10px] opacity-80">Real USDC + Phantom</div>
                </button>
              </div>
            </div>

            {clusterConfig.isMainnet && (
              <div className="mb-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] leading-relaxed text-amber-200">
                <p className="font-semibold text-amber-300">
                  Why Mainnet balances / launches fail with HTTP 403?
                </p>
                <p className="mt-1 text-zinc-300">
                  Solana&apos;s public <code className="text-amber-300">api.mainnet-beta.solana.com</code> blocks browser apps (403 Access forbidden). Paste a free Helius or hackathon OrbitFlare API-key RPC below, or switch back to <strong>Devnet Demo</strong>.
                </p>
                <a
                  href="https://www.helius.dev/"
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1.5 inline-flex items-center gap-1 font-semibold text-cyan-300 hover:underline"
                >
                  Get Free Mainnet RPC Key (Helius) <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            )}

            <p className="mb-3 text-xs text-zinc-400">
              Switch RPC between Public, OrbitFlare SG, Helius, or QuickNode without
              rebuilding. Leave empty to use default for{" "}
              <code className="text-emerald-300">{clusterConfig.cluster}</code>.
            </p>
            <div className="mb-2.5 flex flex-wrap gap-1.5">
              {[
                { label: "Public Devnet", url: "https://api.devnet.solana.com" },
                { label: "OrbitFlare Template", url: "https://rpc.orbitflare.com/?api-key=" },
                { label: "Helius Template", url: "https://mainnet.helius-rpc.com/?api-key=" },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setRpcInput(preset.url);
                    setRpcError(null);
                  }}
                  className="rounded-md border border-white/[0.08] bg-zinc-900 px-2 py-1 text-[10px] font-medium text-zinc-300 hover:border-cyan-500/40 hover:text-cyan-300"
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
              className="mb-2 w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
            />
            {rpcError && (
              <p className="mb-3 text-xs text-rose-400">{rpcError}</p>
            )}
            <div className="mt-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setSavedClusterOverride("");
                  setSavedRpcOverride("");
                  window.location.reload();
                }}
                className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800"
              >
                Reset Defaults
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
                className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-400"
              >
                Save &amp; Reload
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Extension Wallet Helper Modal (avoids empty Wallet Adapter modal) */}
      {showExtensionHelpModal && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowExtensionHelpModal(false);
          }}
          className="pp-animate-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
        >
          <div className="pp-animate-modal w-full max-w-md rounded-2xl border border-white/[0.1] bg-[#111218] p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-base font-bold text-white">
                <Wallet className="h-4 w-4 text-emerald-400" />
                Connect a Solana Browser Wallet
              </h3>
              <button
                type="button"
                onClick={() => setShowExtensionHelpModal(false)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs leading-relaxed text-zinc-300">
              No Solana browser extension (Phantom, Solflare, or Backpack) was detected
              in this browser profile yet.
            </p>

            <div className="my-4 space-y-2 text-xs">
              <a
                href="https://phantom.app/"
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-zinc-950/70 px-3.5 py-2.5 font-semibold text-white hover:border-emerald-400/40"
              >
                <span>Install Phantom Extension</span>
                <ExternalLink className="h-3.5 w-3.5 text-emerald-400" />
              </a>
              <a
                href="https://solflare.com/"
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-zinc-950/70 px-3.5 py-2.5 font-semibold text-white hover:border-cyan-400/40"
              >
                <span>Install Solflare Extension</span>
                <ExternalLink className="h-3.5 w-3.5 text-cyan-400" />
              </a>
            </div>

            <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 text-[11px] leading-relaxed text-amber-200">
              {clusterConfig.isMainnet ? (
                <>
                  <strong>Mainnet Real USDC Mode:</strong> Once Phantom is installed and
                  holding USDC + SOL, reload this page to connect and trade real funds.
                </>
              ) : (
                <>
                  <strong>Playing on Devnet?</strong> In Phantom open{" "}
                  <em>Settings → Developer Settings → Testnet Mode → Solana Devnet</em>. Or
                  just use our instant <strong>1-Tap Burner</strong> with 1,000 free
                  demo mUSDC right now!
                </>
              )}
            </div>

            <div className="mt-4 flex justify-end gap-2">
              {!clusterConfig.isMainnet && (
                <button
                  type="button"
                  onClick={() => {
                    onWalletModeChange("burner");
                    setShowExtensionHelpModal(false);
                  }}
                  className="rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400"
                >
                  Use 1-Tap Burner Instead
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowExtensionHelpModal(false)}
                className="rounded-xl border border-zinc-700 px-3.5 py-2 text-xs font-semibold text-zinc-300 hover:bg-zinc-800"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
});
