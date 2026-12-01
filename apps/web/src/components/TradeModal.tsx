import { useCallback, useEffect, useMemo, useState } from "react";
import { BN } from "@anchor-lang/core";
import {
  i80f48ToNumber,
  poolValue,
  simulateLpDeposit,
  solscanTxUrl,
  type MarketAccount,
  type PmAmmClient,
  type SwapDirection,
} from "@pm-amm/sdk";
import { PublicKey } from "@solana/web3.js";
import {
  ArrowDownRight,
  ArrowLeftRight,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  Droplets,
  ExternalLink,
  Scale,
  Share2,
  ShieldCheck,
  X,
} from "lucide-react";
import {
  ORACLE_FEEDS,
  computeDigitalOptionBps,
  computeLpValueSummary,
  formatCollateralAmount,
  formatCountdown,
  formatStrikeUsd,
  marketState,
  minOutput,
  parseMicroUnits,
  quoteSwap,
  type ClusterConfig,
} from "@predict-pulse/shared";
import {
  sendClaimWinningsWithCollateral,
  sendDepositLiquidityWithCollateral,
  sendRedeemPairWithCollateral,
  sendSwapWithCollateral,
} from "../lib/collateral-tx";
import {
  fetchSingleMarketAccount,
  fetchUserMarketPosition,
  formatMicroFloor,
  formatOnChainError,
  triggerKeeperTick,
  type PulseMarketView,
  type UserMarketPosition,
} from "../lib/market-client";
import {
  buildShareToXUrl,
  formatHumanMarketQuestion,
  getOutcomeDirectionLabels,
  type UiViewMode,
} from "../lib/ux-helpers";
import { ConfettiBurst } from "./ConfettiBurst";
import { LivePriceSparkline } from "./LivePriceSparkline";
import { formatUsd } from "./OracleTickerStrip";
import { getAssetLiveSnapshot } from "../lib/live-price-feed";
import { useLiveClockSecs } from "../hooks/useClock";
import type { AccountActivityItem, WalletTradeRecord } from "../lib/wallet-history";

interface TradeModalProps {
  market: PulseMarketView;
  client: PmAmmClient | null;
  readClient: PmAmmClient;
  activePubkey: string | null;
  collateralBalance: number | null;
  solBalance: number | null;
  clusterConfig: ClusterConfig;
  resolverUrl: string;
  viaResolver: boolean;
  nowSecs?: number;
  viewMode?: UiViewMode;
  initialDirection?: SwapDirection;
  initialAmountStr?: string;
  userTrades?: WalletTradeRecord[];
  activePositions?: AccountActivityItem[];
  onSelectMarketPda?: (marketPda: string) => void;
  onClose: () => void;
  onTradeRecorded?: (rec: {
    marketPda: string;
    question: string;
    action: "bet_yes" | "bet_no" | "claim";
    stakeUsdc: number;
    estTokens: number;
    entryPriceUsd?: number;
    txSig: string;
  }) => void;
  onSuccess: () => Promise<void>;
  onNotify: (kind: "success" | "error" | "info", msg: string, txSig?: string) => void;
}

type ModalTab = "swap" | "lp" | "settle";

const SWAP_OPTIONS: Array<{ dir: SwapDirection; label: string; inLabel: string; outLabel: string }> = [
  { dir: "usdcToYes", label: "Buy YES", inLabel: "USDC", outLabel: "YES" },
  { dir: "usdcToNo", label: "Buy NO", inLabel: "USDC", outLabel: "NO" },
  { dir: "yesToUsdc", label: "Sell YES", inLabel: "YES", outLabel: "USDC" },
  { dir: "noToUsdc", label: "Sell NO", inLabel: "NO", outLabel: "USDC" },
  { dir: "yesToNo", label: "YES → NO", inLabel: "YES", outLabel: "NO" },
  { dir: "noToYes", label: "NO → YES", inLabel: "NO", outLabel: "YES" },
];

