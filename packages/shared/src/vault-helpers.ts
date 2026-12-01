import type { CommitmentVaultAccount } from "@pm-amm/sdk";
import { PROTOCOL_LIMITS, WSOL_MINT_STR } from "./config";

export type VaultPhase =
  | "committing"
  | "ready_to_launch"
  | "launched"
  | "refundable"
  | "expired";

export interface VaultState {
  yesTotalUsdc: number;
  noTotalUsdc: number;
  totalUsdc: number;
  minTotalUsdc: number;
  progressPct: number;
  impliedPriceBps: number;
  commitEndTs: number;
  marketEndTs: number;
  commitSecondsLeft: number;
  marketSecondsLeft: number;
  commitEnded: boolean;
  marketEnded: boolean;
  launched: boolean;
  canLaunch: boolean;
  canRefund: boolean;
  phase: VaultPhase;
}

function safeBnNumber(bn: { toString(): string }): number {
  const n = Number(bn.toString());
  return Number.isFinite(n) ? n : 0;
}

export function vaultState(
  v: CommitmentVaultAccount,
  now = Math.floor(Date.now() / 1000),
  decimals?: number,
): VaultState {
  const effectiveDecimals =
    decimals ?? (v.collateralMint.toBase58() === WSOL_MINT_STR ? 9 : 6);
  const scale = 10 ** effectiveDecimals;

  const yesTotalMicro = safeBnNumber(v.yesTotal);
  const noTotalMicro = safeBnNumber(v.noTotal);
  const totalMicro = yesTotalMicro + noTotalMicro;
  const minTotalMicro = safeBnNumber(v.minTotal);

  const yesTotalUsdc = yesTotalMicro / scale;
  const noTotalUsdc = noTotalMicro / scale;
  const totalUsdc = totalMicro / scale;
  const minTotalUsdc = minTotalMicro / scale;
  const progressPct =
    minTotalMicro > 0 ? Math.min(100, (totalMicro / minTotalMicro) * 100) : 100;

  let impliedPriceBps = v.launched && v.winningPriceBps > 0 ? v.winningPriceBps : 5000;
  if (!v.launched && totalMicro > 0) {
    const rawBps = Math.round((yesTotalMicro / totalMicro) * 10_000);
    impliedPriceBps = Math.max(
      PROTOCOL_LIMITS.MIN_INITIAL_PRICE_BPS,
      Math.min(PROTOCOL_LIMITS.MAX_INITIAL_PRICE_BPS, rawBps),
    );
  }

  const commitEndTs = v.commitEndTs.toNumber();
  const marketEndTs = v.marketEndTs.toNumber();
  const commitSecondsLeft = Math.max(0, commitEndTs - now);
  const marketSecondsLeft = Math.max(0, marketEndTs - now);
  const commitEnded = now >= commitEndTs;
  const marketEnded = now >= marketEndTs;
  const launchWindowOpen = now + PROTOCOL_LIMITS.MIN_MARKET_DURATION_SECS < marketEndTs;

  const canLaunch =
    !v.launched && commitEnded && totalMicro >= minTotalMicro && launchWindowOpen;
  const canRefund =
    !v.launched &&
    ((commitEnded && totalMicro < minTotalMicro) || (commitEnded && !launchWindowOpen));

  let phase: VaultPhase;
  if (v.launched) {
    phase = marketEnded ? "expired" : "launched";
  } else if (canLaunch) {
    phase = "ready_to_launch";
  } else if (canRefund) {
    phase = "refundable";
  } else {
    phase = "committing";
  }

  return {
    yesTotalUsdc,
    noTotalUsdc,
    totalUsdc,
    minTotalUsdc,
    progressPct,
    impliedPriceBps,
    commitEndTs,
    marketEndTs,
    commitSecondsLeft,
    marketSecondsLeft,
    commitEnded,
    marketEnded,
    launched: v.launched,
    canLaunch,
    canRefund,
    phase,
  };
}

export function deriveVaultTiming(
  base: Pick<
    VaultState,
    | "commitEndTs"
    | "marketEndTs"
    | "launched"
    | "totalUsdc"
    | "minTotalUsdc"
  >,
  now = Math.floor(Date.now() / 1000),
): Pick<
  VaultState,
  | "commitSecondsLeft"
  | "marketSecondsLeft"
  | "commitEnded"
  | "marketEnded"
  | "canLaunch"
  | "canRefund"
  | "phase"
> {
  const commitSecondsLeft = Math.max(0, base.commitEndTs - now);
  const marketSecondsLeft = Math.max(0, base.marketEndTs - now);
  const commitEnded = now >= base.commitEndTs;
  const marketEnded = now >= base.marketEndTs;
  const launchWindowOpen = now + PROTOCOL_LIMITS.MIN_MARKET_DURATION_SECS < base.marketEndTs;
  const metThreshold = base.totalUsdc + 1e-9 >= base.minTotalUsdc;

  const canLaunch = !base.launched && commitEnded && metThreshold && launchWindowOpen;
  const canRefund =
    !base.launched &&
    ((commitEnded && !metThreshold) || (commitEnded && !launchWindowOpen));

  let phase: VaultPhase;
  if (base.launched) {
    phase = marketEnded ? "expired" : "launched";
  } else if (canLaunch) {
    phase = "ready_to_launch";
  } else if (canRefund) {
    phase = "refundable";
  } else {
    phase = "committing";
  }

  return {
    commitSecondsLeft,
    marketSecondsLeft,
    commitEnded,
    marketEnded,
    canLaunch,
    canRefund,
    phase,
  };
}

export function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s === 0) return "Ended";
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${sec.toString().padStart(2, "0")}s`;
  return `${sec}s`;
}

export function shortenAddress(addr: string, chars = 4): string {
  if (!addr || addr.length <= chars * 2 + 3) return addr;
  return `${addr.slice(0, chars)}...${addr.slice(-chars)}`;
}
