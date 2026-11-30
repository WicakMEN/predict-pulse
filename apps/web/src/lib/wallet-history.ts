import type { SolanaCluster } from "@predict-pulse/shared";
import type { PulseMarketView, WalletMarketHoldingsBundle } from "./market-client";
import { formatHumanMarketQuestion, type SimpleStorageLike } from "./ux-helpers";

export type TradeActionKind = "bet_yes" | "bet_no" | "claim";

export interface WalletTradeRecord {
  id: string;
  pubkey: string;
  cluster: SolanaCluster;
  marketPda: string;
  question: string;
  action: TradeActionKind;
  stakeUsdc: number;
  estTokens: number;
  entryPriceUsd?: number;
  txSig: string;
  timestampMs: number;
}

export type BetOutcomeStatus =
  | "LIVE"
  | "AWAITING_AUTHORITY"
  | "WON_UNCLAIMED"
  | "WON_CLAIMED"
  | "LOST";

export interface AccountActivityItem {
  id: string;
  marketPda: string;
  question: string;
  side: "yes" | "no";
  stakeUsdc: number;
  tokensHeldOrWon: number;
  status: BetOutcomeStatus;
  leadingNow: boolean | null;
  txSig?: string;
  timestampMs: number;
  market: PulseMarketView | null;
}

export interface AccountNotification {
  id: string;
  kind: "won_unclaimed" | "won_claimed" | "lost" | "live";
  marketPda: string;
  title: string;
  body: string;
  timestampMs: number;
  market: PulseMarketView | null;
  actionableClaim: boolean;
  claimAmountUsdc?: number;
}

export interface AccountActivitySummary {
  items: AccountActivityItem[];
  notifications: AccountNotification[];
  winsCount: number;
  lossesCount: number;
  liveCount: number;
  claimableCount: number;
  totalClaimableUsdc: number;
  unreadCount: number;
}

const HISTORY_PREFIX = "predict_pulse_trades_v1:";
const SEEN_NOTIFS_PREFIX = "predict_pulse_seen_notifs_v1:";
const MAX_RECORDS_PER_WALLET = 80;

function getStorage(storage?: SimpleStorageLike): SimpleStorageLike | undefined {
  if (storage) return storage;
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

function historyKey(pubkey: string, cluster: SolanaCluster): string {
  return `${HISTORY_PREFIX}${cluster}:${pubkey}`;
}

function seenKey(pubkey: string, cluster: SolanaCluster): string {
  return `${SEEN_NOTIFS_PREFIX}${cluster}:${pubkey}`;
}

export function loadWalletTrades(
  pubkey: string | null,
  cluster: SolanaCluster,
  storage?: SimpleStorageLike,
): WalletTradeRecord[] {
  if (!pubkey) return [];
  try {
    const raw = getStorage(storage)?.getItem(historyKey(pubkey, cluster));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is WalletTradeRecord =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as WalletTradeRecord).marketPda === "string" &&
        typeof (item as WalletTradeRecord).action === "string",
    );
  } catch {
    return [];
  }
}

export function recordWalletTrade(
  record: Omit<WalletTradeRecord, "id" | "timestampMs"> & { timestampMs?: number },
  storage?: SimpleStorageLike,
): WalletTradeRecord[] {
  const existing = loadWalletTrades(record.pubkey, record.cluster, storage);
  const full: WalletTradeRecord = {
    ...record,
    id: `${record.txSig}:${record.action}:${Date.now()}`,
    timestampMs: record.timestampMs ?? Date.now(),
  };
  const deduped = [
    full,
    ...existing.filter((r) => !(r.txSig === full.txSig && r.action === full.action)),
  ].slice(0, MAX_RECORDS_PER_WALLET);

  try {
    getStorage(storage)?.setItem(
      historyKey(record.pubkey, record.cluster),
      JSON.stringify(deduped),
    );
  } catch {
    // ignore storage quota errors
  }
  return deduped;
}

export function getSeenNotificationIds(
  pubkey: string | null,
  cluster: SolanaCluster,
  storage?: SimpleStorageLike,
): Set<string> {
  if (!pubkey) return new Set();
  try {
    const raw = getStorage(storage)?.getItem(seenKey(pubkey, cluster));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? new Set(parsed.filter((s): s is string => typeof s === "string"))
      : new Set();
  } catch {
    return new Set();
  }
}

export function markNotificationsSeen(
  pubkey: string | null,
  cluster: SolanaCluster,
  notifIds: string[],
  storage?: SimpleStorageLike,
): void {
  if (!pubkey || notifIds.length === 0) return;
  const merged = getSeenNotificationIds(pubkey, cluster, storage);
  for (const id of notifIds) merged.add(id);
  const bounded = [...merged].slice(-120);
  try {
    getStorage(storage)?.setItem(
      seenKey(pubkey, cluster),
      JSON.stringify(bounded),
    );
  } catch {
    // ignore
  }
}