export function TradeModal(props: TradeModalProps) {
  const {
    market,
    client,
    readClient,
    activePubkey,
    collateralBalance,
    solBalance,
    clusterConfig,
    resolverUrl,
    viaResolver,
    viewMode = "simple",
    initialDirection,
    initialAmountStr,
    userTrades = [],
    activePositions = [],
    onSelectMarketPda,
    onClose,
    onTradeRecorded,
    onSuccess,
    onNotify,
  } = props;

  const nowSecs = useLiveClockSecs(!market.state.resolved);
  const isSimple = viewMode === "simple";
  const isSolCollateral = clusterConfig.isNativeSolCollateral;
  const colDecimals = clusterConfig.collateralDecimals;
  const colScale = 10 ** colDecimals;
  const humanQuestion = formatHumanMarketQuestion(market.oracleSpec, market.name);
  const sideLabels = getOutcomeDirectionLabels(market.oracleSpec);

  const [rawMarket, setRawMarket] = useState<MarketAccount | null>(null);
  const [position, setPosition] = useState<UserMarketPosition | null>(null);
  const [busy, setBusy] = useState(false);
  const [confettiKey, setConfettiKey] = useState(0);
  const [lastConfirmedShare, setLastConfirmedShare] = useState<{
    kind: "call" | "win";
    sideLabel: string;
    amountUsdc: string;
    payoutUsdc?: string;
    multiplier?: string;
    txSig: string;
  } | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, onClose]);

  const marketPk = useMemo(() => new PublicKey(market.marketPda), [market.marketPda]);

  const liveState = useMemo(
    () => (rawMarket ? marketState(rawMarket, nowSecs) : market.state),
    [rawMarket, market.state, nowSecs],
  );
  const liveEndTs = rawMarket ? rawMarket.endTs.toNumber() : market.endTs;
  const liveLZero = rawMarket ? i80f48ToNumber(rawMarket.lZero) : market.lZero;
  const liveTotalLpSharesNum = rawMarket
    ? i80f48ToNumber(rawMarket.totalLpShares)
    : market.totalLpSharesUsdc * colScale;
  const livePoolValueUsdc =
    liveState.lEff > 0 && !liveState.resolved
      ? poolValue(liveState.price, liveState.lEff) / colScale
      : 0;

  const secondsLeft = Math.max(0, liveEndTs - nowSecs);
  const expired = secondsLeft === 0;
  const resolved = liveState.resolved;
  const winner = liveState.winner;

  const liveFairYesBps = useMemo(() => {
    if (!market.oracleSpec || market.spotPrice === null) return market.fairYesBps;
    if (expired || resolved) {
      return market.impliedWinnerNow === "yes" ? 10_000 : 0;
    }
    return computeDigitalOptionBps({
      spot: market.spotPrice,
      strike: market.oracleSpec.strike,
      operator: market.oracleSpec.operator,
      durationSecs: Math.max(60, secondsLeft),
      annualVol: ORACLE_FEEDS[market.oracleSpec.asset].defaultAnnualVol,
    });
  }, [market.oracleSpec, market.spotPrice, market.fairYesBps, market.impliedWinnerNow, expired, resolved, secondsLeft]);

  const [tab, setTab] = useState<ModalTab>(
    market.state.resolved || nowSecs >= market.endTs ? "settle" : "swap",
  );
  const [direction, setDirection] = useState<SwapDirection>(
    initialDirection ?? "usdcToYes",
  );
  const [showAllDirections, setShowAllDirections] = useState<boolean>(
    () =>
      viewMode === "pro" ||
      (initialDirection !== undefined &&
        initialDirection !== "usdcToYes" &&
        initialDirection !== "usdcToNo"),
  );
  const [amountStr, setAmountStr] = useState(
    initialAmountStr ?? (isSolCollateral ? "0.1" : "5"),
  );
  const [slippageBps, setSlippageBps] = useState(100);
  const [lpDepositStr, setLpDepositStr] = useState(isSolCollateral ? "0.2" : "10");
  const [redeemStr, setRedeemStr] = useState(isSolCollateral ? "0.1" : "1");

  useEffect(() => {
    setDirection(initialDirection ?? "usdcToYes");
    if (initialAmountStr) {
      setAmountStr(initialAmountStr);
    } else {
      setAmountStr(isSolCollateral ? "0.1" : "5");
    }
    setLpDepositStr(isSolCollateral ? "0.2" : "10");
    setRedeemStr(isSolCollateral ? "0.1" : "1");
    setLastConfirmedShare(null);
    setShowAllDirections(
      viewMode === "pro" ||
        (initialDirection !== undefined &&
          initialDirection !== "usdcToYes" &&
          initialDirection !== "usdcToNo"),
    );
  }, [market.marketPda, initialDirection, initialAmountStr, viewMode, isSolCollateral]);

  const reloadDetail = useCallback(async () => {
    const [acc, pos] = await Promise.all([
      fetchSingleMarketAccount(readClient, market.marketPda).catch(() => null),
      activePubkey
        ? fetchUserMarketPosition(
            readClient,
            marketPk,
            new PublicKey(activePubkey),
            colDecimals,
          ).catch(() => null)
        : Promise.resolve(null),
    ]);
    return { acc, pos };
  }, [readClient, market.marketPda, marketPk, activePubkey, colDecimals]);

  useEffect(() => {
    let cancelled = false;
    setRawMarket(null);
    setPosition(null);
    void reloadDetail().then(({ acc, pos }) => {
      if (cancelled) return;
      if (acc) setRawMarket(acc);
      setPosition(pos);
    });
    return () => {
      cancelled = true;
    };
  }, [reloadDetail]);

  const selectedSwapMeta =
    SWAP_OPTIONS.find((o) => o.dir === direction) ?? SWAP_OPTIONS[0];

  const amountMicro = parseMicroUnits(amountStr, colDecimals);
  const collateralMicro =
    collateralBalance !== null ? Math.floor(Math.max(0, collateralBalance) * colScale) : null;
  const swapExceedsBalance =
    selectedSwapMeta.inLabel === "USDC"
      ? collateralMicro !== null && amountMicro > collateralMicro
      : position !== null &&
        amountMicro >
          (selectedSwapMeta.inLabel === "YES"
            ? position.yesBalanceRaw
            : position.noBalanceRaw);

  const quoteResult = useMemo(() => {
    if (!rawMarket || amountMicro <= 0 || expired || resolved) {
      return { quote: null, error: null as string | null };
    }
    try {
      const q = quoteSwap(rawMarket, direction, amountMicro, nowSecs);
      return { quote: q, error: null };
    } catch (err) {
      return {
        quote: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [rawMarket, direction, amountMicro, nowSecs, expired, resolved]);

  const lpAmountNum = Number(lpDepositStr);
  const lpExceedsBalance =
    collateralBalance !== null && Number.isFinite(lpAmountNum) && lpAmountNum > collateralBalance;
  const lpPreview = useMemo(() => {
    if (!Number.isFinite(lpAmountNum) || lpAmountNum <= 0) return null;
    const sim = simulateLpDeposit(
      lpAmountNum * colScale,
      liveState.price,
      liveState.lEff,
      liveTotalLpSharesNum,
      Math.max(1, secondsLeft),
      liveLZero,
    );
    return {
      poolSharePct: sim.poolSharePct,
      newPoolValueUsdc: sim.newPoolValue / colScale,
      estDailyYieldUsdc: sim.estDailyYield / colScale,
    };
  }, [lpAmountNum, colScale, liveState.price, liveState.lEff, liveTotalLpSharesNum, secondsLeft, liveLZero]);

  const lpSummary = useMemo(() => {
    if (!rawMarket || !position) return null;
    return computeLpValueSummary({
      lpSharesNum: position.lpSharesNum,
      totalLpSharesNum: liveTotalLpSharesNum,
      depositedUsdc: position.lpDepositedUsdc,
      price: liveState.price,
      lEff: liveState.lEff,
      cumYesPerShare: i80f48ToNumber(rawMarket.cumYesPerShare),
      cumNoPerShare: i80f48ToNumber(rawMarket.cumNoPerShare),
      yesCheckpoint: position.lpYesCheckpoint,
      noCheckpoint: position.lpNoCheckpoint,
      excessYesUsdc: position.lpExcessYes,
      excessNoUsdc: position.lpExcessNo,
      walletYesRaw: position.yesBalanceRaw,
      walletNoRaw: position.noBalanceRaw,
      reserveYesRaw: liveState.x,
      reserveNoRaw: liveState.y,
      resolved: liveState.resolved,
      winner: liveState.winner,
      decimals: colDecimals,
    });
  }, [rawMarket, position, liveTotalLpSharesNum, liveState, colDecimals]);

  const pendingResYes = lpSummary?.pendingResYesUsdc ?? 0;
  const pendingResNo = lpSummary?.pendingResNoUsdc ?? 0;

  const hasUnclaimedResiduals =
    pendingResYes >= 0.000001 || pendingResNo >= 0.000001;
  const collateralMismatch =
    market.collateralMint !== clusterConfig.collateralMint.toBase58();

  const isCreatorAuthority =
    activePubkey !== null && activePubkey === market.authority;

  const refreshDetailNow = async () => {
    const { acc, pos } = await reloadDetail();
    if (acc) setRawMarket(acc);
    setPosition(pos);
  };

  const runTx = async (label: string, fn: () => Promise<string>): Promise<string | null> => {
    if (!client) {
      onNotify("error", "Connect a wallet or wait for burner wallet to finish funding");
      return null;
    }
    setBusy(true);
    try {
      const sig = await fn();
      onNotify("success", `${label} confirmed!`, sig);
      await Promise.all([refreshDetailNow(), onSuccess()]);
      return sig;
    } catch (err) {
      onNotify("error", `${label} failed: ${formatOnChainError(err)}`);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const handleSwap = async () => {
    if (!quoteResult.quote || amountMicro <= 0) return;
    const minOut = minOutput(quoteResult.quote, slippageBps);
    const sig = await runTx(selectedSwapMeta.label, () =>
      sendSwapWithCollateral(
        client!,
        marketPk,
        direction,
        amountMicro,
        minOut,
        market.collateralMint,
      ),
    );
    if (sig && (direction === "usdcToYes" || direction === "usdcToNo")) {
      const stakeNum = amountMicro / colScale;
      const outNum = quoteResult.quote.out / colScale;
      setLastConfirmedShare({
        kind: "call",
        sideLabel: direction === "usdcToYes" ? sideLabels.yesAction : sideLabels.noAction,
        amountUsdc: `${formatCollateralAmount(stakeNum, colDecimals)} ${clusterConfig.collateralSymbol}`,
        payoutUsdc: `${formatCollateralAmount(outNum, colDecimals)} ${clusterConfig.collateralSymbol}`,
        multiplier: stakeNum > 0 ? `${(outNum / stakeNum).toFixed(2)}x` : undefined,
        txSig: sig,
      });
      const liveEntryPrice = market.oracleSpec
        ? getAssetLiveSnapshot(market.oracleSpec.asset, market.spotPrice).latestPrice ?? undefined
        : market.spotPrice ?? undefined;
      onTradeRecorded?.({
        marketPda: market.marketPda,
        question: humanQuestion,
        action: direction === "usdcToYes" ? "bet_yes" : "bet_no",
        stakeUsdc: stakeNum,
        estTokens: outNum,
        entryPriceUsd: liveEntryPrice,
        txSig: sig,
      });
      setConfettiKey((k) => k + 1);
    }
  };

  const handleDepositLp = async () => {
    if (!Number.isFinite(lpAmountNum) || lpAmountNum <= 0) return;
    await runTx("Deposit LP", () =>
      sendDepositLiquidityWithCollateral(
        client!,
        marketPk,
        lpAmountNum,
        market.collateralMint,
      ),
    );
  };

  const handleWithdrawAllLp = async () => {
    if (!position || position.lpSharesBnStr === "0") return;
    await runTx("Withdraw All LP", () =>
      client!.send.withdrawLiquidity(marketPk, new BN(position.lpSharesBnStr)),
    );
  };

  const handleClaimResiduals = async () => {
    await runTx("Claim LP Residuals", () =>
      client!.send.claimLpResiduals(marketPk),
    );
  };

  const handleRedeemPair = async () => {
    const micro = parseMicroUnits(redeemStr, colDecimals);
    if (micro <= 0) return;
    await runTx("Redeem YES+NO Pair", () =>
      sendRedeemPairWithCollateral(client!, marketPk, micro, market.collateralMint),
    );
  };

  const handleClaimWinnings = async () => {
    const claimedAmt = winningBal;
    const sig = await runTx("Claim Winnings", () =>
      sendClaimWinningsWithCollateral(client!, marketPk, market.collateralMint),
    );
    if (sig && winner) {
      setLastConfirmedShare({
        kind: "win",
        sideLabel: winner.toUpperCase(),
        amountUsdc: `${formatCollateralAmount(claimedAmt, colDecimals)} ${winner.toUpperCase()}`,
        payoutUsdc: `${formatCollateralAmount(claimedAmt, colDecimals)} ${clusterConfig.collateralSymbol}`,
        txSig: sig,
      });
      onTradeRecorded?.({
        marketPda: market.marketPda,
        question: humanQuestion,
        action: "claim",
        stakeUsdc: 0,
        estTokens: claimedAmt,
        txSig: sig,
      });
      setConfettiKey((k) => k + 1);
    }
  };

  const handleKeeperResolve = async () => {
    if (!resolverUrl) return;
    setBusy(true);
    try {
      const rep = await triggerKeeperTick(resolverUrl);
      if (rep.resolved > 0) {
        onNotify("success", `Oracle keeper resolved ${rep.resolved} market(s)`);
      } else if (rep.errors.length > 0) {
        onNotify("error", rep.errors[0]);
      } else {
        onNotify("info", "Keeper tick finished (waiting on block timestamp)");
      }
      await Promise.all([refreshDetailNow(), onSuccess()]);
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDirectResolve = async (side: "yes" | "no") => {
    await runTx(`Resolve ${side.toUpperCase()}`, () =>
      client!.send.resolveMarket(marketPk, side),
    );
  };

  const yesPct = liveState.price * 100;
  const maxRedeemableRaw = position
    ? Math.min(position.yesBalanceRaw, position.noBalanceRaw)
    : 0;
  const redeemMicro = parseMicroUnits(redeemStr, colDecimals);
  const winningBal =
    position && winner ? (winner === "yes" ? position.yesBalance : position.noBalance) : 0;
  const missingSolForFees =
    !clusterConfig.isMainnet && solBalance !== null && solBalance < 0.001;

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className="pp-animate-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
    >
      <div className="pp-animate-modal relative max-h-[92vh] w-full max-w-2xl overflow-y-auto overflow-x-hidden rounded-2xl border border-white/[0.1] bg-[#111218] p-5 shadow-2xl">
        <ConfettiBurst burstKey={confettiKey} />
        {/* Header */}
        <div className="mb-4 flex items-start justify-between gap-3 border-b border-white/[0.08] pb-4">
          <div>
            <div className="mb-1 flex flex-wrap items-center gap-2">
              {market.oracleSpec && (
                <span
                  className="rounded-md px-2 py-0.5 text-[11px] font-bold text-slate-950"
                  style={{
                    backgroundColor: ORACLE_FEEDS[market.oracleSpec.asset].accentColor,
                  }}
                >
                  {market.oracleSpec.asset}/USD {market.oracleSpec.operator}{" "}
                  {formatStrikeUsd(market.oracleSpec.asset, market.oracleSpec.strike)}
                </span>
              )}
              <span className="font-mono text-xs text-slate-400">
                {resolved
                  ? `Resolved (${winner?.toUpperCase()})`
                  : expired
                    ? "Expired — Ready to Resolve"
                    : `Closes in ${formatCountdown(secondsLeft)}`}
              </span>
            </div>
            <h2 className="text-base font-bold text-white">
              {isSimple ? humanQuestion : market.name}
            </h2>
            {isSimple && market.oracleSpec && (
              <div className="mt-0.5 truncate font-mono text-[10px] text-slate-500">
                {market.name}
              </div>
            )}
            <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
              <span>YES {yesPct.toFixed(1)}%</span>
              <span>NO {(100 - yesPct).toFixed(1)}%</span>
              <span>
                TVL {formatCollateralAmount(livePoolValueUsdc, colDecimals)}{" "}
                {clusterConfig.collateralSymbol}
              </span>
              <a
                href={market.solscanUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-cyan-300 hover:underline"
              >
                Solscan <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Live Price Chart + Oracle Context */}
        {market.oracleSpec && (
          <div className="mb-4 space-y-2.5">
            <LivePriceSparkline
              asset={market.oracleSpec.asset}
              strike={market.oracleSpec.strike}
              operator={market.oracleSpec.operator}
              spotPrice={market.spotPrice}
              winningSideNow={market.impliedWinnerNow}
              marketPda={market.marketPda}
              collateralSymbol={clusterConfig.collateralSymbol}
              userHolding={
                position
                  ? { yesBalance: position.yesBalance, noBalance: position.noBalance }
                  : null
              }
              userTrades={userTrades}
              activePositions={activePositions}
              onSelectMarketPda={onSelectMarketPda}
              height={148}
            />
            {market.spotPrice !== null && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-zinc-950/75 px-3.5 py-2 text-xs">
                <div>
                  <span className="text-zinc-400">Live Oracle Consensus: </span>
                  <span className="font-mono font-bold text-white">
                    {formatUsd(market.oracleSpec.asset, market.spotPrice)}
                  </span>
                  <span className="ml-2 text-zinc-400">
                    → Currently{" "}
                    <strong
                      className={
                        market.impliedWinnerNow === "yes"
                          ? "text-emerald-400"
                          : "text-rose-400"
                      }
                    >
                      {market.impliedWinnerNow?.toUpperCase()}
                    </strong>
                  </span>
                </div>
                {liveFairYesBps !== null && !resolved && (
                  <div className="font-mono text-[11px] text-cyan-300">
                    Digital Option Fair YES: {(liveFairYesBps / 100).toFixed(1)}%
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* User Position Strip */}
        {(position || collateralBalance !== null) && (
          <div className="mb-4 grid grid-cols-2 gap-2 rounded-xl border border-slate-800 bg-slate-900/60 p-3 text-xs tabular-nums sm:grid-cols-4">
            <div>
              <div className="text-[10px] uppercase text-slate-400">Your YES</div>
              <div className="font-mono font-semibold text-emerald-300">
                {(position?.yesBalance ?? 0).toFixed(4)}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-slate-400">Your NO</div>
              <div className="font-mono font-semibold text-rose-300">
                {(position?.noBalance ?? 0).toFixed(4)}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-slate-400">Your LP</div>
              <div className="font-mono font-semibold text-cyan-300">
                {(position?.lpSharesHuman ?? 0).toFixed(2)} shares
              </div>
            </div>
            <div>
              <div className="text-[10px] text-slate-400">
                <span className="uppercase">Available</span> {clusterConfig.collateralSymbol}
              </div>
              <div className="font-mono font-semibold text-white">
                {collateralBalance !== null
                  ? formatCollateralAmount(collateralBalance, colDecimals)
                  : "—"}
              </div>
            </div>
          </div>
        )}

        {collateralMismatch && (
          <div className="mb-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-200">
            This market settles in mint{" "}
            <code className="font-mono">{market.collateralMint}</code> (not{" "}
            {clusterConfig.collateralSymbol}). Trading/LP is disabled to prevent mint
            mismatches.
          </div>
        )}
        {!client && (
          <div className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
            Wallet not connected — connect an Extension wallet or switch to 1-Tap Burner
            in the header to sign transactions.
          </div>
        )}
        {client && missingSolForFees && (
          <div className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
            Active wallet has {(solBalance ?? 0).toFixed(4)} SOL — send ~0.05 devnet SOL
            via{" "}
            <a
              href="https://faucet.solana.com"
              target="_blank"
              rel="noreferrer"
              className="font-mono underline hover:text-white"
            >
              faucet.solana.com
            </a>{" "}
            to submit on-chain transactions.
          </div>
        )}

        {/* Post-Tx Celebration + Share to X */}
        {lastConfirmedShare && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-400/40 bg-emerald-500/10 px-4 py-3 text-xs">
            <div>
              <div className="font-bold text-emerald-300">
                {lastConfirmedShare.kind === "win"
                  ? "Winnings claimed!"
                  : `Order confirmed: ${lastConfirmedShare.sideLabel}`}
              </div>
              <div className="mt-0.5 text-slate-300">
                {lastConfirmedShare.payoutUsdc
                  ? `Est. return: ${lastConfirmedShare.payoutUsdc}`
                  : lastConfirmedShare.amountUsdc}{" "}
                •{" "}
                <a
                  href={solscanTxUrl(lastConfirmedShare.txSig, clusterConfig.cluster)}
                  target="_blank"
                  rel="noreferrer"
                  className="text-cyan-300 underline"
                >
                  View Tx on Solscan
                </a>
              </div>
            </div>
            <a
              href={buildShareToXUrl({
                kind: lastConfirmedShare.kind,
                question: humanQuestion,
                sideLabel: lastConfirmedShare.sideLabel,
                amountUsdc: lastConfirmedShare.amountUsdc,
                payoutUsdc: lastConfirmedShare.payoutUsdc,
                multiplier: lastConfirmedShare.multiplier,
                appUrl:
                  typeof window !== "undefined" ? window.location.origin : undefined,
              })}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3.5 py-2 text-xs font-bold text-slate-950 shadow hover:bg-slate-200"
            >
              <Share2 className="h-3.5 w-3.5" />
              {lastConfirmedShare.kind === "win" ? "Flex Win on X" : "Share Call on X"}
            </a>
          </div>
        )}

        {/* Tabs */}
        <div className="mb-4 flex gap-1 rounded-xl bg-zinc-900/90 p-1 ring-1 ring-white/[0.08]">
          {(
            [
              { id: "swap", label: isSimple ? "Predict Outcome" : "Trade Outcome", icon: ArrowLeftRight },
              { id: "lp", label: "Liquidity (LP)", icon: Droplets },
              { id: "settle", label: "Resolve & Claim", icon: Scale },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-all active:scale-[0.98] ${
                  tab === item.id
                    ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/30"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>

        {/* SWAP TAB */}
        {tab === "swap" && (
          <div className="space-y-4">
            {isSimple && !showAllDirections ? (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setDirection("usdcToYes")}
                    className={`flex items-center justify-center gap-1.5 rounded-xl py-3 text-xs font-bold transition-all active:scale-[0.98] ${
                      direction === "usdcToYes"
                        ? "bg-emerald-500 text-zinc-950 shadow-lg shadow-emerald-950/40"
                        : "bg-zinc-900 text-zinc-200 ring-1 ring-white/[0.1] hover:bg-zinc-800"
                    }`}
                  >
                    {sideLabels.isBullishYes ? (
                      <ArrowUpRight className="h-4 w-4" />
                    ) : (
                      <ArrowDownRight className="h-4 w-4" />
                    )}
                    Bet {sideLabels.yesAction}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDirection("usdcToNo")}
                    className={`flex items-center justify-center gap-1.5 rounded-xl py-3 text-xs font-bold transition-all active:scale-[0.98] ${
                      direction === "usdcToNo"
                        ? "bg-rose-500 text-white shadow-lg shadow-rose-950/40"
                        : "bg-zinc-900 text-zinc-200 ring-1 ring-white/[0.1] hover:bg-zinc-800"
                    }`}
                  >
                    {sideLabels.isBullishYes ? (
                      <ArrowDownRight className="h-4 w-4" />
                    ) : (
                      <ArrowUpRight className="h-4 w-4" />
                    )}
                    Bet {sideLabels.noAction}
                  </button>
                </div>
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-400">
                    Each winning token pays 1.00 {clusterConfig.collateralSymbol}.
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowAllDirections(true)}
                    className="font-medium text-cyan-300 hover:underline"
                  >
                    {position && (position.yesBalance > 0 || position.noBalance > 0)
                      ? "Sell holdings / flip side →"
                      : "Sell / YES↔NO routes →"}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
                  {SWAP_OPTIONS.map((opt) => (
                    <button
                      key={opt.dir}
                      type="button"
                      onClick={() => setDirection(opt.dir)}
                      className={`rounded-lg px-2 py-2 text-xs font-semibold transition-all ${
                        direction === opt.dir
                          ? opt.dir.includes("Yes")
                            ? "bg-emerald-500 text-slate-950"
                            : "bg-cyan-400 text-slate-950"
                          : "bg-slate-900 text-slate-300 ring-1 ring-slate-800 hover:bg-slate-800"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {isSimple && (
                  <div className="text-right">
                    <button
                      type="button"
                      onClick={() => {
                        if (direction !== "usdcToYes" && direction !== "usdcToNo") {
                          setDirection("usdcToYes");
                        }
                        setShowAllDirections(false);
                      }}
                      className="text-[11px] text-slate-400 hover:text-cyan-300"
                    >
                      ← Back to simple YES / NO view
                    </button>
                  </div>
                )}
              </div>
            )}

            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="text-slate-400">
                  Amount In (
                  {selectedSwapMeta.inLabel === "USDC"
                    ? clusterConfig.collateralSymbol
                    : selectedSwapMeta.inLabel}
                  )
                  {isSolCollateral && (
                    <span className="ml-1.5 text-[10px] text-cyan-300">
                      • Auto-wraps SOL ↔ wSOL
                    </span>
                  )}
                </span>
                <div className="flex gap-1.5">
                  {(selectedSwapMeta.inLabel === "USDC"
                    ? [
                        ...(isSolCollateral
                          ? ["0.05", "0.1", "0.25", "0.5"]
                          : ["1", "5", "10", "25"]),
                        ...(collateralMicro ? ["MAX"] : []),
                      ]
                    : isSolCollateral
                      ? ["0.05", "0.25", "MAX"]
                      : ["1", "5", "MAX"]
                  ).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        if (preset === "MAX") {
                          if (selectedSwapMeta.inLabel === "USDC" && collateralMicro !== null) {
                            setAmountStr(formatMicroFloor(collateralMicro, colDecimals));
                          } else if (position) {
                            const maxRaw =
                              selectedSwapMeta.inLabel === "YES"
                                ? position.yesBalanceRaw
                                : position.noBalanceRaw;
                            setAmountStr(formatMicroFloor(maxRaw, colDecimals));
                          }
                        } else {
                          setAmountStr(preset);
                        }
                      }}
                      className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-300 hover:bg-slate-700"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>
              <input
                type="number"
                min="0"
                step="any"
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 font-mono text-sm text-white focus:border-emerald-400 focus:outline-none"
              />
            </div>

            {/* Slippage */}
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400">Max Slippage</span>
              <div className="flex gap-1.5">
                {[50, 100, 200].map((bps) => (
                  <button
                    key={bps}
                    type="button"
                    onClick={() => setSlippageBps(bps)}
                    className={`rounded-md px-2 py-1 font-mono text-[11px] ${
                      slippageBps === bps
                        ? "bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-400/40"
                        : "bg-slate-900 text-slate-400"
                    }`}
                  >
                    {(bps / 100).toFixed(1)}%
                  </button>
                ))}
              </div>
            </div>

            {/* Quote Preview */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 text-xs">
              {expired || resolved ? (
                <div className="text-amber-300">
                  Trading closed (market is {resolved ? "resolved" : "expired"}). Switch to
                  Resolve & Claim tab.
                </div>
              ) : quoteResult.error ? (
                <div className="text-rose-300">{quoteResult.error}</div>
              ) : quoteResult.quote ? (
                <div className="space-y-1.5 tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-slate-400">Estimated Output</span>
                    <span className="font-mono font-bold text-emerald-300">
                      {(quoteResult.quote.out / colScale).toFixed(4)}{" "}
                      {selectedSwapMeta.outLabel === "USDC"
                        ? clusterConfig.collateralSymbol
                        : selectedSwapMeta.outLabel}
                    </span>
                  </div>
                  {(direction === "usdcToYes" || direction === "usdcToNo") &&
                    quoteResult.quote.out > 0 && (() => {
                      const roiPct = ((quoteResult.quote.out - amountMicro) / amountMicro) * 100;
                      return (
                        <>
                          <div className="flex justify-between">
                            <span className="text-slate-400">Effective Entry Price</span>
                            <span className="font-mono text-slate-200">
                              {isSolCollateral ? "" : "$"}
                              {(amountMicro / quoteResult.quote.out).toFixed(4)}
                              {isSolCollateral ? " SOL" : ""} /{" "}
                              {selectedSwapMeta.outLabel}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span className="text-slate-400">
                              Max Payout if {selectedSwapMeta.outLabel} Wins
                            </span>
                            <span
                              className={`font-mono ${
                                roiPct >= 0 ? "text-cyan-300" : "text-amber-300"
                              }`}
                            >
                              {formatCollateralAmount(quoteResult.quote.out / colScale, colDecimals)}{" "}
                              {clusterConfig.collateralSymbol} (
                              {roiPct >= 0 ? "+" : ""}
                              {roiPct.toFixed(1)}%)
                            </span>
                          </div>
                        </>
                      );
                    })()}
                  {(direction === "yesToUsdc" || direction === "noToUsdc") &&
                    amountMicro > 0 && (
                      <div className="flex justify-between">
                        <span className="text-slate-400">Effective Exit Price</span>
                        <span className="font-mono text-slate-200">
                          {isSolCollateral ? "" : "$"}
                          {(quoteResult.quote.out / amountMicro).toFixed(4)}
                          {isSolCollateral ? " SOL" : ""} /{" "}
                          {selectedSwapMeta.inLabel}
                        </span>
                      </div>
                    )}
                  <div className="flex justify-between">
                    <span className="text-slate-400">
                      Protocol Fee (2% {clusterConfig.collateralSymbol} leg, 0% YES↔NO)
                    </span>
                    <span className="font-mono text-slate-300">
                      {(quoteResult.quote.fee / colScale).toFixed(4)}{" "}
                      {clusterConfig.collateralSymbol}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Min Received</span>
                    <span className="font-mono text-slate-300">
                      {(minOutput(quoteResult.quote, slippageBps) / colScale).toFixed(4)}
                    </span>
                  </div>
                  {swapExceedsBalance && (
                    <div className="pt-1 font-medium text-rose-300">
                      Input exceeds your available{" "}
                      {selectedSwapMeta.inLabel === "USDC"
                        ? clusterConfig.collateralSymbol
                        : selectedSwapMeta.inLabel}{" "}
                      balance.
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-slate-500">Enter a positive amount to quote</div>
              )}
            </div>

            <button
              type="button"
              disabled={
                busy ||
                !client ||
                collateralMismatch ||
                !quoteResult.quote ||
                quoteResult.quote.out <= 0 ||
                swapExceedsBalance ||
                expired ||
                resolved
              }
              onClick={handleSwap}
              className="w-full rounded-xl bg-gradient-to-r from-emerald-400 to-cyan-400 py-3 text-sm font-bold text-slate-950 transition-opacity hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busy ? "Submitting Transaction..." : `Confirm ${selectedSwapMeta.label}`}
            </button>
          </div>
        )}

        {/* LP TAB */}
        {tab === "lp" && (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
              <label className="mb-1.5 block text-xs text-slate-400">
                Deposit Liquidity ({clusterConfig.collateralSymbol})
              </label>
              <div className="flex gap-2">
                <input
                  type="number"
                  min="1"
                  step="any"
                  value={lpDepositStr}
                  onChange={(e) => setLpDepositStr(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-sm text-white focus:border-cyan-400 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={
                    busy ||
                    !client ||
                    collateralMismatch ||
                    expired ||
                    resolved ||
                    !Number.isFinite(lpAmountNum) ||
                    lpAmountNum <= 0 ||
                    lpExceedsBalance
                  }
                  onClick={handleDepositLp}
                  className="shrink-0 rounded-xl bg-cyan-400 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-300 disabled:opacity-40"
                >
                  Deposit LP
                </button>
              </div>
              {lpExceedsBalance && (
                <div className="mt-1.5 text-[11px] text-rose-300">
                  Deposit exceeds available {collateralBalance?.toFixed(2)}{" "}
                  {clusterConfig.collateralSymbol}.
                </div>
              )}
              {lpPreview && !expired && !resolved && (
                <div className="mt-2.5 flex flex-wrap gap-4 text-[11px] text-slate-400 tabular-nums">
                  <span>
                    Pool share: <strong className="text-white">{lpPreview.poolSharePct.toFixed(2)}%</strong>
                  </span>
                  <span>
                    New pool TVL:{" "}
                    <strong className="text-white">{lpPreview.newPoolValueUsdc.toFixed(2)}</strong>
                  </span>
                  <span>
                    Est. daily dC_t flow:{" "}
                    <strong className="text-emerald-300">
                      {lpPreview.estDailyYieldUsdc.toFixed(2)}
                    </strong>
                  </span>
                </div>
              )}
            </div>

            {lpSummary && position && position.lpSharesNum > 0 && (
              <div className="grid grid-cols-2 gap-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs tabular-nums sm:grid-cols-4">
                <div>
                  <div className="text-[10px] uppercase text-slate-500">Pool Share</div>
                  <div className="font-mono font-semibold text-white">
                    {lpSummary.poolSharePct.toFixed(2)}%
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-slate-500">Deposited</div>
                  <div className="font-mono font-semibold text-slate-200">
                    {position.lpDepositedUsdc.toFixed(2)} {clusterConfig.collateralSymbol}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-slate-500">Est. Value</div>
                  <div className="font-mono font-semibold text-cyan-300">
                    {lpSummary.estTotalValueUsdc.toFixed(2)} {clusterConfig.collateralSymbol}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-slate-500">Unclaimed dC_t</div>
                  <div className="font-mono font-semibold text-emerald-300">
                    {pendingResYes.toFixed(2)}Y / {pendingResNo.toFixed(2)}N
                  </div>
                </div>
              </div>
            )}

            {resolved && position && position.lpSharesBnStr !== "0" && (
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2 text-[11px] text-slate-300">
                Market resolved — remaining pool reserves accrued into{" "}
                <code className="text-cyan-300">dC_t</code> residuals. Claim your
                residuals below, then redeem winning tokens in{" "}
                <strong>Resolve &amp; Claim</strong>.
              </div>
            )}

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                disabled={
                  busy ||
                  !client ||
                  (position !== null && rawMarket !== null && !hasUnclaimedResiduals)
                }
                onClick={handleClaimResiduals}
                className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-40"
              >
                {hasUnclaimedResiduals
                  ? `Claim Residuals (${pendingResYes.toFixed(2)}Y / ${pendingResNo.toFixed(2)}N)`
                  : "Claim dC_t Residuals"}
              </button>
              <button
                type="button"
                disabled={
                  busy ||
                  !client ||
                  collateralMismatch ||
                  !position ||
                  position.lpSharesBnStr === "0" ||
                  resolved
                }
                onClick={handleWithdrawAllLp}
                className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/20 disabled:opacity-40"
              >
                Withdraw All LP Shares
              </button>
            </div>
          </div>
        )}

        {/* SETTLE / RESOLVE TAB */}
        {tab === "settle" && (
          <div className="space-y-4">
            {resolved ? (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs">
                <div className="mb-1 flex items-center gap-1.5 font-semibold text-emerald-300">
                  <CheckCircle2 className="h-4 w-4" />
                  Market Resolved: {winner?.toUpperCase()} wins (1{" "}
                  {clusterConfig.collateralSymbol} per winning share)
                </div>
                {market.resolutionProof ? (
                  <div className="mt-2 space-y-1 text-slate-300">
                    <div>
                      Oracle Consensus:{" "}
                      <strong className="font-mono">
                        {market.oracleSpec
                          ? formatUsd(market.oracleSpec.asset, market.resolutionProof.consensusPrice)
                          : market.resolutionProof.consensusPrice}
                      </strong>{" "}
                      ({market.resolutionProof.sources.length} sources, spread{" "}
                      {market.resolutionProof.spreadPct.toFixed(3)}%)
                    </div>
                    <div className="font-mono text-[10px] text-slate-400">
                      SHA-256 Proof: {market.resolutionProof.sha256Proof}
                    </div>
                    <a
                      href={solscanTxUrl(market.resolutionProof.txSignature, clusterConfig.cluster)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-cyan-300 hover:underline"
                    >
                      View Resolution Tx on Solscan <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                ) : (
                  market.oracleSpec &&
                  market.spotPrice !== null && (
                    <div className="mt-2 text-slate-300">
                      Settled on-chain • Current Oracle Spot:{" "}
                      <strong className="font-mono">
                        {formatUsd(market.oracleSpec.asset, market.spotPrice)}
                      </strong>{" "}
                      vs Strike{" "}
                      <strong className="font-mono">
                        {formatStrikeUsd(market.oracleSpec.asset, market.oracleSpec.strike)}
                      </strong>
                    </div>
                  )
                )}
                {hasUnclaimedResiduals && (
                  <button
                    type="button"
                    disabled={busy || !client}
                    onClick={handleClaimResiduals}
                    className="mt-3 w-full rounded-xl border border-cyan-400/40 bg-cyan-500/15 py-2 text-xs font-bold text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-40"
                  >
                    Step 1 (LPs): Claim {pendingResYes.toFixed(2)} YES / {pendingResNo.toFixed(2)}{" "}
                    NO Residuals First
                  </button>
                )}
                <button
                  type="button"
                  disabled={
                    busy ||
                    !client ||
                    collateralMismatch ||
                    (position !== null && winningBal <= 0)
                  }
                  onClick={handleClaimWinnings}
                  className="mt-2.5 w-full rounded-xl bg-emerald-400 py-2.5 text-xs font-bold text-slate-950 hover:bg-emerald-300 disabled:opacity-40"
                >
                  {winningBal > 0
                    ? `Claim ${winningBal.toFixed(4)} ${winner?.toUpperCase()} → ${clusterConfig.collateralSymbol}`
                    : position !== null
                      ? hasUnclaimedResiduals
                        ? "Claim LP Residuals Above First"
                        : `No Winning ${winner?.toUpperCase() ?? ""} Tokens to Claim`
                      : `Claim Winnings (Burns Winning YES/NO → ${clusterConfig.collateralSymbol})`}
                </button>
              </div>
            ) : expired ? (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs space-y-3">
                <div className="font-semibold text-amber-200">
                  Market Expired — Ready for Oracle Settlement
                </div>
                {market.isGroupLeg ? (
                  <p className="text-slate-300">
                    This market is attached to a multi-outcome{" "}
                    <code className="text-cyan-300">GroupMarket</code> and must
                    cascade-resolve via <code className="text-cyan-300">resolveGroupLeg</code>.
                  </p>
                ) : market.isResolverAuthority && viaResolver ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleKeeperResolve}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-400 py-2.5 font-bold text-slate-950 hover:bg-cyan-300 disabled:opacity-40"
                  >
                    <Bot className="h-4 w-4" />
                    Trigger Oracle Keeper Auto-Resolve
                  </button>
                ) : isCreatorAuthority ? (
                  <div className="space-y-2">
                    <p className="text-slate-300">
                      Your wallet is the on-chain authority.{" "}
                      {market.impliedWinnerNow && (
                        <>
                          Multi-oracle consensus recommends{" "}
                          <strong className="text-emerald-300">
                            {market.impliedWinnerNow.toUpperCase()}
                          </strong>
                          {!market.oracleQuorumMet ? " (low oracle quorum — verify before signing)" : ""}.
                        </>
                      )}
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={busy || !client}
                        onClick={() => handleDirectResolve("yes")}
                        className={`rounded-xl py-2.5 font-bold disabled:opacity-40 ${
                          market.impliedWinnerNow === "no"
                            ? "border border-emerald-500/40 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20"
                            : "bg-emerald-500 text-slate-950 hover:bg-emerald-400"
                        }`}
                      >
                        <ShieldCheck className="mr-1 inline h-4 w-4" />
                        {market.impliedWinnerNow === "no"
                          ? "Override YES"
                          : "Resolve YES (Recommended)"}
                      </button>
                      <button
                        type="button"
                        disabled={busy || !client}
                        onClick={() => handleDirectResolve("no")}
                        className={`rounded-xl py-2.5 font-bold disabled:opacity-40 ${
                          market.impliedWinnerNow === "yes"
                            ? "border border-rose-500/40 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20"
                            : "bg-rose-500 text-white hover:bg-rose-400"
                        }`}
                      >
                        {market.impliedWinnerNow === "yes"
                          ? "Override NO"
                          : "Resolve NO (Recommended)"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-slate-300">
                    Waiting for market authority ({market.authority}) to submit final
                    resolution.
                  </p>
                )}
              </div>
            ) : (
              <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-xs text-slate-400">
                Market is still active ({formatCountdown(secondsLeft)} remaining). Once
                expired, PredictPulse resolves automatically against multi-oracle
                consensus.
              </div>
            )}

            {/* Complete-set redeem pair escape hatch */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 text-xs">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="font-medium text-slate-300">
                  Complete-Set Redeem (1 YES + 1 NO → 1 {clusterConfig.collateralSymbol}, 0% fee)
                </span>
                {position && maxRedeemableRaw > 0 && (
                  <button
                    type="button"
                    onClick={() => setRedeemStr(formatMicroFloor(maxRedeemableRaw, colDecimals))}
                    className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-300 hover:bg-slate-700"
                  >
                    MAX ({formatMicroFloor(maxRedeemableRaw, colDecimals)})
                  </button>
                )}
              </div>
              <div className="flex gap-2">
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={redeemStr}
                  onChange={(e) => setRedeemStr(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 font-mono text-xs text-white"
                />
                <button
                  type="button"
                  disabled={
                    busy ||
                    !client ||
                    collateralMismatch ||
                    redeemMicro <= 0 ||
                    (position !== null && redeemMicro > maxRedeemableRaw)
                  }
                  onClick={handleRedeemPair}
                  className="shrink-0 rounded-xl bg-slate-800 px-4 py-2 font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                >
                  Redeem Pair
                </button>
              </div>
              {position !== null && redeemMicro > maxRedeemableRaw && (
                <div className="mt-1.5 text-[11px] text-slate-400">
                  {maxRedeemableRaw === 0
                    ? "You hold 0 redeemable YES+NO pairs in this market."
                    : `Exceeds your ${formatMicroFloor(maxRedeemableRaw, colDecimals)} redeemable YES+NO pairs.`}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
