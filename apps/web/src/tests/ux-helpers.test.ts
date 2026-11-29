import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import type { MarketAccount } from "@pm-amm/sdk";
import type * as SharedMod from "@predict-pulse/shared";
import type * as MarketClientMod from "../lib/market-client";
import type * as UxMod from "../lib/ux-helpers";
import type * as SparklineMod from "../lib/sparkline-math";

const req = createRequire(import.meta.url);
const { BN } = req("@anchor-lang/core") as {
  BN: new (val: string | number) => MarketAccount["marketId"];
};
const { Keypair, PublicKey } = req("@solana/web3.js") as typeof import("@solana/web3.js");
const {
  DEVNET_USDC_MINT_STR,
  parseOracleMarketName,
  resolveClusterConfig,
} = req("@predict-pulse/shared") as typeof SharedMod;
const { buildMarketViewFromAccount } = req("../lib/market-client.ts") as typeof MarketClientMod;
const {
  buildShareToXUrl,
  computeMarketTimeProgressPct,
  computeProtocolTractionSummary,
  estimateMarketBetPreview,
  formatHumanMarketQuestion,
  getOutcomeDirectionLabels,
  getSavedUiMode,
  selectFeaturedMarket,
  setSavedUiMode,
} = req("../lib/ux-helpers.ts") as typeof UxMod;
const { buildSparklineGeometry } = req("../lib/sparkline-math.ts") as typeof SparklineMod;

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

function makeMockMarketView(opts: {
  name: string;
  startTs: number;
  endTs: number;
  lZero?: number;
  resolved?: boolean;
  collateralMint?: string;
  authority?: string;
}) {
  const clusterCfg = resolveClusterConfig({ cluster: "devnet" });
  const now = Math.floor(Date.now() / 1000);
  const toQ64 = (val: number) =>
    new BN(((BigInt(Math.round(val * 1_000_000)) * (1n << 48n)) / 1_000_000n).toString());
  const lZero = opts.lZero ?? 500_000;
  const lEff = lZero * Math.sqrt(Math.max(opts.endTs - now, 1));
  const reserve = lEff * (1 / Math.sqrt(2 * Math.PI));
  const nameBytes = new Array<number>(64).fill(0);
  new TextEncoder().encode(opts.name).forEach((b, i) => {
    if (i < 64) nameBytes[i] = b;
  });

  const acc: MarketAccount = {
    authority: opts.authority ? new PublicKey(opts.authority) : Keypair.generate().publicKey,
    marketId: new BN(101),
    collateralMint: new PublicKey(opts.collateralMint ?? DEVNET_USDC_MINT_STR),
    yesMint: PublicKey.default,
    noMint: PublicKey.default,
    vault: PublicKey.default,
    startTs: new BN(opts.startTs),
    endTs: new BN(opts.endTs),
    lZero: toQ64(lZero),
    reserveYes: toQ64(reserve),
    reserveNo: toQ64(reserve),
    lastAccrualTs: new BN(now),
    cumYesPerShare: new BN(0),
    cumNoPerShare: new BN(0),
    totalYesDistributed: new BN(0),
    totalNoDistributed: new BN(0),
    totalLpShares: toQ64(50_000_000),
    resolved: Boolean(opts.resolved),
    winningSide: opts.resolved ? 1 : 0,
    bump: 255,
    name: nameBytes,
    initialPriceBps: 5000,
    group: PublicKey.default,
    unclaimedExcessYes: new BN(0),
    unclaimedExcessNo: new BN(0),
  };

  return buildMarketViewFromAccount(
    Keypair.generate().publicKey,
    acc,
    null,
    clusterCfg,
  );
}

test("formatHumanMarketQuestion and getOutcomeDirectionLabels respect operator polarity", () => {
  const endTs = Math.floor(Date.now() / 1000) + 900;
  const specUp = parseOracleMarketName(`PULSE SOL >= $72.50 @ 15m [${endTs}]`, endTs);
  assert.equal(formatHumanMarketQuestion(specUp, "fallback"), "Will SOL finish at or above $72.50?");
  assert.deepEqual(getOutcomeDirectionLabels(specUp), {
    isBullishYes: true,
    yesAction: "YES (Above)",
    noAction: "NO (Below)",
    yesShort: "Above",
    noShort: "Below",
  });

  const specDown = parseOracleMarketName("SOL <= $70.00", endTs);
  assert.equal(formatHumanMarketQuestion(specDown, "fallback"), "Will SOL stay at or below $70.00?");
  const downLabels = getOutcomeDirectionLabels(specDown);
  assert.equal(downLabels.isBullishYes, false);
  assert.equal(downLabels.yesAction, "YES (Below)");
  assert.equal(downLabels.noAction, "NO (Above)");
});