/**
 * Reconciles recorded wallet trades + live token holdings + market resolution state
 * into human-readable bet history (`LIVE`, `WON_UNCLAIMED`, `WON_CLAIMED`, `LOST`)
 * plus structured Win/Loss notifications.
 */
export function buildAccountActivitySummary(params: {
  trades: WalletTradeRecord[];
  holdings: WalletMarketHoldingsBundle;
  markets: PulseMarketView[];
  seenIds: Set<string>;
  collateralSymbol: string;
}): AccountActivitySummary {
  const { trades, holdings, markets, seenIds, collateralSymbol } = params;
  const marketMap = new Map<string, PulseMarketView>(markets.map((m) => [m.marketPda, m]));

  // Aggregate claim tx per market
  const claimByMarket = new Map<string, WalletTradeRecord>();
  const betsByMarketSide = new Map<
    string,
    {
      marketPda: string;
      side: "yes" | "no";
      stakeUsdc: number;
      estTokens: number;
      question: string;
      latestTxSig?: string;
      timestampMs: number;
    }
  >();

  for (const tr of trades) {
    if (tr.action === "claim") {
      if (!claimByMarket.has(tr.marketPda)) {
        claimByMarket.set(tr.marketPda, tr);
      }
      continue;
    }
    const side: "yes" | "no" = tr.action === "bet_yes" ? "yes" : "no";
    const key = `${tr.marketPda}:${side}`;
    const prev = betsByMarketSide.get(key);
    if (!prev) {
      betsByMarketSide.set(key, {
        marketPda: tr.marketPda,
        side,
        stakeUsdc: tr.stakeUsdc,
        estTokens: tr.estTokens,
        question: tr.question,
        latestTxSig: tr.txSig,
        timestampMs: tr.timestampMs,
      });
    } else {
      prev.stakeUsdc += tr.stakeUsdc;
      prev.estTokens += tr.estTokens;
      if (tr.timestampMs >= prev.timestampMs) {
        prev.timestampMs = tr.timestampMs;
        prev.latestTxSig = tr.txSig;
      }
    }
  }

  // Also include on-chain held YES/NO positions even if placed before local storage recorded them
  for (const [marketPda, hold] of Object.entries(holdings.holdingsByMarket)) {
    const mkt = marketMap.get(marketPda);
    const q = mkt ? formatHumanMarketQuestion(mkt.oracleSpec, mkt.name) : marketPda;
    if (hold.yesBalance >= 0.001 && !betsByMarketSide.has(`${marketPda}:yes`)) {
      betsByMarketSide.set(`${marketPda}:yes`, {
        marketPda,
        side: "yes",
        stakeUsdc: 0,
        estTokens: hold.yesBalance,
        question: q,
        timestampMs: (mkt?.startTs ?? 0) * 1000,
      });
    }
    if (hold.noBalance >= 0.001 && !betsByMarketSide.has(`${marketPda}:no`)) {
      betsByMarketSide.set(`${marketPda}:no`, {
        marketPda,
        side: "no",
        stakeUsdc: 0,
        estTokens: hold.noBalance,
        question: q,
        timestampMs: (mkt?.startTs ?? 0) * 1000,
      });
    }
  }

  const items: AccountActivityItem[] = [];
  const notifications: AccountNotification[] = [];
  let winsCount = 0;
  let lossesCount = 0;
  let liveCount = 0;
  let claimableCount = 0;
  let totalClaimableUsdc = 0;

  for (const entry of betsByMarketSide.values()) {
    const mkt = marketMap.get(entry.marketPda) ?? null;
    const hold = holdings.holdingsByMarket[entry.marketPda];
    const currentSideBal = hold
      ? entry.side === "yes"
        ? hold.yesBalance
        : hold.noBalance
      : 0;
    const claimRec = claimByMarket.get(entry.marketPda);
    const question = mkt
      ? formatHumanMarketQuestion(mkt.oracleSpec, mkt.name)
      : entry.question;

    let status: BetOutcomeStatus = "LIVE";
    let leadingNow: boolean | null = null;
    let tokensHeldOrWon = currentSideBal > 0 ? currentSideBal : entry.estTokens;

    if (mkt?.state.resolved && mkt.state.winner) {
      if (mkt.state.winner === entry.side) {
        winsCount++;
        if (currentSideBal >= 0.0001) {
          status = "WON_UNCLAIMED";
          claimableCount++;
          totalClaimableUsdc += currentSideBal;
          tokensHeldOrWon = currentSideBal;
          notifications.push({
            id: `win-unclaimed:${entry.marketPda}:${entry.side}`,
            kind: "won_unclaimed",
            marketPda: entry.marketPda,
            title: `🏆 You Won +${currentSideBal.toFixed(2)} ${collateralSymbol}!`,
            body: `"${question}" settled ${mkt.state.winner.toUpperCase()}. Tap Claim to pull escrow funds to your wallet.`,
            timestampMs: Math.max(entry.timestampMs, mkt.endTs * 1000),
            market: mkt,
            actionableClaim: true,
            claimAmountUsdc: currentSideBal,
          });
        } else {
          status = "WON_CLAIMED";
          tokensHeldOrWon = claimRec?.estTokens || entry.estTokens;
          notifications.push({
            id: `win-claimed:${entry.marketPda}:${entry.side}`,
            kind: "won_claimed",
            marketPda: entry.marketPda,
            title: `✅ Winnings Claimed (+${tokensHeldOrWon.toFixed(2)} ${collateralSymbol})`,
            body: `Escrow payout from "${question}" has settled into your wallet.`,
            timestampMs: claimRec?.timestampMs ?? Math.max(entry.timestampMs, mkt.endTs * 1000),
            market: mkt,
            actionableClaim: false,
          });
        }
      } else {
        lossesCount++;
        status = "LOST";
        notifications.push({
          id: `lost:${entry.marketPda}:${entry.side}`,
          kind: "lost",
          marketPda: entry.marketPda,
          title: `Round Ended — Settled ${mkt.state.winner.toUpperCase()}`,
          body: `"${question}" resolved against your ${entry.side.toUpperCase()} call${entry.stakeUsdc > 0 ? ` (-${entry.stakeUsdc.toFixed(2)} ${collateralSymbol})` : ""}.`,
          timestampMs: Math.max(entry.timestampMs, mkt.endTs * 1000),
          market: mkt,
          actionableClaim: false,
        });
      }
    } else {
      const expired = mkt ? Math.floor(Date.now() / 1000) >= mkt.endTs : false;
      leadingNow = mkt?.impliedWinnerNow ? mkt.impliedWinnerNow === entry.side : null;
      if (expired && mkt) {
        status = "AWAITING_AUTHORITY";
        liveCount++;
        if (currentSideBal >= 0.001) {
          notifications.push({
            id: `awaiting:${entry.marketPda}:${entry.side}`,
            kind: "live",
            marketPda: entry.marketPda,
            title: mkt.isResolverAuthority
              ? `Awaiting Oracle Auto-Resolve (${currentSideBal.toFixed(2)} ${entry.side.toUpperCase()})`
              : `External Market Expired (${currentSideBal.toFixed(2)} ${entry.side.toUpperCase()})`,
            body: mkt.isResolverAuthority
              ? `"${question}" has ended and is awaiting the next PredictPulse keeper cycle.`
              : `"${question}" was created by an external authority (outside PredictPulse keeper) and is awaiting creator resolution.`,
            timestampMs: mkt.endTs * 1000,
            market: mkt,
            actionableClaim: false,
          });
        }
      } else {
        liveCount++;
        if (mkt && currentSideBal >= 0.001) {
          notifications.push({
            id: `live:${entry.marketPda}:${entry.side}`,
            kind: "live",
            marketPda: entry.marketPda,
            title: `Active Position (${currentSideBal.toFixed(2)} ${entry.side.toUpperCase()})`,
            body: `"${question}" — ${leadingNow === true ? "currently winning ✅" : leadingNow === false ? "trailing live spot" : "awaiting oracle"}`,
            timestampMs: entry.timestampMs,
            market: mkt,
            actionableClaim: false,
          });
        }
      }
    }

    items.push({
      id: `${entry.marketPda}:${entry.side}`,
      marketPda: entry.marketPda,
      question,
      side: entry.side,
      stakeUsdc: entry.stakeUsdc,
      tokensHeldOrWon,
      status,
      leadingNow,
      txSig: claimRec?.txSig ?? entry.latestTxSig,
      timestampMs: entry.timestampMs,
      market: mkt,
    });
  }

  items.sort((a, b) => b.timestampMs - a.timestampMs);
  notifications.sort((a, b) => {
    if (a.actionableClaim !== b.actionableClaim) return a.actionableClaim ? -1 : 1;
    return b.timestampMs - a.timestampMs;
  });

  const unreadCount = notifications.filter(
    (n) => n.kind !== "live" && !seenIds.has(n.id),
  ).length;

  return {
    items,
    notifications,
    winsCount,
    lossesCount,
    liveCount,
    claimableCount,
    totalClaimableUsdc,
    unreadCount,
  };
}
