import {
  WSOL_MINT_STR,
  formatStrikeUsd,
  quoteSwapFromState,
  type OracleMarketSpec,
  type SwapQuote,
} from "@predict-pulse/shared";
import type {
  PulseMarketView,
  PulseVaultView,
  ResolutionProofView,
} from "./market-client";

export type UiViewMode = "simple" | "pro";

const UI_MODE_STORAGE_KEY = "predict-pulse:ui-mode";
const ONBOARDING_DISMISSED_KEY = "predict-pulse:onboarding-dismissed";

export interface SimpleStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function getSavedUiMode(storage?: SimpleStorageLike): UiViewMode {
  try {
    const store = storage ?? globalThis.localStorage;
    const raw = store?.getItem(UI_MODE_STORAGE_KEY);
    return raw === "pro" ? "pro" : "simple";
  } catch {
    return "simple";
  }
}

export function setSavedUiMode(mode: UiViewMode, storage?: SimpleStorageLike): void {
  try {
    const store = storage ?? globalThis.localStorage;
    store?.setItem(UI_MODE_STORAGE_KEY, mode);
  } catch {
    // ignore storage limits
  }
}

export function getOnboardingDismissed(storage?: SimpleStorageLike): boolean {
  try {
    const store = storage ?? globalThis.localStorage;
    return store?.getItem(ONBOARDING_DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

export function setOnboardingDismissed(
  dismissed: boolean,
  storage?: SimpleStorageLike,
): void {
  try {
    const store = storage ?? globalThis.localStorage;
    store?.setItem(ONBOARDING_DISMISSED_KEY, dismissed ? "1" : "0");
  } catch {
    // ignore storage limits
  }
}

/**
 * Turns a compact on-chain predicate into a clear plain-English question for
 * non-quant users.
 */
export function formatHumanMarketQuestion(
  spec: OracleMarketSpec | null,
  fallbackName: string,
): string {
  if (!spec) return fallbackName;
  const strikeStr = formatStrikeUsd(spec.asset, spec.strike);
  switch (spec.operator) {
    case ">":
      return `Will ${spec.asset} finish above ${strikeStr}?`;
    case ">=":
      return `Will ${spec.asset} finish at or above ${strikeStr}?`;
    case "<":
      return `Will ${spec.asset} finish below ${strikeStr}?`;
    case "<=":
      return `Will ${spec.asset} stay at or below ${strikeStr}?`;
  }
}

export interface OutcomeDirectionLabels {
  isBullishYes: boolean;
  yesAction: string;
  noAction: string;
  yesShort: string;
  noShort: string;
}

/**
 * Keeps YES/NO button direction faithful to `>`/`>=` vs `<`/`<=` predicates so
 * bearish caps (`SOL <= $75`) never mislabel YES as "UP".
 */
export function getOutcomeDirectionLabels(
  spec: OracleMarketSpec | null,
): OutcomeDirectionLabels {
  if (!spec) {
    return {
      isBullishYes: true,
      yesAction: "Bet YES",
      noAction: "Bet NO",
      yesShort: "YES",
      noShort: "NO",
    };
  }
  if (spec.operator === ">" || spec.operator === ">=") {
    return {
      isBullishYes: true,
      yesAction: "YES (Above)",
      noAction: "NO (Below)",
      yesShort: "Above",
      noShort: "Below",
    };
  }
  return {
    isBullishYes: false,
    yesAction: "YES (Below)",
    noAction: "NO (Above)",
    yesShort: "Below",
    noShort: "Above",
  };
}

export interface EstimatedSwapPreview {
  outTokens: number;
  feeUsdc: number;
  multiplier: number;
  roiPct: number;
}

/**
 * Computes exact `@pm-amm/sdk` curve payout (including 2% protocol fee) directly
 * from a loaded market view's live time-decayed reserves.
 */
export function estimateMarketBetPreview(
  market: PulseMarketView,
  direction: "usdcToYes" | "usdcToNo",
  betUsdc: number,
  nowSecs: number,
): EstimatedSwapPreview | null {
  if (!Number.isFinite(betUsdc) || betUsdc <= 0) return null;
  if (market.state.resolved || nowSecs >= market.endTs) return null;
  const unitScale = market.collateralMint === WSOL_MINT_STR ? 1_000_000_000 : 1_000_000;
  const amountMicro = Math.floor(betUsdc * unitScale);
  if (amountMicro <= 0) return null;

  const targetSecondsLeft = Math.max(market.endTs - nowSecs, 1);
  const liveLEff =
    market.lZero > 0 ? market.lZero * Math.sqrt(targetSecondsLeft) : market.state.lEff;
  if (liveLEff <= 0) return null;

  const scale = market.state.lEff > 0 ? liveLEff / market.state.lEff : 0;
  const liveState = {
    ...market.state,
    x: market.state.x * scale,
    y: market.state.y * scale,
    lEff: liveLEff,
    secondsLeft: Math.max(0, market.endTs - nowSecs),
    expired: nowSecs >= market.endTs,
  };

  let quote: SwapQuote;
  try {
    quote = quoteSwapFromState(liveState, direction, amountMicro);
  } catch {
    return null;
  }

  if (quote.out <= 0) return null;
  const outTokens = quote.out / unitScale;
  const multiplier = outTokens / betUsdc;
  const roiPct = ((outTokens - betUsdc) / betUsdc) * 100;
  return {
    outTokens,
    feeUsdc: quote.fee / unitScale,
    multiplier,
    roiPct,
  };
}

/**
 * Computes elapsed progress `[0, 100]` between `startTs` and `endTs` for card
 * countdown progress bars.
 */
export function computeMarketTimeProgressPct(
  startTs: number,
  endTs: number,
  nowSecs: number,
): number {
  const total = endTs - startTs;
  if (!Number.isFinite(total) || total <= 0) return nowSecs >= endTs ? 100 : 0;
  const elapsed = nowSecs - startTs;
  return Math.max(0, Math.min(100, (elapsed / total) * 100));
}

/**
 * Picks the best live oracle-backed market for the Hero Featured Quick-Bet card,
 * prioritizing canonical short-duration Pulse markets ending soonest (with >= 45s
 * remaining to trade).
 */
export function selectFeaturedMarket(
  markets: PulseMarketView[],
  nowSecs: number,
  expectedCollateralMint: string,
): PulseMarketView | null {
  const minPool = expectedCollateralMint === WSOL_MINT_STR ? 0.01 : 0.5;
  const candidates = markets.filter(
    (m) =>
      m.collateralMint === expectedCollateralMint &&
      !m.state.resolved &&
      m.endTs - nowSecs >= 45 &&
      m.poolValueUsdc >= minPool &&
      m.oracleSpec !== null,
  );
  if (candidates.length === 0) return null;

  const autoOracle = candidates.filter(
    (m) => m.isResolverAuthority || m.oracleSpec?.isCanonicalPulse,
  );
  const pool = autoOracle.length > 0 ? autoOracle : candidates;

  const ranked = [...pool].sort((a, b) => {
    const aPriority =
      (a.isResolverAuthority ? 0 : a.oracleSpec?.isCanonicalPulse ? 1 : 2) * 10 +
      (a.endTs - nowSecs <= 7200 ? 0 : 1);
    const bPriority =
      (b.isResolverAuthority ? 0 : b.oracleSpec?.isCanonicalPulse ? 1 : 2) * 10 +
      (b.endTs - nowSecs <= 7200 ? 0 : 1);
    if (aPriority !== bPriority) return aPriority - bPriority;
    return a.endTs - b.endTs;
  });

  return ranked[0] ?? null;
}

export interface CreatorLeaderboardRow {
  authority: string;
  livePools: number;
  resolvedPools: number;
  vaultCount: number;
  totalTvlUsdc: number;
}

export interface ProtocolTractionSummary {
  liveMarketsCount: number;
  totalMarketsCount: number;
  oracleMarketsCount: number;
  liveTvlUsdc: number;
  vaultCommittedUsdc: number;
  vaultsCount: number;
  uniqueCreatorsCount: number;
  resolvedCount: number;
  topTvlMarkets: PulseMarketView[];
  creatorLeaderboard: CreatorLeaderboardRow[];
}

export function computeProtocolTractionSummary(
  markets: PulseMarketView[],
  vaults: PulseVaultView[],
  resolutions: ResolutionProofView[],
  nowSecs: number,
): ProtocolTractionSummary {
  let liveMarketsCount = 0;
  let oracleMarketsCount = 0;
  let liveTvlUsdc = 0;
  let resolvedMarketsCount = 0;

  const creatorMap = new Map<string, CreatorLeaderboardRow>();
  const touchCreator = (auth: string): CreatorLeaderboardRow => {
    const existing = creatorMap.get(auth);
    if (existing) return existing;
    const row: CreatorLeaderboardRow = {
      authority: auth,
      livePools: 0,
      resolvedPools: 0,
      vaultCount: 0,
      totalTvlUsdc: 0,
    };
    creatorMap.set(auth, row);
    return row;
  };

  const liveMarkets: PulseMarketView[] = [];
  for (const m of markets) {
    if (m.oracleSpec) oracleMarketsCount++;
    const creator = touchCreator(m.authority);
    if (m.state.resolved) {
      resolvedMarketsCount++;
      creator.resolvedPools++;
    } else if (nowSecs < m.endTs) {
      liveMarketsCount++;
      liveTvlUsdc += m.poolValueUsdc || 0;
      creator.livePools++;
      creator.totalTvlUsdc += m.poolValueUsdc || 0;
      liveMarkets.push(m);
    }
  }

  let vaultCommittedUsdc = 0;
  for (const v of vaults) {
    vaultCommittedUsdc += v.state.yesTotalUsdc + v.state.noTotalUsdc;
    const creator = touchCreator(v.authority);
    creator.vaultCount++;
  }

  const topTvlMarkets = [...liveMarkets]
    .sort((a, b) => b.poolValueUsdc - a.poolValueUsdc)
    .slice(0, 5);

  const creatorLeaderboard = [...creatorMap.values()]
    .sort(
      (a, b) =>
        b.totalTvlUsdc - a.totalTvlUsdc ||
        b.livePools - a.livePools ||
        b.resolvedPools - a.resolvedPools,
    )
    .slice(0, 5);

  return {
    liveMarketsCount,
    totalMarketsCount: markets.length,
    oracleMarketsCount,
    liveTvlUsdc,
    vaultCommittedUsdc,
    vaultsCount: vaults.length,
    uniqueCreatorsCount: creatorMap.size,
    resolvedCount: Math.max(resolutions.length, resolvedMarketsCount),
    topTvlMarkets,
    creatorLeaderboard,
  };
}

export interface ShareToXParams {
  kind: "call" | "win";
  question: string;
  sideLabel: string;
  amountUsdc: string;
  payoutUsdc?: string;
  multiplier?: string;
  appUrl?: string;
}

/**
 * Builds an X (`twitter.com/intent/tweet`) URL to share calls or winnings and drive
 * organic user traction back to PredictPulse.
 */
export function buildShareToXUrl(params: ShareToXParams): string {
  const cleanUrl = params.appUrl?.trim();
  const includeUrl =
    Boolean(cleanUrl) &&
    !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?/i.test(cleanUrl ?? "");

  const lines: string[] = [];
  if (params.kind === "win") {
    lines.push(`Cashed out on PredictPulse! "${params.question}" settled ${params.sideLabel}.`);
    if (params.payoutUsdc) {
      lines.push(`Claimed: ${params.payoutUsdc} on Solana pm-AMM`);
    }
  } else {
    lines.push(
      `Just predicted ${params.sideLabel} on "${params.question}" (${params.amountUsdc}${params.payoutUsdc ? ` -> Est. ${params.payoutUsdc}` : ""}${params.multiplier ? ` • ${params.multiplier}` : ""})`,
    );
    lines.push("Powered by time-decaying pm-AMM + multi-oracle settlement.");
  }
  lines.push("@Predict_PM_AMM @JustSparkIdeas");

  const search = new URLSearchParams({
    text: lines.join("\n\n"),
  });
  if (includeUrl && cleanUrl) {
    search.set("url", cleanUrl);
  }
  return `https://twitter.com/intent/tweet?${search.toString()}`;
}

export type UiTheme = "dark" | "light";

export const UI_THEME_STORAGE_KEY = "predict_pulse_ui_theme";
export const CURSOR_FX_STORAGE_KEY = "predict_pulse_cursor_fx";
export const ONBOARDING_GATE_STORAGE_KEY = "predict_pulse_entered_v2";

export function getSavedUiTheme(storage?: SimpleStorageLike): UiTheme {
  try {
    const store = storage ?? globalThis.localStorage;
    const val = store?.getItem(UI_THEME_STORAGE_KEY);
    return val === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

export function setSavedUiTheme(theme: UiTheme, storage?: SimpleStorageLike): void {
  try {
    const store = storage ?? globalThis.localStorage;
    store?.setItem(UI_THEME_STORAGE_KEY, theme);
  } catch {
    // ignore storage limits
  }
}

export function getHasEnteredDashboard(storage?: SimpleStorageLike): boolean {
  try {
    const store = storage ?? globalThis.localStorage;
    return store?.getItem(ONBOARDING_GATE_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setHasEnteredDashboard(
  entered: boolean,
  storage?: SimpleStorageLike,
): void {
  try {
    const store = storage ?? globalThis.localStorage;
    store?.setItem(ONBOARDING_GATE_STORAGE_KEY, entered ? "1" : "0");
  } catch {
    // ignore storage limits
  }
}

export function getSavedCursorFx(storage?: SimpleStorageLike): boolean {
  try {
    const store = storage ?? globalThis.localStorage;
    return store?.getItem(CURSOR_FX_STORAGE_KEY) === "off" ? false : true;
  } catch {
    return true;
  }
}

export function setSavedCursorFx(enabled: boolean, storage?: SimpleStorageLike): void {
  try {
    const store = storage ?? globalThis.localStorage;
    store?.setItem(CURSOR_FX_STORAGE_KEY, enabled ? "on" : "off");
  } catch {
    // ignore storage limits
  }
}
