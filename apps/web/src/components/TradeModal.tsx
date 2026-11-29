import { useCallback, useEffect, useMemo, useState } from "react";
import { BN } from "@anchor-lang/core";
import {
  i80f48ToNumber,
  lpPositionPnl,
  poolValue,
  simulateLpDeposit,
  solscanTxUrl,
  type MarketAccount,
  type PmAmmClient,
  type SwapDirection,
} from "@pm-amm/sdk";
import { PublicKey } from "@solana/web3.js";
import {
  ArrowLeftRight,
  Bot,
  CheckCircle2,
  Droplets,
  ExternalLink,
  Scale,
  ShieldCheck,
  X,
} from "lucide-react";
import {
  ORACLE_FEEDS,
  computeDigitalOptionBps,
  formatCountdown,
  marketState,
  minOutput,
  quoteSwap,
  type ClusterConfig,
} from "@predict-pulse/shared";
import {
  fetchSingleMarketAccount,
  fetchUserMarketPosition,
  formatMicroFloor,
  formatOnChainError,
  triggerKeeperTick,
  type PulseMarketView,
  type UserMarketPosition,
} from "../lib/market-client";
import { formatUsd } from "./OracleTickerStrip";

interface TradeModalProps {
  market: PulseMarketView;
  client: PmAmmClient | null;
  readClient: PmAmmClient;
  activePubkey: string | null;
  clusterConfig: ClusterConfig;
  resolverUrl: string;
  viaResolver: boolean;
  nowSecs: number;
  onClose: () => void;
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
    clusterConfig,
    resolverUrl,
    viaResolver,
    nowSecs,
    onClose,
    onSuccess,
    onNotify,
  } = props;

  const [rawMarket, setRawMarket] = useState<MarketAccount | null>(null);
  const [position, setPosition] = useState<UserMarketPosition | null>(null);
  const [busy, setBusy] = useState(false);

  const marketPk = useMemo(() => new PublicKey(market.marketPda), [market.marketPda]);

  const liveState = useMemo(
    () => (rawMarket ? marketState(rawMarket, nowSecs) : market.state),
    [rawMarket, market.state, nowSecs],
  );
  const liveEndTs = rawMarket ? rawMarket.endTs.toNumber() : market.endTs;
  const liveLZero = rawMarket ? i80f48ToNumber(rawMarket.lZero) : market.lZero;
  const liveTotalLpSharesNum = rawMarket
    ? i80f48ToNumber(rawMarket.totalLpShares)
    : market.totalLpSharesUsdc * 1_000_000;
  const livePoolValueUsdc =
    liveState.lEff > 0 && !liveState.resolved
      ? poolValue(liveState.price, liveState.lEff) / 1_000_000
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
  const [direction, setDirection] = useState<SwapDirection>("usdcToYes");
  const [amountStr, setAmountStr] = useState("5");
  const [slippageBps, setSlippageBps] = useState(100);
  const [lpDepositStr, setLpDepositStr] = useState("10");
  const [redeemStr, setRedeemStr] = useState("1");

  const reloadDetail = useCallback(async () => {
    const [acc, pos] = await Promise.all([
      fetchSingleMarketAccount(readClient, market.marketPda).catch(() => null),
      activePubkey
        ? fetchUserMarketPosition(readClient, marketPk, new PublicKey(activePubkey)).catch(() => null)
        : Promise.resolve(null),
    ]);
    return { acc, pos };
  }, [readClient, market.marketPda, marketPk, activePubkey]);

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

  const amountNum = Number(amountStr);
  const amountMicro =
    Number.isFinite(amountNum) && amountNum > 0
      ? Math.floor(amountNum * 1_000_000)
      : 0;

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
  const lpPreview = useMemo(() => {
    if (!Number.isFinite(lpAmountNum) || lpAmountNum <= 0) return null;
    const sim = simulateLpDeposit(
      lpAmountNum * 1_000_000,
      liveState.price,
      liveState.lEff,
      liveTotalLpSharesNum,
      Math.max(1, secondsLeft),
      liveLZero,
    );
    return {
      poolSharePct: sim.poolSharePct,
      newPoolValueUsdc: sim.newPoolValue / 1_000_000,
      estDailyYieldUsdc: sim.estDailyYield / 1_000_000,
    };
  }, [lpAmountNum, liveState.price, liveState.lEff, liveTotalLpSharesNum, secondsLeft, liveLZero]);

  const lpPnl = useMemo(() => {
    if (!rawMarket || !position || position.lpSharesNum <= 0) return null;
    return lpPositionPnl(
      position.lpSharesNum,
      liveTotalLpSharesNum,
      position.lpDepositedUsdc * 1_000_000,
      liveState.price,
      liveState.lEff,
      i80f48ToNumber(rawMarket.cumYesPerShare),
      i80f48ToNumber(rawMarket.cumNoPerShare),
      position.lpYesCheckpoint,
      position.lpNoCheckpoint,
      position.yesBalanceRaw,
      position.noBalanceRaw,
      liveState.x,
      liveState.y,
    );
  }, [rawMarket, position, liveTotalLpSharesNum, liveState]);

  const isCreatorAuthority =
    activePubkey !== null && activePubkey === market.authority;

  const refreshDetailNow = async () => {
    const { acc, pos } = await reloadDetail();
    if (acc) setRawMarket(acc);
    setPosition(pos);
  };

  const runTx = async (label: string, fn: () => Promise<string>) => {
    if (!client) {
      onNotify("error", "Connect a wallet or wait for burner wallet to finish funding");
      return;
    }
    setBusy(true);
    try {
      const sig = await fn();
      onNotify("success", `${label} confirmed!`, sig);
      await Promise.all([refreshDetailNow(), onSuccess()]);
    } catch (err) {
      onNotify("error", `${label} failed: ${formatOnChainError(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleSwap = async () => {
    if (!quoteResult.quote || amountMicro <= 0) return;
    const minOut = minOutput(quoteResult.quote, slippageBps);
    await runTx(selectedSwapMeta.label, () =>
      client!.send.swap(marketPk, direction, amountMicro, minOut),
    );
  };

  const handleDepositLp = async () => {
    if (!Number.isFinite(lpAmountNum) || lpAmountNum <= 0) return;
    await runTx("Deposit LP", () =>
      client!.send.depositLiquidity(marketPk, lpAmountNum),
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
    const val = Number(redeemStr);
    if (!Number.isFinite(val) || val <= 0) return;
    await runTx("Redeem YES+NO Pair", () =>
      client!.send.redeemPair(marketPk, Math.floor(val * 1_000_000)),
    );
  };

  const handleClaimWinnings = async () => {
    await runTx("Claim Winnings", () => client!.send.claimWinnings(marketPk));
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
  const redeemNum = Number(redeemStr);
  const winningBal =
    position && winner ? (winner === "yes" ? position.yesBalance : position.noBalance) : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-800 bg-[#0b111c] p-5 shadow-2xl">
        {/* Header */}
        <div className="mb-4 flex items-start justify-between gap-3 border-b border-slate-800 pb-4">
          <div>
            <div className="mb-1 flex flex-wrap items-center gap-2">
              {market.oracleSpec && (
                <span
                  className="rounded-md px-2 py-0.5 text-[11px] font-bold text-slate-950"
                  style={{
                    backgroundColor: ORACLE_FEEDS[market.oracleSpec.asset].accentColor,
                  }}
                >
                  {market.oracleSpec.asset}/USD {market.oracleSpec.operator} $
                  {market.oracleSpec.strike}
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
            <h2 className="text-base font-bold text-white">{market.name}</h2>
            <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
              <span>YES {yesPct.toFixed(1)}%</span>
              <span>NO {(100 - yesPct).toFixed(1)}%</span>
              <span>TVL {livePoolValueUsdc.toFixed(2)} {clusterConfig.collateralSymbol}</span>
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

        {/* Oracle Context Banner */}
        {market.oracleSpec && market.spotPrice !== null && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5 text-xs">
            <div>
              <span className="text-slate-400">Live Oracle Consensus: </span>
              <span className="font-mono font-bold text-white">
                {formatUsd(market.oracleSpec.asset, market.spotPrice)}
              </span>
              <span className="ml-2 text-slate-400">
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

        {/* User Position Strip */}
        {position && (
          <div className="mb-4 grid grid-cols-3 gap-2 rounded-xl border border-slate-800 bg-slate-900/60 p-3 text-xs tabular-nums">
            <div>
              <div className="text-[10px] uppercase text-slate-400">Your YES</div>
              <div className="font-mono font-semibold text-emerald-300">
                {position.yesBalance.toFixed(4)}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-slate-400">Your NO</div>
              <div className="font-mono font-semibold text-rose-300">
                {position.noBalance.toFixed(4)}
              </div>
            </div>
            <div>
              <div className="text-[10px] uppercase text-slate-400">Your LP</div>
              <div className="font-mono font-semibold text-cyan-300">
                {position.lpSharesHuman.toFixed(2)} shares
              </div>
            </div>
          </div>
        )}

        {/* Tabs */}
        <div className="mb-4 flex gap-1 rounded-xl bg-slate-900/90 p-1 ring-1 ring-slate-800">
          {(
            [
              { id: "swap", label: "Trade Outcome", icon: ArrowLeftRight },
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
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-all ${
                  tab === item.id
                    ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/30"
                    : "text-slate-400 hover:text-white"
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

            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="text-slate-400">
                  Amount In (
                  {selectedSwapMeta.inLabel === "USDC"
                    ? clusterConfig.collateralSymbol
                    : selectedSwapMeta.inLabel}
                  )
                </span>
                <div className="flex gap-1.5">
                  {(selectedSwapMeta.inLabel === "USDC"
                    ? ["1", "5", "10", "25"]
                    : ["1", "5", "MAX"]
                  ).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        if (preset === "MAX" && position) {
                          const maxRaw =
                            selectedSwapMeta.inLabel === "YES"
                              ? position.yesBalanceRaw
                              : position.noBalanceRaw;
                          setAmountStr(formatMicroFloor(maxRaw));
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
                      {(quoteResult.quote.out / 1_000_000).toFixed(4)}{" "}
                      {selectedSwapMeta.outLabel === "USDC"
                        ? clusterConfig.collateralSymbol
                        : selectedSwapMeta.outLabel}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">
                      Protocol Fee (2% USDC leg, 0% YES↔NO)
                    </span>
                    <span className="font-mono text-slate-300">
                      {(quoteResult.quote.fee / 1_000_000).toFixed(4)}{" "}
                      {clusterConfig.collateralSymbol}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Min Received</span>
                    <span className="font-mono text-slate-300">
                      {(minOutput(quoteResult.quote, slippageBps) / 1_000_000).toFixed(4)}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="text-slate-500">Enter a positive amount to quote</div>
              )}
            </div>

            <button
              type="button"
              disabled={busy || !quoteResult.quote || expired || resolved}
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
                  disabled={busy || expired || resolved || !Number.isFinite(lpAmountNum) || lpAmountNum <= 0}
                  onClick={handleDepositLp}
                  className="shrink-0 rounded-xl bg-cyan-400 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-300 disabled:opacity-40"
                >
                  Deposit LP
                </button>
              </div>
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

            {lpPnl && position && (
              <div className="grid grid-cols-2 gap-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs tabular-nums sm:grid-cols-4">
                <div>
                  <div className="text-[10px] uppercase text-slate-500">Pool Share</div>
                  <div className="font-mono font-semibold text-white">
                    {lpPnl.poolSharePct.toFixed(2)}%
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
                    {(lpPnl.currentValue / 1_000_000).toFixed(2)} {clusterConfig.collateralSymbol}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-slate-500">Entry Surplus</div>
                  <div className="font-mono font-semibold text-emerald-300">
                    {position.lpExcessYes.toFixed(2)}Y / {position.lpExcessNo.toFixed(2)}N
                  </div>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleClaimResiduals}
                className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-40"
              >
                Claim dC_t Residuals
              </button>
              <button
                type="button"
                disabled={busy || !position || position.lpSharesBnStr === "0" || resolved}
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
                {market.resolutionProof && (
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
                )}
                {position &&
                  (position.lpSharesBnStr !== "0" ||
                    position.lpExcessYes > 0 ||
                    position.lpExcessNo > 0) && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleClaimResiduals}
                      className="mt-3 w-full rounded-xl border border-cyan-400/40 bg-cyan-500/15 py-2 text-xs font-bold text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-40"
                    >
                      Step 1 (LPs): Claim dC_t Residuals Before Claiming Winnings
                    </button>
                  )}
                <button
                  type="button"
                  disabled={busy || (position !== null && winningBal <= 0 && position.lpSharesBnStr === "0")}
                  onClick={handleClaimWinnings}
                  className="mt-2.5 w-full rounded-xl bg-emerald-400 py-2.5 text-xs font-bold text-slate-950 hover:bg-emerald-300 disabled:opacity-40"
                >
                  {winningBal > 0
                    ? `Claim ${winningBal.toFixed(4)} ${winner?.toUpperCase()} → ${clusterConfig.collateralSymbol}`
                    : `Claim Winnings (Burns Winning YES/NO → ${clusterConfig.collateralSymbol})`}
                </button>
              </div>
            ) : expired ? (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs space-y-3">
                <div className="font-semibold text-amber-200">
                  Market Expired — Ready for Oracle Settlement
                </div>
                {market.isResolverAuthority && viaResolver ? (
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
                          .
                        </>
                      )}
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleDirectResolve("yes")}
                        className="rounded-xl bg-emerald-500 py-2.5 font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-40"
                      >
                        <ShieldCheck className="mr-1 inline h-4 w-4" />
                        Resolve YES
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleDirectResolve("no")}
                        className="rounded-xl bg-rose-500 py-2.5 font-bold text-white hover:bg-rose-400 disabled:opacity-40"
                      >
                        Resolve NO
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
                    onClick={() => setRedeemStr(formatMicroFloor(maxRedeemableRaw))}
                    className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-300 hover:bg-slate-700"
                  >
                    MAX ({formatMicroFloor(maxRedeemableRaw)})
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
                    !Number.isFinite(redeemNum) ||
                    redeemNum <= 0 ||
                    (position !== null && Math.floor(redeemNum * 1_000_000) > maxRedeemableRaw)
                  }
                  onClick={handleRedeemPair}
                  className="shrink-0 rounded-xl bg-slate-800 px-4 py-2 font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                >
                  Redeem Pair
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
