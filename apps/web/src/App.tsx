import { useCallback, useEffect, useMemo, useState } from "react";
import { PmAmmClient, solscanTxUrl } from "@pm-amm/sdk";
import { PublicKey } from "@solana/web3.js";
import {
  ConnectionProvider,
  WalletProvider,
  useAnchorWallet,
  useConnection,
} from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import "@solana/wallet-adapter-react-ui/styles.css";
import {
  Activity,
  ExternalLink,
  Flame,
  PlusCircle,
  RefreshCw,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import type { OracleConsensusResult, PulseAssetSymbol } from "@predict-pulse/shared";
import { LaunchStudio } from "./components/LaunchStudio";
import { MarketCard } from "./components/MarketCard";
import { OracleTickerStrip } from "./components/OracleTickerStrip";
import { ProofsAndMathView } from "./components/ProofsAndMathView";
import { TradeModal } from "./components/TradeModal";
import { VaultList } from "./components/VaultList";
import { WalletBar, type WalletMode } from "./components/WalletBar";
import { useBurnerWallet } from "./hooks/useBurnerWallet";
import { getBurnerBalances, type BurnerBalances } from "./lib/burner";
import { loadWebRuntimeConfig } from "./lib/env";
import {
  buildMarketViewFromAccount,
  createWalletAdapterClient,
  fetchDirectChainBundle,
  fetchPricesWithFallback,
  fetchResolverBundle,
  fetchSingleMarketAccount,
  type PulseMarketView,
  type PulseVaultView,
  type ResolutionProofView,
  type ResolverHealthView,
} from "./lib/market-client";

type MainTab = "markets" | "vaults" | "launch" | "proofs";
type StatusFilter = "live" | "pending" | "resolved" | "all";

interface ToastItem {
  id: number;
  kind: "success" | "error" | "info";
  msg: string;
  txSig?: string;
}

function PredictPulseDashboard() {
  const runtime = useMemo(() => loadWebRuntimeConfig(), []);
  const { clusterConfig, resolverUrl } = runtime;
  const { connection } = useConnection();
  const anchorWallet = useAnchorWallet();

  const [walletMode, setWalletMode] = useState<WalletMode>(
    clusterConfig.isMainnet ? "adapter" : "burner",
  );
  const burner = useBurnerWallet(clusterConfig);
  const [adapterBalances, setAdapterBalances] = useState<BurnerBalances | null>(null);

  const [activeTab, setActiveTab] = useState<MainTab>("markets");
  const [selectedAsset, setSelectedAsset] = useState<PulseAssetSymbol | "ALL">("ALL");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("live");
  const [includeAllDevnet, setIncludeAllDevnet] = useState(false);

  const [prices, setPrices] = useState<Record<PulseAssetSymbol, OracleConsensusResult> | null>(
    null,
  );
  const [markets, setMarkets] = useState<PulseMarketView[]>([]);
  const [vaults, setVaults] = useState<PulseVaultView[]>([]);
  const [resolutions, setResolutions] = useState<ResolutionProofView[]>([]);
  const [resolverHealth, setResolverHealth] = useState<ResolverHealthView | null>(null);
  const [viaResolver, setViaResolver] = useState(false);
  const [loading, setLoading] = useState(true);
  const [dataError, setDataError] = useState<string | null>(null);
  const [selectedMarketPda, setSelectedMarketPda] = useState<string | null>(null);
  const [selectedMarketFallback, setSelectedMarketFallback] = useState<PulseMarketView | null>(null);
  const [nowSecs, setNowSecs] = useState(() => Math.floor(Date.now() / 1000));
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const selectedMarket = useMemo(
    () =>
      selectedMarketPda
        ? markets.find((m) => m.marketPda === selectedMarketPda) ??
          (selectedMarketFallback?.marketPda === selectedMarketPda
            ? selectedMarketFallback
            : null)
        : null,
    [markets, selectedMarketPda, selectedMarketFallback],
  );

  const readClient = useMemo(
    () =>
      PmAmmClient.readOnly(
        connection,
        clusterConfig.programId,
        clusterConfig.collateralMint,
      ),
    [connection, clusterConfig],
  );

  const adapterClient = useMemo(() => {
    if (!anchorWallet) return null;
    return createWalletAdapterClient(connection, anchorWallet, clusterConfig);
  }, [connection, anchorWallet, clusterConfig]);

  const effectiveMode: WalletMode = clusterConfig.isMainnet ? "adapter" : walletMode;
  const activeClient = effectiveMode === "burner" ? burner.client : adapterClient;
  const activePubkey =
    effectiveMode === "burner"
      ? burner.publicKey?.toBase58() ?? null
      : anchorWallet?.publicKey.toBase58() ?? null;

  const notify = useCallback(
    (kind: "success" | "error" | "info", msg: string, txSig?: string) => {
      const id = Date.now() + Math.floor(Math.random() * 1000);
      setToasts((prev) => [{ id, kind, msg, txSig }, ...prev].slice(0, 4));
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 7000);
    },
    [],
  );

  const refreshAdapterBalances = useCallback(async () => {
    if (!anchorWallet) {
      setAdapterBalances(null);
      return;
    }
    const b = await getBurnerBalances(
      connection,
      anchorWallet.publicKey,
      clusterConfig.collateralMint,
    ).catch(() => null);
    setAdapterBalances(b);
  }, [connection, anchorWallet, clusterConfig.collateralMint]);

  useEffect(() => {
    if (effectiveMode === "adapter") {
      void refreshAdapterBalances();
    }
  }, [effectiveMode, refreshAdapterBalances]);

  const refreshBalances = useCallback(async () => {
    if (effectiveMode === "burner") {
      await burner.refresh();
    } else {
      await refreshAdapterBalances();
    }
  }, [effectiveMode, burner, refreshAdapterBalances]);

  const refreshData = useCallback(async () => {
    try {
      const scope = includeAllDevnet ? "all" : "oracle";
      const [priceOut, resolverOut] = await Promise.all([
        fetchPricesWithFallback(resolverUrl, connection, clusterConfig),
        fetchResolverBundle(resolverUrl, scope),
      ]);

      setPrices(priceOut.prices);
      if (resolverOut) {
        setViaResolver(true);
        setResolverHealth(resolverOut.health);
        setMarkets(resolverOut.markets);
        setVaults(resolverOut.vaults);
        setResolutions(resolverOut.resolutions);
      } else {
        setViaResolver(false);
        setResolverHealth(null);
        const direct = await fetchDirectChainBundle(
          readClient,
          priceOut.prices,
          clusterConfig,
          includeAllDevnet,
        );
        setMarkets(direct.markets);
        setVaults(direct.vaults);
      }
      setDataError(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setDataError(msg);
    } finally {
      setLoading(false);
    }
  }, [resolverUrl, connection, clusterConfig, includeAllDevnet, readClient]);

  useEffect(() => {
    void refreshData();
  }, [refreshData]);

  // Tab-visibility-aware 18s polling (respects public devnet RPC rate limits)
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") {
        void refreshData();
      }
    }, 18_000);
    return () => clearInterval(id);
  }, [refreshData]);

  // 1s UI countdown ticker (no RPC calls)
  useEffect(() => {
    const id = setInterval(() => {
      setNowSecs(Math.floor(Date.now() / 1000));
    }, 1000);
    return () => clearInterval(id);
  }, []);

  const filteredMarkets = useMemo(() => {
    return markets.filter((m) => {
      if (selectedAsset !== "ALL") {
        if (!m.oracleSpec || m.oracleSpec.asset !== selectedAsset) return false;
      }
      const isExpired = nowSecs >= m.endTs;
      if (statusFilter === "live") return !m.state.resolved && !isExpired;
      if (statusFilter === "pending") return !m.state.resolved && isExpired;
      if (statusFilter === "resolved") return m.state.resolved;
      return true;
    });
  }, [markets, selectedAsset, statusFilter, nowSecs]);

  const stats = useMemo(() => {
    const liveCount = markets.filter((m) => !m.state.resolved && nowSecs < m.endTs).length;
    const totalTvl = markets.reduce((acc, m) => acc + (m.poolValueUsdc || 0), 0);
    return {
      liveCount,
      vaultCount: vaults.length,
      resolvedCount: Math.max(
        resolutions.length,
        markets.filter((m) => m.state.resolved).length,
      ),
      totalTvl,
    };
  }, [markets, vaults, resolutions, nowSecs]);

  const handleOpenMarketByPda = async (pda: string) => {
    const found = markets.find((m) => m.marketPda === pda);
    if (found) {
      setSelectedMarketFallback(found);
      setSelectedMarketPda(pda);
      setActiveTab("markets");
      return;
    }
    try {
      const acc = await fetchSingleMarketAccount(readClient, pda);
      if (acc) {
        const view = buildMarketViewFromAccount(
          new PublicKey(pda),
          acc,
          prices,
          clusterConfig,
          resolverHealth?.resolverPubkey,
        );
        setSelectedMarketFallback(view);
        setSelectedMarketPda(pda);
        setActiveTab("markets");
        void refreshData();
        return;
      }
    } catch {
      // fall through to toast
    }
    notify("info", `Market ${pda} not found on current cluster — refreshing list`);
    void refreshData();
  };

  return (
    <div className="min-h-screen bg-[#06090f] text-slate-100">
      <WalletBar
        clusterConfig={clusterConfig}
        walletMode={effectiveMode}
        onWalletModeChange={setWalletMode}
        activePubkey={activePubkey}
        burnerStatus={burner.status}
        burnerError={burner.error}
        burnerBalances={burner.balances}
        adapterBalances={adapterBalances}
        lastFund={burner.lastFund}
        resolverHealth={resolverHealth}
        viaResolver={viaResolver}
        onRefreshBalances={refreshBalances}
        onRefillBurner={burner.refill}
        onExportBurner={burner.exportKey}
        onImportBurner={burner.importKey}
        onResetBurner={burner.reset}
        onNotify={(k, m) => notify(k, m)}
      />

      <OracleTickerStrip
        prices={prices}
        selectedAsset={selectedAsset}
        onSelectAsset={setSelectedAsset}
      />

      <main className="mx-auto max-w-7xl px-4 py-6">
        {/* Hero / Stats Summary */}
        <section className="mb-6 flex flex-col justify-between gap-4 rounded-2xl border border-slate-800/80 bg-gradient-to-br from-[#0c1424] via-[#090f1b] to-[#070b12] p-5 lg:flex-row lg:items-center">
          <div className="max-w-2xl">
            <div className="mb-1.5 inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300 ring-1 ring-emerald-400/25">
              <Flame className="h-3.5 w-3.5" />
              Solana pm-AMM • Time-Decaying Liquidity L(t) = L₀√(T−t)
            </div>
            <h1 className="text-xl font-bold tracking-tight text-white sm:text-2xl">
              5–60 Min Crypto Price Markets with Autonomous Multi-Oracle Settlement
            </h1>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              Trade micro-duration SOL, BTC, ETH, and JUP outcomes in one tap, seed odds
              from Black-Scholes Φ(d₂), or crowdfund LP liquidity via Commitment Vaults.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5">
              <div className="text-[10px] uppercase text-slate-500">Live Pulses</div>
              <div className="font-mono text-lg font-bold text-emerald-300 tabular-nums">
                {stats.liveCount}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5">
              <div className="text-[10px] uppercase text-slate-500">Crowd Vaults</div>
              <div className="font-mono text-lg font-bold text-cyan-300 tabular-nums">
                {stats.vaultCount}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5">
              <div className="text-[10px] uppercase text-slate-500">Pool TVL</div>
              <div className="font-mono text-lg font-bold text-white tabular-nums">
                ${stats.totalTvl.toFixed(0)}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5">
              <div className="text-[10px] uppercase text-slate-500">Auto-Resolved</div>
              <div className="font-mono text-lg font-bold text-amber-300 tabular-nums">
                {stats.resolvedCount}
              </div>
            </div>
          </div>
        </section>

        {/* Primary Navigation Tabs */}
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5 rounded-xl bg-slate-900/90 p-1 ring-1 ring-slate-800">
            {(
              [
                { id: "markets", label: "Pulse Markets", icon: Activity },
                { id: "vaults", label: "Commitment Vaults", icon: Users },
                { id: "launch", label: "Launch Market / Vault", icon: PlusCircle },
                { id: "proofs", label: "Oracle Proofs & Math", icon: ShieldCheck },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-all ${
                    activeTab === t.id
                      ? "bg-gradient-to-r from-emerald-500/20 to-cyan-500/20 text-white ring-1 ring-emerald-400/40"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 text-emerald-400" />
                  {t.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/80 px-2.5 py-1.5 text-[11px] text-slate-300">
              <input
                type="checkbox"
                checked={includeAllDevnet}
                onChange={(e) => setIncludeAllDevnet(e.target.checked)}
                className="accent-emerald-400"
              />
              Include All {clusterConfig.cluster} Markets
            </label>
            <button
              type="button"
              onClick={() => void refreshData()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        </div>

        {dataError && (
          <div className="mb-4 flex items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
            <span>
              <strong>RPC / Data Sync Warning:</strong> {dataError}. Switch RPC endpoint
              in the top bar or click Refresh.
            </span>
            <button
              type="button"
              onClick={() => void refreshData()}
              className="shrink-0 rounded-lg bg-rose-500/20 px-2.5 py-1 font-semibold hover:bg-rose-500/30"
            >
              Retry
            </button>
          </div>
        )}

        {/* MARKETS VIEW */}
        {activeTab === "markets" && (
          <div>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: "live", label: "Live Trading" },
                    { id: "pending", label: "Pending Resolution" },
                    { id: "resolved", label: "Resolved" },
                    { id: "all", label: "All" },
                  ] as const
                ).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setStatusFilter(s.id)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-all ${
                      statusFilter === s.id
                        ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/30"
                        : "bg-slate-900/70 text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              {selectedAsset !== "ALL" && (
                <button
                  type="button"
                  onClick={() => setSelectedAsset("ALL")}
                  className="text-xs text-cyan-300 hover:underline"
                >
                  Showing {selectedAsset} only • Clear filter
                </button>
              )}
            </div>

            {loading ? (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {[1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="h-56 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/50"
                  />
                ))}
              </div>
            ) : filteredMarkets.length === 0 ? (
              <div className="rounded-2xl border border-slate-800 bg-[#0b111c] p-10 text-center">
                <Activity className="mx-auto mb-3 h-8 w-8 text-emerald-400/70" />
                <h3 className="text-base font-semibold text-white">
                  No markets match this filter
                </h3>
                <p className="mx-auto mt-1 max-w-md text-xs text-slate-400">
                  Launch a 5m–60m crypto Pulse Market in one click or enable{" "}
                  <em>Include All {clusterConfig.cluster} Markets</em> to browse every
                  on-chain pool.
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveTab("launch")}
                    className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400"
                  >
                    Open Launch Studio
                  </button>
                  {!includeAllDevnet && (
                    <button
                      type="button"
                      onClick={() => setIncludeAllDevnet(true)}
                      className="rounded-xl border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800"
                    >
                      Browse All {clusterConfig.cluster} Markets
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {filteredMarkets.map((m) => (
                  <MarketCard
                    key={m.marketPda}
                    market={m}
                    nowSecs={nowSecs}
                    collateralSymbol={clusterConfig.collateralSymbol}
                    onOpenTrade={(mkt) => {
                      setSelectedMarketFallback(mkt);
                      setSelectedMarketPda(mkt.marketPda);
                    }}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {/* VAULTS VIEW */}
        {activeTab === "vaults" && (
          <VaultList
            vaults={vaults}
            client={activeClient}
            readClient={readClient}
            activePubkey={activePubkey}
            clusterConfig={clusterConfig}
            nowSecs={nowSecs}
            onRefreshAll={async () => {
              await Promise.all([refreshData(), refreshBalances()]);
            }}
            onOpenMarketByPda={handleOpenMarketByPda}
            onNotify={notify}
          />
        )}

        {/* LAUNCH STUDIO */}
        {activeTab === "launch" && (
          <LaunchStudio
            prices={prices}
            client={activeClient}
            clusterConfig={clusterConfig}
            resolverUrl={resolverUrl}
            viaResolver={viaResolver}
            resolverHealth={resolverHealth}
            onCreated={async (targetTab) => {
              await Promise.all([refreshData(), refreshBalances()]);
              setActiveTab(targetTab);
            }}
            onNotify={notify}
          />
        )}

        {/* PROOFS & MATH */}
        {activeTab === "proofs" && (
          <ProofsAndMathView
            resolutions={resolutions}
            clusterConfig={clusterConfig}
          />
        )}
      </main>

      {/* Trade / LP Modal */}
      {selectedMarket && (
        <TradeModal
          market={selectedMarket}
          client={activeClient}
          readClient={readClient}
          activePubkey={activePubkey}
          clusterConfig={clusterConfig}
          resolverUrl={resolverUrl}
          viaResolver={viaResolver}
          nowSecs={nowSecs}
          onClose={() => {
            setSelectedMarketPda(null);
            setSelectedMarketFallback(null);
          }}
          onSuccess={async () => {
            await Promise.all([refreshData(), refreshBalances()]);
          }}
          onNotify={notify}
        />
      )}

      {/* Toast Stack */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 flex max-w-sm flex-col gap-2">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`flex items-start justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs shadow-xl backdrop-blur-md ${
                t.kind === "success"
                  ? "border-emerald-500/40 bg-emerald-950/90 text-emerald-100"
                  : t.kind === "error"
                    ? "border-rose-500/40 bg-rose-950/90 text-rose-100"
                    : "border-cyan-500/40 bg-slate-900/95 text-cyan-100"
              }`}
            >
              <div>
                <div>{t.msg}</div>
                {t.txSig && (
                  <a
                    href={solscanTxUrl(t.txSig, clusterConfig.cluster)}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-1 inline-flex items-center gap-1 font-mono text-[11px] text-cyan-300 underline"
                  >
                    View on Solscan <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
              <button
                type="button"
                onClick={() =>
                  setToasts((prev) => prev.filter((item) => item.id !== t.id))
                }
                className="text-slate-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function App() {
  const runtime = useMemo(() => loadWebRuntimeConfig(), []);
  const wallets = useMemo(() => [], []);

  return (
    <ConnectionProvider endpoint={runtime.clusterConfig.rpcUrl}>
      <WalletProvider wallets={wallets} autoConnect>
        <WalletModalProvider>
          <PredictPulseDashboard />
        </WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
