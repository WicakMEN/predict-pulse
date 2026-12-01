/**
 * Official pm-AMM market helpers: current state, exact swap quotes in all 6 directions,
 * and batched market reads.
 *
 * Adapted cleanly from https://predict-pm-amm.dev/helpers/pm-amm-helpers.ts
 */
import type { PublicKey } from "@solana/web3.js";
import {
  capitalPhi,
  i80f48ToNumber,
  lpPositionPnl,
  mapAnchorError,
  phi,
  type MarketAccount,
  type PmAmmClient,
  type SwapDirection,
} from "@pm-amm/sdk";

const FEE_BPS = 200; // 2% on the USDC leg; YES<->NO is free
const Z_CLAMP = 5.9; // the program clamps the sell-side z to ±5.9

export interface MarketState {
  /** YES / NO reserves rescaled to `now` (raw 6-dp units). */
  x: number;
  y: number;
  lEff: number;
  /** YES price in [0, 1] (the winning side once resolved). */
  price: number;
  secondsLeft: number;
  expired: boolean;
  resolved: boolean;
  /** Market.winningSide: 0 = unresolved, 1 = YES, 2 = NO. */
  winner: "yes" | "no" | null;
}

const nowSecs = () => Math.floor(Date.now() / 1000);

/** State of a market as the program would see it at `now` (after accrual). */
export function marketState(m: MarketAccount, now = nowSecs()): MarketState {
  const endTs = m.endTs.toNumber();
  const lZero = i80f48ToNumber(m.lZero);
  const secondsLeft = Math.max(endTs - now, 0);
  const lEff = lZero * Math.sqrt(Math.max(endTs - now, 1));
  const lLast = lZero * Math.sqrt(Math.max(endTs - m.lastAccrualTs.toNumber(), 1));
  const scale = lLast > 0 ? lEff / lLast : 0;
  const x = i80f48ToNumber(m.reserveYes) * scale;
  const y = i80f48ToNumber(m.reserveNo) * scale;
  const winner = m.winningSide === 1 ? "yes" : m.winningSide === 2 ? "no" : null;
  const price = winner
    ? winner === "yes"
      ? 1
      : 0
    : lEff > 0
      ? capitalPhi((y - x) / lEff)
      : 0.5;
  return {
    x,
    y,
    lEff,
    price,
    secondsLeft,
    expired: secondsLeft === 0,
    resolved: m.resolved,
    winner,
  };
}

// ---- the pm-AMM curve: x = L(uΦ(u)+φ(u)−u), y = L(uΦ(u)+φ(u)), u = (y−x)/L ----

const base = (u: number) => u * capitalPhi(u) + phi(u);