test("selectFeaturedMarket prioritizes short canonical live Pulse markets matching collateral mint", () => {
  const now = Math.floor(Date.now() / 1000);
  const foreignMint = Keypair.generate().publicKey.toBase58();
  const markets = [
    makeMockMarketView({
      name: "Will BTC close above $100k?",
      startTs: now - 300,
      endTs: now + 86_400,
    }),
    makeMockMarketView({
      name: `PULSE SOL >= $70.00 @ 15m [${now + 600}]`,
      startTs: now - 300,
      endTs: now + 600,
      collateralMint: foreignMint,
    }),
    makeMockMarketView({
      name: `PULSE ETH >= $1700 @ 15m [${now + 700}]`,
      startTs: now - 200,
      endTs: now + 700,
    }),
    makeMockMarketView({
      name: `PULSE SOL >= $72.00 @ 5m [${now + 30}]`,
      startTs: now - 270,
      endTs: now + 30,
    }),
  ];

  const featured = selectFeaturedMarket(markets, now, DEVNET_USDC_MINT_STR);
  assert.ok(featured);
  assert.ok(featured.name.startsWith("PULSE ETH"));
});

test("estimateMarketBetPreview computes accurate pm-AMM curve payout and multiplier", () => {
  const now = Math.floor(Date.now() / 1000);
  const market = makeMockMarketView({
    name: `PULSE SOL >= $72.00 @ 15m [${now + 900}]`,
    startTs: now,
    endTs: now + 900,
    lZero: 800_000,
  });

  const preview = estimateMarketBetPreview(market, "usdcToYes", 5, now);
  assert.ok(preview);
  assert.ok(preview.outTokens > 5);
  assert.ok(preview.multiplier > 1.2 && preview.multiplier < 2.2);
  assert.equal(Number(preview.feeUsdc.toFixed(2)), 0.1);
});

test("computeProtocolTractionSummary aggregates unique builders, TVL, and top markets cleanly", () => {
  const now = Math.floor(Date.now() / 1000);
  const authA = Keypair.generate().publicKey.toBase58();
  const authB = Keypair.generate().publicKey.toBase58();
  const markets = [
    makeMockMarketView({
      name: `PULSE SOL >= $72.00 @ 15m [${now + 900}]`,
      startTs: now,
      endTs: now + 900,
      lZero: 900_000,
      authority: authA,
    }),
    makeMockMarketView({
      name: `PULSE ETH >= $1700 @ 15m [${now + 900}]`,
      startTs: now,
      endTs: now + 900,
      lZero: 400_000,
      authority: authB,
    }),
    makeMockMarketView({
      name: `PULSE BTC >= $60000 @ 15m [${now - 100}]`,
      startTs: now - 1000,
      endTs: now - 100,
      resolved: true,
      authority: authA,
    }),
  ];

  const summary = computeProtocolTractionSummary(markets, [], [], now);
  assert.equal(summary.liveMarketsCount, 2);
  assert.equal(summary.uniqueCreatorsCount, 2);
  assert.equal(summary.resolvedCount, 1);
  assert.equal(summary.topTvlMarkets[0].authority, authA);
  assert.equal(summary.creatorLeaderboard[0].authority, authA);
});

test("buildShareToXUrl and UI mode helpers sanitize localhost URLs and persist preference", () => {
  const store = new MemoryStorage();
  assert.equal(getSavedUiMode(store), "simple");
  setSavedUiMode("pro", store);
  assert.equal(getSavedUiMode(store), "pro");

  const localIntent = buildShareToXUrl({
    kind: "call",
    question: "Will SOL finish above $72.00?",
    sideLabel: "YES (Above)",
    amountUsdc: "5.00 mUSDC",
    payoutUsdc: "9.10 mUSDC",
    multiplier: "1.82x",
    appUrl: "http://localhost:5173",
  });
  assert.ok(localIntent.includes("twitter.com/intent/tweet"));
  assert.ok(!localIntent.includes("localhost"));

  const prodIntent = buildShareToXUrl({
    kind: "win",
    question: "Will SOL finish above $72.00?",
    sideLabel: "YES",
    amountUsdc: "9.10 YES",
    payoutUsdc: "9.10 mUSDC",
    appUrl: "https://predictpulse.vercel.app",
  });
  assert.ok(prodIntent.includes("predictpulse.vercel.app"));
  assert.equal(computeMarketTimeProgressPct(100, 200, 150), 50);
});

test("buildSparklineGeometry produces finite SVG path bounds across flat and trending series", () => {
  const flat = buildSparklineGeometry([59000, 59000], 59000, 320, 80);
  assert.ok(flat.linePath.startsWith("M0,"));
  assert.ok(flat.areaPath.endsWith("L0,80 Z"));
  assert.equal(flat.lastX, 320);
  assert.ok(flat.strikeY > 0 && flat.strikeY < 80);
  assert.ok(flat.maxVal > flat.minVal);

  const trending = buildSparklineGeometry([68, 70, 72.5, 75], 71, 320, 80);
  assert.ok(trending.lastY < trending.strikeY, "spot above strike should sit higher (smaller SVG y)");
});
