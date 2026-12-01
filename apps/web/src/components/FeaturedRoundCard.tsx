import { memo, useEffect, useMemo, useState } from "react";
import { solscanTxUrl, type PmAmmClient, type SwapDirection } from "@pm-amm/sdk";
import { PublicKey } from "@solana/web3.js";
import { ArrowDownRight, ArrowUpRight, Flame, Share2, SlidersHorizontal, Zap } from "lucide-react";
import {
  ORACLE_FEEDS,
  evaluateOracleOutcome,
  formatCollateralAmount,
  formatCountdown,
  marketState,
  minOutput,
  parseMicroUnits,
  quoteSwapFromState,
  type ClusterConfig,
} from "@predict-pulse/shared";
import { sendSwapWithCollateral } from "../lib/collateral-tx";
import {
  fetchSingleMarketAccount,
  formatOnChainError,
  type PulseMarketView,
} from "../lib/market-client";
import {
  buildShareToXUrl,
  computeMarketTimeProgressPct,
  estimateMarketBetPreview,
  formatHumanMarketQuestion,
  getOutcomeDirectionLabels,
  type UiViewMode,
} from "../lib/ux-helpers";
import { ConfettiBurst } from "./ConfettiBurst";
import { LivePriceSparkline } from "./LivePriceSparkline";
import { formatUsd } from "./OracleTickerStrip";
import { getAssetLiveSnapshot, useAssetLiveFeed } from "../lib/live-price-feed";
import { useLiveClockSecs } from "../hooks/useClock";
import type { AccountActivityItem, WalletTradeRecord } from "../lib/wallet-history";

interface FeaturedRoundCardProps {
  market: PulseMarketView;
  client: PmAmmClient | null;
  readClient: PmAmmClient;
  collateralBalance: number | null;
  solBalance: number | null;
  clusterConfig: ClusterConfig;
  nowSecs?: number;
  viewMode: UiViewMode;
  userHolding?: { yesBalance: number; noBalance: number } | null;
  userTrades?: WalletTradeRecord[];
  activePositions?: AccountActivityItem[];
  isPinnedFeatured?: boolean;
  onResetPinnedFeatured?: () => void;
  onSelectMarketPda?: (marketPda: string) => void;
  onClaimMarketPda?: (marketPda: string) => void;
  onOpenModal: (
    market: PulseMarketView,
    direction: SwapDirection,
    amountStr: string,
  ) => void;
  onTradeRecorded?: (rec: {
    marketPda: string;
    question: string;
    action: "bet_yes" | "bet_no";
    stakeUsdc: number;
    estTokens: number;
    entryPriceUsd?: number;
    txSig: string;
  }) => void;
  onSuccess: () => Promise<void>;
  onNotify: (kind: "success" | "error" | "info", msg: string, txSig?: string) => void;
}

const USDC_PRESET_AMOUNTS = ["1", "5", "10", "25"];
const SOL_PRESET_AMOUNTS = ["0.05", "0.1", "0.25", "0.5"];