/** Solve base(u) = t (base is increasing) by bisection. */
function solveU(f: (u: number) => number, target: number, increasing: boolean): number {
  let lo = -40;
  let hi = 40;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const v = f(mid);
    if (increasing ? v < target : v > target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

const xFromY = (y: number, L: number) => y - L * solveU(base, y / L, true);
const yFromX = (x: number, L: number) => {
  const u = solveU((v) => base(v) - v, x / L, false);
  return x + u * L;
};

/** Gross curve output for `dIn` (raw units, after the input fee). */
function curveOut(s: MarketState, dir: SwapDirection, dIn: number): number {
  const { x, y, lEff: L } = s;
  const clampZ = (z: number) => Math.max(-Z_CLAMP, Math.min(Z_CLAMP, z));
  switch (dir) {
    case "usdcToYes":
      return dIn + (x - xFromY(y + dIn, L));
    case "usdcToNo":
      return dIn + (y - yFromX(x + dIn, L));
    case "yesToUsdc":
      return y - L * base(clampZ((y - x - dIn) / L));
    case "noToUsdc": {
      const z = clampZ((y - x + dIn) / L);
      return x - L * (base(z) - z);
    }
    case "yesToNo":
      return y - yFromX(x + dIn, L);
    case "noToYes":
      return x - xFromY(y + dIn, L);
  }
}

export interface SwapQuote {
  /** What the user receives, raw 6-dp units (net of the 2% fee). */
  out: number;
  /** Fee charged on the USDC leg, raw units. */
  fee: number;
  /** out / amountIn. */
  avgPrice: number;
}

/**
 * Exact quote for a pre-computed `MarketState` (`x`, `y`, `lEff` in 6-dp raw units).
 * `amountIn` is in raw 6-dp micro-units (`5_000_000` = 5 mUSDC or 5 tokens).
 */
export function quoteSwapFromState(
  s: MarketState,
  direction: SwapDirection,
  amountIn: number,
): SwapQuote {
  if (!Number.isFinite(amountIn) || amountIn <= 0) {
    return { out: 0, fee: 0, avgPrice: 0 };
  }
  if (s.resolved || s.expired) throw new Error("market is resolved or expired: no swaps");
  if (s.lEff <= 0) throw new Error("market has zero effective liquidity");
  const usdcIn = direction === "usdcToYes" || direction === "usdcToNo";
  const usdcOut = direction === "yesToUsdc" || direction === "noToUsdc";
  const feeIn = usdcIn ? Math.floor((amountIn * FEE_BPS) / 10_000) : 0;
  const gross = Math.max(Math.floor(curveOut(s, direction, amountIn - feeIn)), 0);
  const feeOut = usdcOut ? Math.floor((gross * FEE_BPS) / 10_000) : 0;
  const out = gross - feeOut;
  return { out, fee: feeIn + feeOut, avgPrice: amountIn > 0 ? out / amountIn : 0 };
}

/**
 * Exact quote for `client.send.swap(market, direction, amountIn, minOutput)`.
 * `amountIn` in raw 6-dp units (5_000_000 = 5 mUSDC or 5 tokens).
 */
export function quoteSwap(
  m: MarketAccount,
  direction: SwapDirection,
  amountIn: number,
  now = nowSecs(),
): SwapQuote {
  if (!Number.isFinite(amountIn) || amountIn <= 0) {
    return { out: 0, fee: 0, avgPrice: 0 };
  }
  return quoteSwapFromState(marketState(m, now), direction, amountIn);
}

/** `minOutput` for a swap with `slippageBps` tolerance (default 1%). */
export function minOutput(q: SwapQuote, slippageBps = 100): number {
  return Math.max(0, Math.floor((q.out * (10_000 - slippageBps)) / 10_000));
}

/**
 * Exact decimal string -> integer micro-units converter (default 6 decimals)
 * avoiding IEEE-754 float drift such as `0.57 * 1_000_000 === 569999.9999999999`.
 */
export function parseMicroUnits(raw: string, decimals = 6): number {
  const clean = raw.trim();
  if (!clean) return 0;
  const m = clean.match(/^(\d+)(?:\.(\d*))?$/);
  if (!m) return 0;
  const intPart = m[1];
  const fracPart = (m[2] ?? "").slice(0, decimals).padEnd(decimals, "0");
  const combined = BigInt(intPart) * 10n ** BigInt(decimals) + BigInt(fracPart || "0");
  if (combined <= 0n || combined > BigInt(Number.MAX_SAFE_INTEGER)) return 0;
  return Number(combined);
}

/**
 * Read many markets in ONE RPC call (the public devnet RPC rate-limits hard).
 * Returns null for addresses that aren't markets.
 */
export async function fetchMarkets(
  client: PmAmmClient,
  pdas: PublicKey[],
): Promise<(MarketAccount | null)[]> {
  if (pdas.length === 0) return [];
  const ns = client.program.account as unknown as {
    market: { fetchMultiple(a: PublicKey[]): Promise<(MarketAccount | null)[]> };
  };
  const CHUNK = 100;
  if (pdas.length <= CHUNK) {
    return ns.market.fetchMultiple(pdas);
  }
  const results: (MarketAccount | null)[] = [];
  for (let i = 0; i < pdas.length; i += CHUNK) {
    const batch = await ns.market.fetchMultiple(pdas.slice(i, i + CHUNK));
    results.push(...batch);
  }
  return results;
}

export interface LpValueSummaryInput {
  lpSharesNum: number;
  totalLpSharesNum: number;
  depositedUsdc: number;
  price: number;
  lEff: number;
  cumYesPerShare: number;
  cumNoPerShare: number;
  yesCheckpoint: number;
  noCheckpoint: number;
  excessYesUsdc: number;
  excessNoUsdc: number;
  walletYesRaw: number;
  walletNoRaw: number;
  reserveYesRaw: number;
  reserveNoRaw: number;
  resolved: boolean;
  winner: "yes" | "no" | null;
  decimals?: number;
}

export interface LpValueSummary {
  poolSharePct: number;
  pendingResYesUsdc: number;
  pendingResNoUsdc: number;
  estTotalValueUsdc: number;
}

/**
 * Computes accurate LP position valuation and pending residuals across both
 * active and resolved markets, adding entry-side `excessYes`/`excessNo` surplus
 * omitted by `@pm-amm/sdk`'s `lpPositionPnl` and avoiding post-resolution `poolValue` noise.
 */
export function computeLpValueSummary(input: LpValueSummaryInput): LpValueSummary {
  const {
    lpSharesNum,
    totalLpSharesNum,
    depositedUsdc,
    price,
    lEff,
    cumYesPerShare,
    cumNoPerShare,
    yesCheckpoint,
    noCheckpoint,
    excessYesUsdc,
    excessNoUsdc,
    walletYesRaw,
    walletNoRaw,
    reserveYesRaw,
    reserveNoRaw,
    resolved,
    winner,
    decimals = 6,
  } = input;

  const scale = 10 ** decimals;

  const deltaYesUsdc =
    lpSharesNum > 0
      ? Math.max(0, (cumYesPerShare - yesCheckpoint) * lpSharesNum) / scale
      : 0;
  const deltaNoUsdc =
    lpSharesNum > 0
      ? Math.max(0, (cumNoPerShare - noCheckpoint) * lpSharesNum) / scale
      : 0;

  const pendingResYesUsdc = deltaYesUsdc + Math.max(0, excessYesUsdc);
  const pendingResNoUsdc = deltaNoUsdc + Math.max(0, excessNoUsdc);
  const poolSharePct =
    totalLpSharesNum > 0 && lpSharesNum > 0 ? (lpSharesNum / totalLpSharesNum) * 100 : 0;

  if (resolved && winner) {
    const winningPending = winner === "yes" ? pendingResYesUsdc : pendingResNoUsdc;
    const winningWallet = (winner === "yes" ? walletYesRaw : walletNoRaw) / scale;
    return {
      poolSharePct,
      pendingResYesUsdc,
      pendingResNoUsdc,
      estTotalValueUsdc: winningPending + winningWallet,
    };
  }

  const sdkPnl = lpPositionPnl(
    lpSharesNum,
    totalLpSharesNum,
    depositedUsdc * scale,
    price,
    lEff,
    cumYesPerShare,
    cumNoPerShare,
    yesCheckpoint,
    noCheckpoint,
    walletYesRaw,
    walletNoRaw,
    reserveYesRaw,
    reserveNoRaw,
  );

  const excessValueUsdc =
    Math.max(0, excessYesUsdc) * price + Math.max(0, excessNoUsdc) * (1 - price);

  return {
    poolSharePct: lpSharesNum > 0 ? sdkPnl.poolSharePct : 0,
    pendingResYesUsdc,
    pendingResNoUsdc,
    estTotalValueUsdc: sdkPnl.currentValue / scale + excessValueUsdc,
  };
}

export interface OracleScopedMarketLike {
  collateralMint: string;
  isResolverAuthority: boolean;
  endTs: number;
  state: Pick<MarketState, "resolved" | "expired">;
  oracleSpec: { isCanonicalPulse: boolean } | null;
}

export const MAX_SETTLED_EXTERNAL_ORACLE_MARKETS = 50;

export function sortPulseMarkets<T extends Pick<OracleScopedMarketLike, "endTs" | "state">>(
  markets: T[],
): T[] {
  const rank = (m: T) =>
    !m.state.resolved && !m.state.expired ? 0 : !m.state.resolved ? 1 : 2;
  return [...markets].sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    return ra === 0 ? a.endTs - b.endTs : b.endTs - a.endTs;
  });
}

