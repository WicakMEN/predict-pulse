import { Component, type ErrorInfo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PmAmmClient, solscanTxUrl, type SwapDirection } from "@pm-amm/sdk";
import { PublicKey } from "@solana/web3.js";
import {
  ConnectionProvider,
  WalletProvider,
  useAnchorWallet,
  useConnection,
} from "@solana/wallet-adapter-react";
import { WalletModalProvider, useWalletModal } from "@solana/wallet-adapter-react-ui";
import "@solana/wallet-adapter-react-ui/styles.css";
import {
  Activity,
  CheckCircle2,
  ExternalLink,
  Flame,
  KeyRound,
  Microscope,
  PlusCircle,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trophy,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { evaluateOracleOutcome, type OracleConsensusResult, type PulseAssetSymbol } from "@predict-pulse/shared";
import { ActivityDrawer } from "./components/ActivityDrawer";
import { CoachmarkTour } from "./components/CoachmarkTour";
import { ConfettiBurst } from "./components/ConfettiBurst";
import { CursorEffectsLayer } from "./components/CursorEffectsLayer";
import { FeaturedRoundCard } from "./components/FeaturedRoundCard";
import { LaunchStudio } from "./components/LaunchStudio";
import { MarketCard } from "./components/MarketCard";
import { OnboardingLanding } from "./components/OnboardingLanding";
import { OracleTickerStrip } from "./components/OracleTickerStrip";
import { ProofsAndMathView } from "./components/ProofsAndMathView";
import { TractionStatsPanel } from "./components/TractionStatsPanel";
import { TradeModal } from "./components/TradeModal";
import { VaultList } from "./components/VaultList";
import { WalletBar, type WalletMode } from "./components/WalletBar";
import { useBurnerWallet } from "./hooks/useBurnerWallet";
import { fundBurner, getBurnerBalances, type BurnerBalances } from "./lib/burner";
import {
  getSavedRpcOverride,
  isValidHttpUrl,
  loadWebRuntimeConfig,
  setSavedClusterOverride,
  setSavedRpcOverride,
  type WebRuntimeConfig,
} from "./lib/env";
import {
  buildMarketViewFromAccount,
  createWalletAdapterClient,
  fetchDirectChainBundle,
  fetchPricesWithFallback,
  fetchProgramActivityStats,
  fetchResolverBundle,
  fetchSingleMarketAccount,
  fetchWalletMarketHoldings,
  formatOnChainError,
  type ProgramActivityStats,
  type PulseMarketView,
  type PulseVaultView,
  type ResolutionProofView,
  type ResolverHealthView,
  type UnclaimedMarketWin,
  type WalletMarketHoldingsBundle,
} from "./lib/market-client";
import {
  formatHumanMarketQuestion,
  getHasEnteredDashboard,
  getOnboardingDismissed,
  getSavedCursorFx,
  getSavedUiMode,
  getSavedUiTheme,
  selectFeaturedMarket,
  setHasEnteredDashboard,
  setOnboardingDismissed,
  setSavedCursorFx,
  setSavedUiMode,
  setSavedUiTheme,
  type UiTheme,
  type UiViewMode,
} from "./lib/ux-helpers";
import {
  buildAccountActivitySummary,
  getSeenNotificationIds,
  loadWalletTrades,
  markNotificationsSeen,
  recordWalletTrade,
  type AccountActivityItem,
  type WalletTradeRecord,
} from "./lib/wallet-history";
import { ingestOracleConsensusMap, useLatestFastPrices } from "./lib/live-price-feed";

type MainTab = "markets" | "vaults" | "launch" | "traction" | "proofs";
type StatusFilter = "live" | "pending" | "resolved" | "all";

interface ToastItem {
  id: number;
  kind: "success" | "error" | "info";
  msg: string;
  txSig?: string;
}

interface ErrorBoundaryState {
  error: Error | null;
}

class TerminalErrorBoundary extends Component<
  { children: ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Handled via fallback recovery UI
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#06090f] p-6 text-slate-100">
          <div className="w-full max-w-md rounded-2xl border border-rose-500/30 bg-[#0b111c] p-6 text-center shadow-2xl">
            <h2 className="text-lg font-bold text-white">PredictPulse Terminal Error</h2>
            <p className="mt-2 font-mono text-xs text-rose-300">
              {this.state.error.message}
            </p>
            <div className="mt-5 flex justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setSavedRpcOverride("");
                  window.location.reload();
                }}
                className="rounded-xl border border-slate-700 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800"
              >
                Reset RPC &amp; Reload
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400"
              >
                Reload App
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const MARKET_PAGE_SIZE = 48;