export const FeaturedRoundCard = memo(function FeaturedRoundCard(props: FeaturedRoundCardProps) {
  const {
    market,
    client,
    readClient,
    collateralBalance,
    solBalance,
    clusterConfig,
    nowSecs: nowSecsProp,
    viewMode,
    userHolding = null,
    userTrades = [],
    activePositions = [],
    isPinnedFeatured = false,
    onResetPinnedFeatured,
    onSelectMarketPda,
    onClaimMarketPda,
    onOpenModal,
    onTradeRecorded,
    onSuccess,
    onNotify,
  } = props;

  const isSolCollateral = clusterConfig.isNativeSolCollateral;
  const colDecimals = clusterConfig.collateralDecimals;
  const colScale = 10 ** colDecimals;
  const presetAmounts = isSolCollateral ? SOL_PRESET_AMOUNTS : USDC_PRESET_AMOUNTS;

  const [betAmountStr, setBetAmountStr] = useState(isSolCollateral ? "0.1" : "5");
  useEffect(() => {
    setBetAmountStr(isSolCollateral ? "0.1" : "5");
  }, [isSolCollateral]);
  const [busyDir, setBusyDir] = useState<"usdcToYes" | "usdcToNo" | null>(null);
  const [confettiKey, setConfettiKey] = useState(0);
  const [lastCall, setLastCall] = useState<{
    marketPda: string;
    question: string;
    sideLabel: string;
    amountStr: string;
    estPayout: string;
    multiplier: string;
    txSig: string;
  } | null>(null);

  const liveNow = useLiveClockSecs(!market.state.resolved);
  const nowSecs = nowSecsProp !== undefined && market.state.resolved ? nowSecsProp : liveNow;
  const spec = market.oracleSpec;
  const liveFeed = useAssetLiveFeed(spec?.asset ?? "SOL", market.spotPrice);
  const liveSpotPrice = spec ? liveFeed.latestPrice ?? market.spotPrice : market.spotPrice;
  const liveWinnerNow =
    spec && liveSpotPrice !== null && liveSpotPrice > 0
      ? evaluateOracleOutcome(spec, liveSpotPrice)
      : market.impliedWinnerNow;
  const secondsLeft = Math.max(0, market.endTs - nowSecs);
  const question = formatHumanMarketQuestion(spec, market.name);
  const labels = getOutcomeDirectionLabels(spec);
  const betNum = Number(betAmountStr);
  const progressPct = computeMarketTimeProgressPct(market.startTs, market.endTs, nowSecs);
  const yesPct = Math.max(0, Math.min(100, market.state.price * 100));

  const yesPreview = useMemo(
    () => estimateMarketBetPreview(market, "usdcToYes", betNum, nowSecs),
    [market, betNum, nowSecs],
  );
  const noPreview = useMemo(
    () => estimateMarketBetPreview(market, "usdcToNo", betNum, nowSecs),
    [market, betNum, nowSecs],
  );

  const canInstantDevnetSwap =
    !clusterConfig.isMainnet &&
    client !== null &&
    (solBalance === null || solBalance >= 0.001) &&
    Number.isFinite(betNum) &&
    betNum > 0 &&
    (collateralBalance === null || betNum <= collateralBalance);

  const handleQuickAction = async (dir: "usdcToYes" | "usdcToNo") => {
    const preview = dir === "usdcToYes" ? yesPreview : noPreview;
    if (!canInstantDevnetSwap || !client || !preview) {
      onOpenModal(market, dir, betAmountStr);
      return;
    }

    const amountMicro = parseMicroUnits(betAmountStr, colDecimals);
    if (amountMicro <= 0) {
      onOpenModal(market, dir, betAmountStr);
      return;
    }

    setBusyDir(dir);
    try {
      const freshAcc = await fetchSingleMarketAccount(readClient, market.marketPda);
      if (!freshAcc) {
        onOpenModal(market, dir, betAmountStr);
        return;
      }
      const freshNow = Math.floor(Date.now() / 1000);
      const freshState = marketState(freshAcc, freshNow);
      const quote = quoteSwapFromState(freshState, dir, amountMicro);
      if (quote.out <= 0) {
        onNotify("error", "Quote returned 0 output — adjust stake or open Trade modal.");
        return;
      }
      const sig = await sendSwapWithCollateral(
        client,
        new PublicKey(market.marketPda),
        dir,
        amountMicro,
        minOutput(quote, 100),
        market.collateralMint,
      );
      const sideLabel = dir === "usdcToYes" ? labels.yesAction : labels.noAction;
      const outHuman = quote.out / colScale;
      setLastCall({
        marketPda: market.marketPda,
        question,
        sideLabel,
        amountStr: `${betAmountStr} ${clusterConfig.collateralSymbol}`,
        estPayout: `${formatCollateralAmount(outHuman, colDecimals)} ${clusterConfig.collateralSymbol}`,
        multiplier: `${(outHuman / betNum).toFixed(2)}x`,
        txSig: sig,
      });
      const liveEntryPrice = spec
        ? getAssetLiveSnapshot(spec.asset, market.spotPrice).latestPrice ?? undefined
        : market.spotPrice ?? undefined;
      onTradeRecorded?.({
        marketPda: market.marketPda,
        question,
        action: dir === "usdcToYes" ? "bet_yes" : "bet_no",
        stakeUsdc: betNum,
        estTokens: outHuman,
        entryPriceUsd: liveEntryPrice,
        txSig: sig,
      });
      setConfettiKey((k) => k + 1);
      onNotify("success", `${sideLabel} placed on ${spec?.asset ?? "market"}!`, sig);
      await onSuccess();
    } catch (err) {
      onNotify("error", `Quick bet failed: ${formatOnChainError(err)}`);
    } finally {
      setBusyDir(null);
    }
  };

  const accent = spec ? ORACLE_FEEDS[spec.asset].accentColor : "#34d399";
  const shareUrl =
    lastCall && lastCall.marketPda === market.marketPda
      ? buildShareToXUrl({
          kind: "call",
          question: lastCall.question,
          sideLabel: lastCall.sideLabel,
          amountUsdc: lastCall.amountStr,
          payoutUsdc: lastCall.estPayout,
          multiplier: lastCall.multiplier,
          appUrl: typeof window !== "undefined" ? window.location.origin : undefined,
        })
      : null;

  return (
    <div
      data-tour="hot-round"
      className="pp-spotlight relative overflow-hidden rounded-2xl border border-white/[0.1] bg-[#14161f] p-4 shadow-2xl"
    >
      <ConfettiBurst burstKey={confettiKey} />
      {/* Header strip */}
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-bold text-amber-300 ring-1 ring-amber-400/30">
            <Flame className="h-3 w-3" /> {isPinnedFeatured ? "Pinned Bet" : "Hot Round"}
          </span>
          {isPinnedFeatured && onResetPinnedFeatured && (
            <button
              type="button"
              onClick={onResetPinnedFeatured}
              className="rounded-md bg-zinc-900 px-2 py-0.5 text-[10px] text-cyan-300 ring-1 ring-white/[0.1] hover:bg-zinc-800"
              title="Back to automatic Hot Round"
            >
              ↺ Auto Hot
            </button>
          )}
          {spec && (
            <span
              className="rounded-md px-2 py-0.5 text-[11px] font-bold text-slate-950"
              style={{ backgroundColor: accent }}
            >
              {spec.asset} • {spec.windowLabel}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-300 tabular-nums">
            {formatCountdown(secondsLeft)} left
          </span>
          <button
            type="button"
            onClick={() => onOpenModal(market, "usdcToYes", betAmountStr)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/90 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800 hover:text-white"
            title="Open full Trade / LP view"
          >
            <SlidersHorizontal className="h-3 w-3" />
            Details
          </button>
        </div>
      </div>

      {/* Question + Live Price */}
      <h2 className="text-base font-bold leading-snug text-white sm:text-lg">
        {question}
      </h2>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-300">
        {spec && liveSpotPrice !== null && (
          <span>
            Live {spec.asset}:{" "}
            <strong className="font-mono text-white">
              {formatUsd(spec.asset, liveSpotPrice)}
            </strong>{" "}
            <span
              className={
                liveWinnerNow === "yes" ? "text-emerald-400" : "text-rose-400"
              }
            >
              ({liveWinnerNow === "yes" ? "Winning YES" : "Winning NO"})
            </span>
          </span>
        )}
        <span className="text-slate-500">•</span>
        <span className="tabular-nums text-slate-400">
          Pool TVL {formatCollateralAmount(market.poolValueUsdc, colDecimals)}{" "}
          {clusterConfig.collateralSymbol}
        </span>
        {viewMode === "pro" && (
          <span className="font-mono text-[11px] text-cyan-300">
            Odds {yesPct.toFixed(0)}% / {(100 - yesPct).toFixed(0)}%
          </span>
        )}
      </div>

      {/* Live Spot vs Target Chart */}
      {spec && (
        <div className="mt-2.5">
          <LivePriceSparkline
            asset={spec.asset}
            strike={spec.strike}
            operator={spec.operator}
            spotPrice={liveSpotPrice}
            winningSideNow={liveWinnerNow}
            marketPda={market.marketPda}
            collateralSymbol={clusterConfig.collateralSymbol}
            userHolding={userHolding}
            userTrades={userTrades}
            activePositions={activePositions}
            onSelectMarketPda={onSelectMarketPda}
            onClaimMarketPda={onClaimMarketPda}
            height={148}
          />
        </div>
      )}

      {/* Time progress bar */}
      <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-zinc-800">
        <div
          className={`h-full transition-all duration-500 ${
            secondsLeft <= 120
              ? "bg-amber-400"
              : "bg-emerald-400"
          }`}
          style={{ width: `${Math.max(4, 100 - progressPct)}%` }}
        />
      </div>

      {/* Stake presets */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-zinc-400">
          Quick Stake ({clusterConfig.collateralSymbol})
          {isSolCollateral && (
            <span className="ml-1.5 text-[10px] text-cyan-300/90">• Auto-wrap</span>
          )}
        </span>
        <div className="flex gap-1.5">
          {presetAmounts.map((amt) => (
            <button
              key={amt}
              type="button"
              onClick={() => setBetAmountStr(amt)}
              className={`rounded-lg px-2.5 py-1 font-mono text-xs font-semibold transition-all active:scale-[0.96] ${
                betAmountStr === amt
                  ? "bg-emerald-500 text-slate-950 shadow-sm"
                  : "bg-zinc-900 text-zinc-300 ring-1 ring-white/[0.1] hover:bg-zinc-800"
              }`}
            >
              {isSolCollateral ? `◎${amt}` : `$${amt}`}
            </button>
          ))}
        </div>
      </div>

      {/* 1-Tap Outcome Buttons */}
      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <button
          type="button"
          disabled={busyDir !== null}
          onClick={() => void handleQuickAction("usdcToYes")}
          className="flex items-center justify-between rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-3.5 py-2.5 text-left transition-all hover:bg-emerald-500 hover:text-slate-950 active:scale-[0.98] disabled:opacity-50"
        >
          <div>
            <div className="flex items-center gap-1 text-xs font-bold">
              {labels.isBullishYes ? (
                <ArrowUpRight className="h-4 w-4" />
              ) : (
                <ArrowDownRight className="h-4 w-4" />
              )}
              {busyDir === "usdcToYes" ? "Placing..." : labels.yesAction}
            </div>
            <div className="text-[11px] opacity-85 tabular-nums">
              {yesPreview
                ? `Win ~${formatCollateralAmount(yesPreview.outTokens, colDecimals)} ${clusterConfig.collateralSymbol}`
                : `Pool ${yesPct.toFixed(0)}%`}
            </div>
          </div>
          <span className="rounded-lg bg-black/25 px-2 py-0.5 font-mono text-xs font-bold tabular-nums">
            {yesPreview ? `${yesPreview.multiplier.toFixed(2)}x` : <Zap className="h-3.5 w-3.5" />}
          </span>
        </button>

        <button
          type="button"
          disabled={busyDir !== null}
          onClick={() => void handleQuickAction("usdcToNo")}
          className="flex items-center justify-between rounded-xl border border-rose-400/40 bg-rose-500/15 px-3.5 py-2.5 text-left transition-all hover:bg-rose-500 hover:text-white disabled:opacity-50"
        >
          <div>
            <div className="flex items-center gap-1 text-xs font-bold">
              {labels.isBullishYes ? (
                <ArrowDownRight className="h-4 w-4" />
              ) : (
                <ArrowUpRight className="h-4 w-4" />
              )}
              {busyDir === "usdcToNo" ? "Placing..." : labels.noAction}
            </div>
            <div className="text-[11px] opacity-85 tabular-nums">
              {noPreview
                ? `Win ~${formatCollateralAmount(noPreview.outTokens, colDecimals)} ${clusterConfig.collateralSymbol}`
                : `Pool ${(100 - yesPct).toFixed(0)}%`}
            </div>
          </div>
          <span className="rounded-lg bg-black/25 px-2 py-0.5 font-mono text-xs font-bold tabular-nums">
            {noPreview ? `${noPreview.multiplier.toFixed(2)}x` : <Zap className="h-3.5 w-3.5" />}
          </span>
        </button>
      </div>

      {/* Footer note / Share celebration */}
      {shareUrl && lastCall ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-400/35 bg-emerald-500/10 px-3 py-2 text-xs">
          <div className="text-emerald-200">
            Bet live!{" "}
            <a
              href={solscanTxUrl(lastCall.txSig, clusterConfig.cluster)}
              target="_blank"
              rel="noreferrer"
              className="underline"
            >
              Solscan Tx
            </a>
          </div>
          <a
            href={shareUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1 text-[11px] font-bold text-slate-950 hover:bg-slate-200"
          >
            <Share2 className="h-3 w-3" /> Share Call on X
          </a>
        </div>
      ) : (
        <div className="mt-2.5 text-[11px] text-slate-400">
          {canInstantDevnetSwap
            ? `1-Tap instant order enabled (${clusterConfig.collateralSymbol} ready, 2% fee included).`
            : "Click UP / DOWN to preview exact pm-AMM payout and confirm in 1 click."}
        </div>
      )}
    </div>
  );
});