/**
 * Shared market selector ensuring identical behavior between Oracle Keeper mode
 * and browser Direct RPC mode when `includeAll=false`.
 */
export function selectOracleScopedMarkets<T extends OracleScopedMarketLike>(
  markets: T[],
  expectedCollateralMint: string,
  includeAll: boolean,
): T[] {
  if (includeAll) {
    return sortPulseMarkets(markets);
  }

  const liveOrCore: T[] = [];
  const settledExternal: T[] = [];

  for (const m of markets) {
    if (m.collateralMint !== expectedCollateralMint) continue;
    const isPulseOrOurs =
      m.isResolverAuthority || Boolean(m.oracleSpec?.isCanonicalPulse);
    if (isPulseOrOurs) {
      liveOrCore.push(m);
      continue;
    }
    if (m.oracleSpec === null) continue;
    if (!m.state.resolved && !m.state.expired) {
      liveOrCore.push(m);
    } else if (m.state.resolved) {
      settledExternal.push(m);
    }
  }

  settledExternal.sort((a, b) => b.endTs - a.endTs);
  const cappedSettled = settledExternal.slice(0, MAX_SETTLED_EXTERNAL_ORACLE_MARKETS);
  return sortPulseMarkets([...liveOrCore, ...cappedSettled]);
}

/**
 * Extracts real Anchor/custom program errors even when `@anchor-lang/core` +
 * `@solana/web3.js@1.99` formats `SendTransactionError` as `Unknown action 'undefined'`
 * while attaching transaction logs.
 */
export function extractAnchorErrorMessage(err: unknown): string {
  const mapped = mapAnchorError(err);
  if (mapped) {
    return `${mapped.name} (#${mapped.code})${mapped.msg ? `: ${mapped.msg}` : ""}`;
  }
  const errObj = err as { logs?: unknown; transactionLogs?: unknown } | null;
  const candidateLogs: string[] = [];
  if (Array.isArray(errObj?.logs)) {
    for (const l of errObj.logs) if (typeof l === "string") candidateLogs.push(l);
  }
  if (Array.isArray(errObj?.transactionLogs)) {
    for (const l of errObj.transactionLogs) if (typeof l === "string") candidateLogs.push(l);
  }
  for (const line of candidateLogs) {
    const anchorMatch = line.match(
      /Error Code:\s*([A-Za-z0-9_]+)\.\s*Error Number:\s*(\d+)\.\s*Error Message:\s*(.+)/,
    );
    if (anchorMatch) {
      return `${anchorMatch[1]} (#${anchorMatch[2]}): ${anchorMatch[3]}`;
    }
    const mappedLine = mapAnchorError(line);
    if (mappedLine) {
      return `${mappedLine.name} (#${mappedLine.code})${mappedLine.msg ? `: ${mappedLine.msg}` : ""}`;
    }
  }
  return err instanceof Error ? err.message : String(err);
}