function PredictPulseDashboard({ runtime }: { runtime: WebRuntimeConfig }) {
  const { clusterConfig, resolverUrl } = runtime;
  const { connection } = useConnection();
  const anchorWallet = useAnchorWallet();
  const { setVisible: setWalletModalVisible } = useWalletModal();

  const [walletMode, setWalletMode] = useState<WalletMode>(
    clusterConfig.isMainnet ? "adapter" : "burner",
  );
  const burner = useBurnerWallet(clusterConfig);
  const [adapterBalances, setAdapterBalances] = useState<BurnerBalances | null>(null);

  const [hasEntered, setHasEntered] = useState<boolean>(() => getHasEnteredDashboard());
  const [activeTab, setActiveTab] = useState<MainTab>("markets");
  const [viewMode, setViewMode] = useState<UiViewMode>(() => getSavedUiMode());
  const [uiTheme, setUiTheme] = useState<UiTheme>(() => getSavedUiTheme());
  const [cursorFxEnabled, setCursorFxEnabled] = useState<boolean>(() => getSavedCursorFx());
  const [showTour, setShowTour] = useState(false);
  const [showActivity, setShowActivity] = useState(false);
  const [onboardingDismissed, setOnboardingHidden] = useState(() =>
    getOnboardingDismissed(),
  );
  const [walletHoldings, setWalletHoldings] = useState<WalletMarketHoldingsBundle>({
    holdingsByMarket: {},
    unclaimedWins: [],
    totalUnclaimedUsdc: 0,
  });
  const [walletTrades, setWalletTrades] = useState<WalletTradeRecord[]>([]);
  const [seenNotifIds, setSeenNotifIds] = useState<Set<string>>(() => new Set());
  const [claimingPda, setClaimingPda] = useState<string | null>(null);
  const [claimConfettiKey, setClaimConfettiKey] = useState(0);
  const [launchInitialMode, setLaunchInitialMode] = useState<"market" | "vault">("market");
  const [selectedAsset, setSelectedAsset] = useState<PulseAssetSymbol | "ALL">("ALL");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("live");
  const [includeAllDevnet, setIncludeAllDevnet] = useState(false);
  const [visibleMarketCount, setVisibleMarketCount] = useState(MARKET_PAGE_SIZE);
  const [pinnedFeaturedPda, setPinnedFeaturedPda] = useState<string | null>(null);
  const fastPrices = useLatestFastPrices();
  const announcedResolvedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    document.documentElement.dataset.theme = uiTheme;
    document.documentElement.style.colorScheme = uiTheme === "light" ? "light" : "dark";
    setSavedUiTheme(uiTheme);
  }, [uiTheme]);

  const handleToggleTheme = useCallback(() => {
    setUiTheme((prev) => (prev === "light" ? "dark" : "light"));
  }, []);

  const handleToggleCursorFx = useCallback(() => {
    setCursorFxEnabled((prev) => {
      const next = !prev;
      setSavedCursorFx(next);
      return next;
    });
  }, []);

  const [prices, setPrices] = useState<Record<PulseAssetSymbol, OracleConsensusResult> | null>(
    null,
  );
  const [markets, setMarkets] = useState<PulseMarketView[]>([]);
  const [vaults, setVaults] = useState<PulseVaultView[]>([]);
  const [resolutions, setResolutions] = useState<ResolutionProofView[]>([]);
  const [activityStats, setActivityStats] = useState<ProgramActivityStats | null>(null);
  const [resolverHealth, setResolverHealth] = useState<ResolverHealthView | null>(null);
  const [viaResolver, setViaResolver] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [mainnetRpcInput, setMainnetRpcInput] = useState(() => getSavedRpcOverride());
  const [mainnetRpcError, setMainnetRpcError] = useState<string | null>(null);
  const [selectedMarketPda, setSelectedMarketPda] = useState<string | null>(null);
  const [selectedMarketFallback, setSelectedMarketFallback] = useState<PulseMarketView | null>(null);
  const [modalInitialDirection, setModalInitialDirection] = useState<SwapDirection | undefined>(undefined);
  const [modalInitialAmountStr, setModalInitialAmountStr] = useState<string | undefined>(undefined);
  const [nowSecs, setNowSecs] = useState(() => Math.floor(Date.now() / 1000));
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const fetchSeqRef = useRef(0);
  const resolverBackoffUntilRef = useRef(0);

  const handleChangeViewMode = useCallback((mode: UiViewMode) => {
    setViewMode(mode);
    setSavedUiMode(mode);
  }, []);

  const handleDismissOnboarding = useCallback(() => {
    setOnboardingHidden(true);
    setOnboardingDismissed(true);
  }, []);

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
  const activeBalances =
    effectiveMode === "burner" ? burner.balances : adapterBalances;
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

  const refillAdapter = useCallback(async () => {
    if (!anchorWallet || clusterConfig.isMainnet) return null;
    const res = await fundBurner(connection, anchorWallet.publicKey);
    await refreshAdapterBalances();
    return res;
  }, [connection, anchorWallet, clusterConfig.isMainnet, refreshAdapterBalances]);

  const refreshData = useCallback(async (forceRefresh = false) => {
    const seq = ++fetchSeqRef.current;
    setRefreshing(true);
    try {
      const scope = includeAllDevnet ? "all" : "oracle";
      const probeResolver =
        Boolean(resolverUrl) &&
        (forceRefresh || Date.now() >= resolverBackoffUntilRef.current);
      const resolverOut = probeResolver
        ? await fetchResolverBundle(resolverUrl, scope)
        : null;
      if (seq !== fetchSeqRef.current) return;

      if (probeResolver && resolverOut === null) {
        resolverBackoffUntilRef.current = Date.now() + 60_000;
      } else if (resolverOut !== null) {
        resolverBackoffUntilRef.current = 0;
      }

      const resolverClusterMatch =
        resolverOut !== null &&
        resolverOut.health.cluster === clusterConfig.cluster;
      const priceOut = await fetchPricesWithFallback(
        resolverClusterMatch ? resolverUrl : "",
        connection,
        clusterConfig,
        forceRefresh,
      );
      if (seq !== fetchSeqRef.current) return;

      setPrices(priceOut.prices);
      ingestOracleConsensusMap(priceOut.prices);

      void fetchProgramActivityStats(connection, clusterConfig, forceRefresh).then(
        (progStats) => {
          if (seq === fetchSeqRef.current && progStats) {
            setActivityStats(progStats);
          }
        },
      );

      if (resolverOut && resolverClusterMatch) {
        setViaResolver(true);
        setResolverHealth(resolverOut.health);
        setMarkets(resolverOut.markets);
        setVaults(resolverOut.vaults);
        setResolutions(resolverOut.resolutions);
      } else {
        setViaResolver(false);
        setResolverHealth(null);
        setResolutions([]);
        const direct = await fetchDirectChainBundle(
          readClient,
          priceOut.prices,
          clusterConfig,
          includeAllDevnet,
          undefined,
          forceRefresh,
        );
        if (seq !== fetchSeqRef.current) return;
        setMarkets(direct.markets);
        setVaults(direct.vaults);
      }
      setDataError(null);
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      setDataError(formatOnChainError(err));
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [resolverUrl, connection, clusterConfig, includeAllDevnet, readClient]);

  useEffect(() => {
    void refreshData(false);
  }, [refreshData]);

  // Tab-visibility-aware 18s polling (respects public devnet RPC rate limits)
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") {
        void refreshData(false);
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

  useEffect(() => {
    setVisibleMarketCount(MARKET_PAGE_SIZE);
  }, [selectedAsset, statusFilter, includeAllDevnet]);

  const refreshWalletHoldings = useCallback(async () => {
    if (!activePubkey || markets.length === 0) {
      setWalletHoldings({ holdingsByMarket: {}, unclaimedWins: [], totalUnclaimedUsdc: 0 });
      return;
    }
    try {
      const bundle = await fetchWalletMarketHoldings(
        connection,
        readClient,
        markets,
        activePubkey,
        clusterConfig.collateralMint.toBase58(),
      );
      setWalletHoldings(bundle);
    } catch {
      // Soft fail if RPC rate-limits portfolio token scan
    }
  }, [activePubkey, markets, connection, readClient, clusterConfig.collateralMint]);

  useEffect(() => {
    void refreshWalletHoldings();
  }, [refreshWalletHoldings]);

  useEffect(() => {
    setWalletTrades(loadWalletTrades(activePubkey, clusterConfig.cluster));
    setSeenNotifIds(getSeenNotificationIds(activePubkey, clusterConfig.cluster));
    announcedResolvedRef.current = new Set();
  }, [activePubkey, clusterConfig.cluster]);

  const handleRecordTrade = useCallback(
    (rec: {
      marketPda: string;
      question: string;
      action: "bet_yes" | "bet_no" | "claim";
      stakeUsdc: number;
      estTokens: number;
      entryPriceUsd?: number;
      txSig: string;
    }) => {
      if (!activePubkey) return;
      const updated = recordWalletTrade({
        ...rec,
        pubkey: activePubkey,
        cluster: clusterConfig.cluster,
      });
      setWalletTrades(updated);
    },
    [activePubkey, clusterConfig.cluster],
  );

  const accountActivity = useMemo(
    () =>
      buildAccountActivitySummary({
        trades: walletTrades,
        holdings: walletHoldings,
        markets,
        seenIds: seenNotifIds,
        collateralSymbol: clusterConfig.collateralSymbol,
      }),
    [
      walletTrades,
      walletHoldings,
      markets,
      seenNotifIds,
      clusterConfig.collateralSymbol,
    ],
  );

  // Detect live round settlements for active user positions and fire instant Win/Loss alerts
  useEffect(() => {
    if (markets.length === 0) return;
    if (announcedResolvedRef.current.size === 0) {
      for (const m of markets) {
        if (m.state.resolved) announcedResolvedRef.current.add(m.marketPda);
      }
      return;
    }
    for (const item of accountActivity.items) {
      if (
        (item.status === "WON_UNCLAIMED" || item.status === "LOST") &&
        !announcedResolvedRef.current.has(item.marketPda)
      ) {
        announcedResolvedRef.current.add(item.marketPda);
        if (item.status === "WON_UNCLAIMED") {
          setClaimConfettiKey((k) => k + 1);
          notify(
            "success",
            `🏆 You WON +${item.tokensHeldOrWon.toFixed(2)} ${clusterConfig.collateralSymbol} on "${item.question}"! Tap Claim in the banner or 🔔 History.`,
          );
        } else {
          notify(
            "info",
            `Round Ended: "${item.question}" settled ${item.market?.state.winner?.toUpperCase() ?? "other side"}. View in 🔔 History.`,
          );
        }
      }
    }
  }, [accountActivity.items, markets, clusterConfig.collateralSymbol, notify]);

  const handleMarkAllNotifsRead = useCallback(() => {
    const ids = accountActivity.notifications.map((n) => n.id);
    markNotificationsSeen(activePubkey, clusterConfig.cluster, ids);
    setSeenNotifIds(new Set(ids));
  }, [accountActivity.notifications, activePubkey, clusterConfig.cluster]);

  const handleQuickClaimWin = useCallback(
    async (win: UnclaimedMarketWin) => {
      if (!activeClient) {
        notify("error", "Connect your wallet to claim winnings.");
        return;
      }
      setClaimingPda(win.market.marketPda);
      try {
        const sig = await activeClient.send.claimWinnings(
          new PublicKey(win.market.marketPda),
        );
        handleRecordTrade({
          marketPda: win.market.marketPda,
          question: formatHumanMarketQuestion(win.market.oracleSpec, win.market.name),
          action: "claim",
          stakeUsdc: 0,
          estTokens: win.winningTokens,
          txSig: sig,
        });
        setClaimConfettiKey((k) => k + 1);
        notify(
          "success",
          `Claimed +${win.winningTokens.toFixed(2)} ${clusterConfig.collateralSymbol} directly to your wallet!`,
          sig,
        );
        await Promise.all([refreshData(true), refreshBalances(), refreshWalletHoldings()]);
      } catch (err) {
        const msg = formatOnChainError(err);
        if (/residual|lp/i.test(msg)) {
          notify("info", "Claim LP residuals first inside Resolve & Claim tab.");
          setSelectedMarketFallback(win.market);
          setSelectedMarketPda(win.market.marketPda);
        } else {
          notify("error", `Claim failed: ${msg}`);
        }
      } finally {
        setClaimingPda(null);
      }
    },
    [
      activeClient,
      clusterConfig.collateralSymbol,
      handleRecordTrade,
      notify,
      refreshData,
      refreshBalances,
      refreshWalletHoldings,
    ],
  );

  const assetScopedMarkets = useMemo(() => {
    if (selectedAsset === "ALL") return markets;
    return markets.filter((m) => m.oracleSpec?.asset === selectedAsset);
  }, [markets, selectedAsset]);

  const statusCounts = useMemo(() => {
    let live = 0;
    let pending = 0;
    let resolved = 0;
    for (const m of assetScopedMarkets) {
      if (m.state.resolved) resolved++;
      else if (nowSecs >= m.endTs) pending++;
      else live++;
    }
    return {
      live,
      pending,
      resolved,
      all: assetScopedMarkets.length,
    };
  }, [assetScopedMarkets, nowSecs]);

  const filteredMarkets = useMemo(() => {
    return assetScopedMarkets.filter((m) => {
      const isExpired = nowSecs >= m.endTs;
      if (statusFilter === "live") return !m.state.resolved && !isExpired;
      if (statusFilter === "pending") return !m.state.resolved && isExpired;
      if (statusFilter === "resolved") return m.state.resolved;
      return true;
    });
  }, [assetScopedMarkets, statusFilter, nowSecs]);

  const visibleMarkets = useMemo(
    () => filteredMarkets.slice(0, visibleMarketCount),
    [filteredMarkets, visibleMarketCount],
  );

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

  const activePositionsForChart = useMemo(() => {
    const rank: Record<AccountActivityItem["status"], number> = {
      WON_UNCLAIMED: 0,
      LIVE: 1,
      AWAITING_AUTHORITY: 2,
      WON_CLAIMED: 3,
      LOST: 4,
    };
    return accountActivity.items
      .map((item) => {
        const mkt = item.market;
        const spec = mkt?.oracleSpec;
        const liveSpot = spec ? fastPrices[spec.asset] ?? mkt?.spotPrice ?? null : null;
        if (mkt && !mkt.state.resolved && spec && liveSpot !== null && liveSpot > 0) {
          const implied = evaluateOracleOutcome(spec, liveSpot);
          return { ...item, leadingNow: implied === item.side };
        }
        return item;
      })
      .sort((a, b) => rank[a.status] - rank[b.status] || b.timestampMs - a.timestampMs);
  }, [accountActivity.items, fastPrices]);

  const autoFeaturedMarket = useMemo(
    () =>
      selectFeaturedMarket(
        markets,
        nowSecs,
        clusterConfig.collateralMint.toBase58(),
      ),
    [markets, nowSecs, clusterConfig.collateralMint],
  );

  const pinnedMarket = useMemo(
    () =>
      pinnedFeaturedPda
        ? markets.find(
            (m) =>
              m.marketPda === pinnedFeaturedPda &&
              !m.state.resolved &&
              m.oracleSpec !== null,
          ) ?? null
        : null,
    [markets, pinnedFeaturedPda],
  );

  const featuredMarket = pinnedMarket ?? autoFeaturedMarket;
  const isPinnedFeatured = Boolean(
    pinnedMarket && autoFeaturedMarket && pinnedMarket.marketPda !== autoFeaturedMarket.marketPda,
  );

  const openTradeModal = useCallback(
    (
      mkt: PulseMarketView,
      initialDir?: SwapDirection,
      initialAmt?: string,
    ) => {
      setModalInitialDirection(initialDir);
      setModalInitialAmountStr(initialAmt);
      setSelectedMarketFallback(mkt);
      setSelectedMarketPda(mkt.marketPda);
    },
    [],
  );

  const handleOpenMarketByPda = async (pda: string) => {
    setModalInitialDirection(undefined);
    setModalInitialAmountStr(undefined);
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
        void refreshData(true);
        return;
      }
    } catch {
      // fall through to toast
    }
    notify("info", `Market ${pda} not found on current cluster — refreshing list`);
    void refreshData(true);
  };

  if (!hasEntered) {
    return (
      <>
        <CursorEffectsLayer theme={uiTheme} enabled={cursorFxEnabled} />
        <OnboardingLanding
          uiTheme={uiTheme}
          isMainnetConfigured={clusterConfig.isMainnet}
          onToggleTheme={handleToggleTheme}
          onEnterDemo={(withTour) => {
            if (clusterConfig.isMainnet) {
              setHasEnteredDashboard(true);
              setSavedClusterOverride("devnet");
              window.location.reload();
              return;
            }
            setHasEnteredDashboard(true);
            setHasEntered(true);
            if (withTour) {
              setTimeout(() => setShowTour(true), 350);
            }
          }}
          onSwitchAndEnterReal={(targetCluster) => {
            setHasEnteredDashboard(true);
            setSavedClusterOverride(targetCluster);
            window.location.reload();
          }}
          onEnterRealConnected={(withTour) => {
            setHasEnteredDashboard(true);
            setHasEntered(true);
            if (withTour) {
              setTimeout(() => setShowTour(true), 350);
            }
          }}
        />
      </>
    );
  }

  return (
    <div className="pp-canvas-bg min-h-screen text-zinc-100">
      <CursorEffectsLayer theme={uiTheme} enabled={cursorFxEnabled} />
      <ConfettiBurst burstKey={claimConfettiKey} />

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
        uiTheme={uiTheme}
        onSetTheme={setUiTheme}
        cursorFxEnabled={cursorFxEnabled}
        onToggleCursorFx={handleToggleCursorFx}
        unreadNotifsCount={accountActivity.unreadCount}
        onOpenActivity={() => {
          setShowActivity(true);
          handleMarkAllNotifsRead();
        }}
        onReplayIntro={() => setHasEntered(false)}
        onRefreshBalances={refreshBalances}
        onRefillBurner={burner.refill}
        onRefillAdapter={refillAdapter}
        onExportBurner={burner.exportKey}
        onImportBurner={burner.importKey}
        onResetBurner={burner.reset}
        onOpenGuide={() => setShowTour(true)}
        onNotify={(k, m) => notify(k, m)}
      />

      <OracleTickerStrip
        prices={prices}
        fastPrices={fastPrices}
        selectedAsset={selectedAsset}
        onSelectAsset={setSelectedAsset}
      />

      <main className="mx-auto max-w-7xl px-4 py-6">
        {/* Mainnet Login Gate Reminder if disconnected */}
        {clusterConfig.isMainnet && !anchorWallet && (
          <div className="pp-animate-panel mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-400/40 bg-amber-500/10 p-4 text-xs shadow-lg">
            <div className="flex items-center gap-2.5">
              <Wallet className="h-5 w-5 shrink-0 text-amber-300" />
              <div>
                <div className="font-bold text-white">
                  Wallet Login Required for Real USDC Mode (Mainnet-Beta)
                </div>
                <div className="text-zinc-300">
                  Connect Phantom or Solflare to trade real USDC, or return to the Free Demo
                  (no login needed).
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setWalletModalVisible(true)}
                className="rounded-xl bg-amber-400 px-3.5 py-2 text-xs font-bold text-zinc-950 hover:bg-amber-300"
              >
                Connect Wallet
              </button>
              <button
                type="button"
                onClick={() => {
                  setSavedClusterOverride("devnet");
                  window.location.reload();
                }}
                className="rounded-xl border border-white/[0.12] bg-zinc-900 px-3 py-2 text-xs font-semibold text-zinc-200 hover:bg-zinc-800"
              >
                Use Free Demo (Devnet)
              </button>
            </div>
          </div>
        )}

        {/* Hero / Featured Hot Round */}
        {viewMode === "simple" ? (
          <section
            data-tour={!featuredMarket ? "hot-round" : undefined}
            className="pp-spotlight mb-5 grid grid-cols-1 gap-5 rounded-2xl border border-white/[0.08] bg-[#111218]/90 p-5 shadow-2xl lg:grid-cols-12 lg:items-center"
          >
            <div className={featuredMarket ? "space-y-3 lg:col-span-6" : "space-y-3 lg:col-span-12"}>
              <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300 ring-1 ring-emerald-400/25">
                <Flame className="h-3.5 w-3.5" />
                5–60 Min Crypto Predictions • Powered by Solana pm-AMM
              </div>
              <h1 className="text-xl font-bold tracking-tight text-white sm:text-2xl">
                Predict SOL, BTC, ETH &amp; JUP Prices in One Tap
              </h1>
              <p className="max-w-xl text-xs leading-relaxed text-slate-300">
                Pick <strong className="text-emerald-300">YES</strong> or{" "}
                <strong className="text-rose-300">NO</strong> against live multi-oracle spot
                prices. Winning tokens pay{" "}
                <strong className="text-white">
                  1.00 {clusterConfig.collateralSymbol}
                </strong>{" "}
                each once the round ends.
              </p>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-xl border border-white/[0.07] bg-zinc-950/75 px-3 py-2">
                  <div className="text-[10px] uppercase text-zinc-500">Live Rounds</div>
                  <div className="font-mono text-base font-bold text-emerald-300 tabular-nums">
                    {stats.liveCount}
                  </div>
                </div>
                <div className="rounded-xl border border-white/[0.07] bg-zinc-950/75 px-3 py-2">
                  <div className="text-[10px] uppercase text-zinc-500">Pool TVL</div>
                  <div className="font-mono text-base font-bold text-white tabular-nums">
                    ${stats.totalTvl.toLocaleString("en-US", { maximumFractionDigits: 2 })}
                  </div>
                </div>
                <div className="rounded-xl border border-white/[0.07] bg-zinc-950/75 px-3 py-2">
                  <div className="text-[10px] uppercase text-zinc-500">Settled</div>
                  <div className="font-mono text-base font-bold text-amber-300 tabular-nums">
                    {stats.resolvedCount}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab("traction")}
                  className="rounded-xl border border-white/[0.07] bg-zinc-950/75 px-3 py-2 text-left transition-all hover:border-cyan-400/40 active:scale-[0.98]"
                >
                  <div className="text-[10px] uppercase text-zinc-500">24h Txs</div>
                  <div className="font-mono text-base font-bold text-cyan-300 tabular-nums">
                    {activityStats ? activityStats.txsLast24h : "—"}
                  </div>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setActiveTab("launch")}
                  className="font-semibold text-emerald-300 hover:underline"
                >
                  + Create Custom Round
                </button>
                <span className="text-zinc-600">•</span>
                <button
                  type="button"
                  onClick={() => setShowTour(true)}
                  className="text-zinc-300 hover:text-white hover:underline"
                >
                  Bubble Tour Guide
                </button>
                <span className="text-zinc-600">•</span>
                <button
                  type="button"
                  onClick={() => {
                    setShowActivity(true);
                    handleMarkAllNotifsRead();
                  }}
                  className="text-cyan-300 hover:underline"
                >
                  History &amp; Alerts ({accountActivity.items.length}) →
                </button>
              </div>
            </div>

            {featuredMarket && (
              <div className="lg:col-span-6">
                <FeaturedRoundCard
                  market={featuredMarket}
                  client={activeClient}
                  readClient={readClient}
                  collateralBalance={activeBalances?.usdc ?? null}
                  solBalance={activeBalances?.sol ?? null}
                  clusterConfig={clusterConfig}
                  nowSecs={nowSecs}
                  viewMode={viewMode}
                  userHolding={walletHoldings.holdingsByMarket[featuredMarket.marketPda] ?? null}
                  userTrades={walletTrades}
                  activePositions={activePositionsForChart}
                  isPinnedFeatured={isPinnedFeatured}
                  onResetPinnedFeatured={() => setPinnedFeaturedPda(null)}
                  onSelectMarketPda={(pda) => {
                    const target = markets.find((m) => m.marketPda === pda);
                    if (target && !target.state.resolved && target.oracleSpec && nowSecs < target.endTs) {
                      setPinnedFeaturedPda(pda);
                    } else {
                      void handleOpenMarketByPda(pda);
                    }
                  }}
                  onClaimMarketPda={(pda) => {
                    const win = walletHoldings.unclaimedWins.find(
                      (w) => w.market.marketPda === pda,
                    );
                    if (win) {
                      void handleQuickClaimWin(win);
                    } else {
                      void handleOpenMarketByPda(pda);
                    }
                  }}
                  onOpenModal={openTradeModal}
                  onTradeRecorded={handleRecordTrade}
                  onSuccess={async () => {
                    await Promise.all([
                      refreshData(true),
                      refreshBalances(),
                      refreshWalletHoldings(),
                    ]);
                  }}
                  onNotify={notify}
                />
              </div>
            )}
          </section>
        ) : (
          <section
            data-tour="hot-round"
            className="pp-spotlight mb-5 flex flex-col justify-between gap-4 rounded-2xl border border-white/[0.08] bg-[#111218]/90 p-5 shadow-2xl lg:flex-row lg:items-center"
          >
            <div className="max-w-2xl">
              <div className="mb-1.5 inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300 ring-1 ring-emerald-400/25">
                <Flame className="h-3.5 w-3.5" />
                Solana pm-AMM • Time-Decaying Liquidity L(t) = L₀√(T−t)
              </div>
              <h1 className="text-xl font-bold tracking-tight text-white sm:text-2xl">
                5–60 Min Crypto Price Markets with Autonomous Multi-Oracle Settlement
              </h1>
              <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                Trade micro-duration SOL, BTC, ETH, and JUP outcomes in one tap, seed odds
                from Black-Scholes Φ(d₂), or crowdfund LP liquidity via Commitment Vaults.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-xl border border-white/[0.07] bg-zinc-950/75 px-3.5 py-2.5">
                <div className="text-[10px] uppercase text-zinc-500">Live Pulses</div>
                <div className="font-mono text-lg font-bold text-emerald-300 tabular-nums">
                  {stats.liveCount}
                </div>
              </div>
              <div className="rounded-xl border border-white/[0.07] bg-zinc-950/75 px-3.5 py-2.5">
                <div className="text-[10px] uppercase text-zinc-500">Crowd Vaults</div>
                <div className="font-mono text-lg font-bold text-cyan-300 tabular-nums">
                  {stats.vaultCount}
                </div>
              </div>
              <div className="rounded-xl border border-white/[0.07] bg-zinc-950/75 px-3.5 py-2.5">
                <div className="text-[10px] uppercase text-zinc-500">Pool TVL</div>
                <div className="font-mono text-lg font-bold text-white tabular-nums">
                  ${stats.totalTvl.toLocaleString("en-US", { maximumFractionDigits: 2 })}
                </div>
              </div>
              <div className="rounded-xl border border-white/[0.07] bg-zinc-950/75 px-3.5 py-2.5">
                <div className="text-[10px] uppercase text-zinc-500">Auto-Resolved</div>
                <div className="font-mono text-lg font-bold text-amber-300 tabular-nums">
                  {stats.resolvedCount}
                </div>
              </div>
            </div>
          </section>
        )}

        {/* 3-Step Friendly Onboarding Strip (Simple Mode) */}
        {viewMode === "simple" && !onboardingDismissed && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#111218]/80 px-4 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
              <span className="inline-flex items-center gap-1.5 text-zinc-200">
                <CheckCircle2
                  className={`h-3.5 w-3.5 ${
                    (activeBalances?.usdc ?? 0) > 0
                      ? "text-emerald-400"
                      : "text-zinc-500"
                  }`}
                />
                <span>
                  <strong className="text-white">1.</strong>{" "}
                  {(activeBalances?.usdc ?? 0) > 0
                    ? `${activeBalances?.usdc.toFixed(0)} ${clusterConfig.collateralSymbol} Ready`
                    : clusterConfig.isMainnet
                      ? "Connect Phantom / Solflare (Real USDC)"
                      : "Free Demo Balance Ready"}
                </span>
              </span>
              <span className="inline-flex items-center gap-1.5 text-zinc-200">
                <Sparkles className="h-3.5 w-3.5 text-cyan-400" />
                <span>
                  <strong className="text-white">2.</strong> Pick YES / NO in 1 Tap
                </span>
              </span>
              <span className="inline-flex items-center gap-1.5 text-zinc-200">
                <ShieldCheck className="h-3.5 w-3.5 text-amber-300" />
                <span>
                  <strong className="text-white">3.</strong> Multi-Oracle Resolves → Tap{" "}
                  <strong className="text-emerald-300">Claim</strong> to Pull 1{" "}
                  {clusterConfig.collateralSymbol}/win
                </span>
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowTour(true)}
                className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 transition-transform hover:bg-emerald-500/20 active:scale-95"
              >
                Bubble Tour Guide →
              </button>
              <button
                type="button"
                onClick={handleDismissOnboarding}
                className="rounded-md p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
                title="Dismiss quick-start guide"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Claimable On-Chain Escrow Winnings Banner */}
        {walletHoldings.unclaimedWins.length > 0 && (
          <section className="pp-animate-panel pp-spotlight mb-5 rounded-2xl border border-emerald-400/40 bg-emerald-500/10 p-4 shadow-xl">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-300">
                  <Trophy className="h-4 w-4 text-amber-300" />
                  Winnings Ready in On-Chain Escrow (+
                  {walletHoldings.totalUnclaimedUsdc.toFixed(2)}{" "}
                  {clusterConfig.collateralSymbol})
                </div>
                <p className="mt-1 max-w-2xl text-[11px] leading-relaxed text-zinc-300">
                  Your {clusterConfig.collateralSymbol} payout stays locked safely inside
                  the pm-AMM program&apos;s PDA vault until you sign a 1-tap claim (burning
                  winning YES/NO tokens for 1.00 {clusterConfig.collateralSymbol} each
                  straight to your wallet).
                </p>
              </div>
              <span className="rounded-full bg-emerald-500/20 px-2.5 py-1 font-mono text-[11px] font-bold text-emerald-300 tabular-nums ring-1 ring-emerald-400/30">
                {walletHoldings.unclaimedWins.length} claimable round
                {walletHoldings.unclaimedWins.length > 1 ? "s" : ""}
              </span>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
              {walletHoldings.unclaimedWins.map((win) => (
                <div
                  key={win.market.marketPda}
                  className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#111218]/90 px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-white">
                      {formatHumanMarketQuestion(win.market.oracleSpec, win.market.name)}
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-emerald-300 tabular-nums">
                      Won {win.winningTokens.toFixed(2)} {win.side.toUpperCase()} → +
                      {win.winningTokens.toFixed(2)} {clusterConfig.collateralSymbol}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={claimingPda === win.market.marketPda || !activeClient}
                    onClick={() => void handleQuickClaimWin(win)}
                    className="shrink-0 rounded-xl bg-emerald-500 px-3 py-2 text-xs font-bold text-zinc-950 transition-all hover:bg-emerald-400 active:scale-[0.97] disabled:opacity-50"
                  >
                    {claimingPda === win.market.marketPda
                      ? "Claiming..."
                      : `Claim +${win.winningTokens.toFixed(2)} ${clusterConfig.collateralSymbol}`}
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Primary Navigation Tabs + Simple/Pro Toggle */}
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div
            data-tour="nav-tabs"
            className="flex flex-wrap gap-1.5 rounded-xl bg-zinc-900/90 p-1 ring-1 ring-white/[0.08]"
          >
            {(
              [
                { id: "markets", label: "Pulse Markets", icon: Activity },
                { id: "vaults", label: "Commitment Vaults", icon: Users },
                { id: "launch", label: "Launch Studio", icon: PlusCircle },
                { id: "traction", label: "Traction & Leaders", icon: Trophy },
                { id: "proofs", label: "Oracle Proofs & Math", icon: ShieldCheck },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-all active:scale-[0.98] ${
                    activeTab === t.id
                      ? "bg-gradient-to-r from-emerald-500/20 to-cyan-500/20 text-white ring-1 ring-emerald-400/40"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 text-emerald-400" />
                  {t.label}
                  {t.id === "vaults" && vaults.length > 0 && (
                    <span className="rounded bg-black/30 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300 tabular-nums">
                      {vaults.length}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Simple vs Pro View Toggle */}
            <div className="flex rounded-lg bg-zinc-900/90 p-0.5 ring-1 ring-white/[0.08]">
              <button
                type="button"
                onClick={() => handleChangeViewMode("simple")}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-all ${
                  viewMode === "simple"
                    ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/30"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <Sparkles className="h-3 w-3" /> Simple
              </button>
              <button
                type="button"
                onClick={() => handleChangeViewMode("pro")}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-all ${
                  viewMode === "pro"
                    ? "bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-400/30"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <Microscope className="h-3 w-3" /> Pro Quant
              </button>
            </div>

            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/[0.08] bg-zinc-900/80 px-2.5 py-1.5 text-[11px] text-zinc-300">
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
              onClick={() => void refreshData(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-white active:scale-[0.98] disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
              {refreshing ? "Syncing..." : "Refresh"}
            </button>
          </div>
        </div>

        {dataError &&
          (clusterConfig.isMainnet && /403|Forbidden|429|rate|Access/i.test(dataError) ? (
            <div className="pp-animate-panel mb-5 rounded-2xl border border-cyan-400/30 bg-[#111218]/95 p-5 shadow-xl">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="max-w-2xl">
                  <div className="mb-1.5 inline-flex items-center gap-1.5 rounded-full bg-cyan-500/15 px-2.5 py-0.5 text-[10px] font-bold text-cyan-300 ring-1 ring-cyan-400/30">
                    <KeyRound className="h-3 w-3" /> MAINNET SETUP STEP • 2 QUICK STEPS
                  </div>
                  <h3 className="text-sm font-bold text-white sm:text-base">
                    Connect a Private Mainnet RPC to Sync Live Markets &amp; Balances
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-zinc-300">
                    Solana&apos;s public Mainnet endpoint restricts direct browser apps. Paste your
                    own <strong className="text-white">Helius</strong> or{" "}
                    <strong className="text-white">OrbitFlare</strong> RPC URL below to test
                    Mainnet locally. When deploying for users, set{" "}
                    <code className="text-cyan-300">VITE_RPC_URL</code> in your hosting env so
                    every player connects seamlessly without pasting anything.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSavedClusterOverride("devnet");
                    setSavedRpcOverride("");
                    window.location.reload();
                  }}
                  className="shrink-0 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400"
                >
                  Use Free Devnet Demo Instead
                </button>
              </div>

              <div className="mt-3.5 flex flex-wrap items-center gap-2">
                <a
                  href="https://www.helius.dev/"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/30 bg-cyan-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-cyan-300 hover:bg-cyan-500/20"
                >
                  1. Get Free Helius Key <ExternalLink className="h-3 w-3" />
                </a>
                <button
                  type="button"
                  onClick={() => {
                    setMainnetRpcInput("https://mainnet.helius-rpc.com/?api-key=");
                    setMainnetRpcError(null);
                  }}
                  className="rounded-lg border border-white/[0.1] bg-zinc-900 px-2.5 py-1.5 text-[11px] font-medium text-zinc-300 hover:text-white"
                >
                  Use Helius Template
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMainnetRpcInput("https://rpc.orbitflare.com/?api-key=");
                    setMainnetRpcError(null);
                  }}
                  className="rounded-lg border border-white/[0.1] bg-zinc-900 px-2.5 py-1.5 text-[11px] font-medium text-zinc-300 hover:text-white"
                >
                  Use OrbitFlare Template
                </button>
              </div>

              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  value={mainnetRpcInput}
                  onChange={(e) => {
                    setMainnetRpcInput(e.target.value);
                    setMainnetRpcError(null);
                  }}
                  placeholder="2. Paste RPC URL: https://mainnet.helius-rpc.com/?api-key=YOUR_KEY"
                  className="flex-1 rounded-xl border border-zinc-700 bg-zinc-950/80 px-3 py-2 font-mono text-xs text-white focus:border-cyan-400 focus:outline-none"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const trimmed = mainnetRpcInput.trim();
                      if (!trimmed || !isValidHttpUrl(trimmed)) {
                        setMainnetRpcError("Enter a valid https:// Mainnet RPC URL with your key.");
                        return;
                      }
                      setSavedRpcOverride(trimmed);
                      window.location.reload();
                    }}
                    className="rounded-xl bg-cyan-400 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-300"
                  >
                    Save &amp; Connect
                  </button>
                  <button
                    type="button"
                    onClick={() => void refreshData(true)}
                    className="rounded-xl border border-white/[0.1] bg-zinc-900 px-3 py-2 text-xs font-semibold text-zinc-300 hover:bg-zinc-800"
                  >
                    Retry
                  </button>
                </div>
              </div>
              {mainnetRpcError && (
                <p className="mt-1.5 text-xs text-rose-400">{mainnetRpcError}</p>
              )}
            </div>
          ) : (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
              <span>
                <strong>Sync Notice:</strong> {dataError}
              </span>
              <button
                type="button"
                onClick={() => void refreshData(true)}
                className="shrink-0 rounded-lg bg-rose-500/20 px-2.5 py-1 font-semibold hover:bg-rose-500/30"
              >
                Retry
              </button>
            </div>
          ))}

        {/* MARKETS VIEW */}
        {activeTab === "markets" && (
          <div key="markets" className="pp-animate-panel">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: "live", label: "Live Trading", count: statusCounts.live },
                    { id: "pending", label: "Pending Resolution", count: statusCounts.pending },
                    { id: "resolved", label: "Resolved", count: statusCounts.resolved },
                    { id: "all", label: "All", count: statusCounts.all },
                  ] as const
                ).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setStatusFilter(s.id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-all active:scale-[0.98] ${
                      statusFilter === s.id
                        ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/30"
                        : "bg-zinc-900/75 text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    <span>{s.label}</span>
                    <span className="rounded bg-black/30 px-1.5 py-0.5 font-mono text-[10px] tabular-nums">
                      {s.count}
                    </span>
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
                    className="h-56 animate-pulse rounded-2xl border border-white/[0.07] bg-zinc-900/50"
                  />
                ))}
              </div>
            ) : filteredMarkets.length === 0 ? (
              clusterConfig.isMainnet &&
              dataError &&
              /403|Forbidden|429|rate|Access/i.test(dataError) ? null : (
              <div className="rounded-2xl border border-white/[0.08] bg-[#111218] p-10 text-center">
                <Activity className="mx-auto mb-3 h-8 w-8 text-emerald-400/70" />
                <h3 className="text-base font-semibold text-white">
                  No markets match this filter
                </h3>
                <p className="mx-auto mt-1 max-w-md text-xs text-zinc-400">
                  Launch a 5m–60m crypto Pulse Market in one click or enable{" "}
                  <em>Include All {clusterConfig.cluster} Markets</em> to browse every
                  on-chain pool.
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveTab("launch")}
                    className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-zinc-950 transition-transform hover:bg-emerald-400 active:scale-[0.98]"
                  >
                    Open Launch Studio
                  </button>
                  {!includeAllDevnet && (
                    <button
                      type="button"
                      onClick={() => setIncludeAllDevnet(true)}
                      className="rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2 text-xs font-semibold text-zinc-200 hover:bg-zinc-800"
                    >
                      Browse All {clusterConfig.cluster} Markets
                    </button>
                  )}
                </div>
              </div>
              )
            ) : (
              <>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {visibleMarkets.map((m) => (
                    <MarketCard
                      key={m.marketPda}
                      market={m}
                      nowSecs={nowSecs}
                      collateralSymbol={clusterConfig.collateralSymbol}
                      expectedCollateralMint={clusterConfig.collateralMint.toBase58()}
                      viewMode={viewMode}
                      holding={walletHoldings.holdingsByMarket[m.marketPda] ?? null}
                      onOpenTrade={(mkt, initialDir) => openTradeModal(mkt, initialDir)}
                    />
                  ))}
                </div>
                {filteredMarkets.length > visibleMarkets.length && (
                  <div className="mt-5 text-center">
                    <button
                      type="button"
                      onClick={() =>
                        setVisibleMarketCount((prev) => prev + MARKET_PAGE_SIZE)
                      }
                      className="rounded-xl border border-zinc-700 bg-zinc-900 px-5 py-2 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 active:scale-[0.98]"
                    >
                      Show More Markets ({visibleMarkets.length} of{" "}
                      {filteredMarkets.length})
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* VAULTS VIEW */}
        {activeTab === "vaults" && (
          <div key="vaults" className="pp-animate-panel">
            <VaultList
              vaults={vaults}
              client={activeClient}
              readClient={readClient}
              activePubkey={activePubkey}
              collateralBalance={activeBalances?.usdc ?? null}
              includeAllDevnet={includeAllDevnet}
              clusterConfig={clusterConfig}
              nowSecs={nowSecs}
              onRefreshAll={async () => {
                await Promise.all([refreshData(true), refreshBalances()]);
              }}
              onOpenMarketByPda={handleOpenMarketByPda}
              onOpenLaunchVault={() => {
                setLaunchInitialMode("vault");
                setActiveTab("launch");
              }}
              onToggleIncludeAll={() => setIncludeAllDevnet(true)}
              onNotify={notify}
            />
          </div>
        )}

        {/* LAUNCH STUDIO */}
        {activeTab === "launch" && (
          <div key="launch" className="pp-animate-panel">
            <LaunchStudio
              prices={prices}
              client={activeClient}
              collateralBalance={activeBalances?.usdc ?? null}
              solBalance={activeBalances?.sol ?? null}
              initialMode={launchInitialMode}
              clusterConfig={clusterConfig}
              resolverUrl={resolverUrl}
              viaResolver={viaResolver}
              resolverHealth={resolverHealth}
              onCreated={async (targetTab) => {
                await Promise.all([refreshData(true), refreshBalances()]);
                setActiveTab(targetTab);
              }}
              onNotify={notify}
            />
          </div>
        )}

        {/* TRACTION & LEADERS */}
        {activeTab === "traction" && (
          <div key="traction" className="pp-animate-panel">
            <TractionStatsPanel
              markets={markets}
              vaults={vaults}
              resolutions={resolutions}
              activityStats={activityStats}
              clusterConfig={clusterConfig}
              nowSecs={nowSecs}
              onSelectMarket={(mkt) => openTradeModal(mkt)}
            />
          </div>
        )}

        {/* PROOFS & MATH */}
        {activeTab === "proofs" && (
          <div key="proofs" className="pp-animate-panel">
            <ProofsAndMathView
              resolutions={resolutions}
              markets={markets}
              clusterConfig={clusterConfig}
              onOpenMarketByPda={handleOpenMarketByPda}
            />
          </div>
        )}
      </main>

      {/* Trade / LP Modal */}
      {selectedMarket && (
        <TradeModal
          market={selectedMarket}
          client={activeClient}
          readClient={readClient}
          activePubkey={activePubkey}
          collateralBalance={activeBalances?.usdc ?? null}
          solBalance={activeBalances?.sol ?? null}
          clusterConfig={clusterConfig}
          resolverUrl={resolverUrl}
          viaResolver={viaResolver}
          nowSecs={nowSecs}
          viewMode={viewMode}
          initialDirection={modalInitialDirection}
          initialAmountStr={modalInitialAmountStr}
          userTrades={walletTrades}
          activePositions={activePositionsForChart}
          onSelectMarketPda={(pda) => void handleOpenMarketByPda(pda)}
          onClose={() => {
            setSelectedMarketPda(null);
            setSelectedMarketFallback(null);
            setModalInitialDirection(undefined);
            setModalInitialAmountStr(undefined);
          }}
          onTradeRecorded={handleRecordTrade}
          onSuccess={async () => {
            await Promise.all([
              refreshData(true),
              refreshBalances(),
              refreshWalletHoldings(),
            ]);
          }}
          onNotify={notify}
        />
      )}

      {/* Real-Element Spotlight Coachmark Bubble Tour */}
      <CoachmarkTour
        open={showTour}
        isMainnet={clusterConfig.isMainnet}
        collateralSymbol={clusterConfig.collateralSymbol}
        onClose={() => setShowTour(false)}
      />

      {/* Wallet Bet History & Win/Loss Notification Drawer */}
      <ActivityDrawer
        open={showActivity}
        summary={accountActivity}
        cluster={clusterConfig.cluster}
        collateralSymbol={clusterConfig.collateralSymbol}
        activePubkey={activePubkey}
        claimingPda={claimingPda}
        onClose={() => setShowActivity(false)}
        onMarkAllRead={handleMarkAllNotifsRead}
        onClaimWin={handleQuickClaimWin}
        onOpenMarket={(mkt) => openTradeModal(mkt)}
      />

      {/* Toast Stack */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 flex max-w-sm flex-col gap-2">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`pp-animate-panel flex items-start justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs shadow-2xl backdrop-blur-md ${
                t.kind === "success"
                  ? "border-emerald-500/40 bg-emerald-950/90 text-emerald-100"
                  : t.kind === "error"
                    ? "border-rose-500/40 bg-rose-950/90 text-rose-100"
                    : "border-cyan-500/40 bg-zinc-900/95 text-cyan-100"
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
                className="text-zinc-400 hover:text-white"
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
    <TerminalErrorBoundary>
      <ConnectionProvider endpoint={runtime.clusterConfig.rpcUrl}>
        <WalletProvider wallets={wallets} autoConnect>
          <WalletModalProvider>
            <PredictPulseDashboard runtime={runtime} />
          </WalletModalProvider>
        </WalletProvider>
      </ConnectionProvider>
    </TerminalErrorBoundary>
  );
}
