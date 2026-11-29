import test from "node:test";
import assert from "node:assert/strict";
import { BN } from "@anchor-lang/core";
import { PublicKey } from "@solana/web3.js";
import type { CommitmentVaultAccount, MarketAccount } from "@pm-amm/sdk";
import {
  computeLpValueSummary,
  marketState,
  minOutput,
  parseMicroUnits,
  quoteSwap,
  selectOracleScopedMarkets,
} from "../pm-amm-helpers";
import { deriveVaultTiming, vaultState } from "../vault-helpers";

function toQ64(val: number): BN {
  const scaled = BigInt(Math.round(val * 1_000_000)) * (1n << 48n) / 1_000_000n;
  return new BN(scaled.toString());
}

function makeMockMarket(overrides: Partial<MarketAccount> = {}): MarketAccount {
  const now = 1795879000;
  // Seeded at 50/50 with L0 = 100000 micro-units/sqrt(s), reserves ~ 50_000_000 (50 USDC)
  const lZero = 500_000;
  const lEff = lZero * Math.sqrt(900); // 15_000_000
  // At u=0, x = y = L * phi(0)
  const reserve = lEff * (1 / Math.sqrt(2 * Math.PI));
  return {
    authority: PublicKey.default,
    marketId: new BN(1),
    collateralMint: PublicKey.default,
    yesMint: PublicKey.default,
    noMint: PublicKey.default,
    vault: PublicKey.default,
    startTs: new BN(now - 60),
    endTs: new BN(now + 900),
    lZero: toQ64(lZero),
    reserveYes: toQ64(reserve),
    reserveNo: toQ64(reserve),
    lastAccrualTs: new BN(now),
    cumYesPerShare: new BN(0),
    cumNoPerShare: new BN(0),
    totalYesDistributed: new BN(0),
    totalNoDistributed: new BN(0),
    totalLpShares: toQ64(50_000_000),
    resolved: false,
    winningSide: 0,
    bump: 255,
    name: Array.from(new TextEncoder().encode("PULSE SOL >= $70.50 @ 15m")),
    initialPriceBps: 5000,
    group: PublicKey.default,
    unclaimedExcessYes: new BN(0),
    unclaimedExcessNo: new BN(0),
    ...overrides,
  };
}

test("marketState and quoteSwap compute valid quotes in all 6 directions", () => {
  const now = 1795879000;
  const m = makeMockMarket();
  const s = marketState(m, now);
  assert.ok(Math.abs(s.price - 0.5) < 1e-4);
  assert.equal(s.secondsLeft, 900);
  assert.equal(s.expired, false);

  const buyYes = quoteSwap(m, "usdcToYes", 5_000_000, now);
  assert.equal(buyYes.fee, 100_000); // 2% of 5_000_000
  assert.ok(buyYes.out > 5_000_000, "buying 50% YES with 5 USDC yields > 5 YES tokens");
  assert.equal(minOutput(buyYes, 100), Math.floor(buyYes.out * 0.99));

  const buyNo = quoteSwap(m, "usdcToNo", 5_000_000, now);
  assert.equal(buyNo.fee, 100_000);
  assert.ok(Math.abs(buyNo.out - buyYes.out) <= 5);

  const sellYes = quoteSwap(m, "yesToUsdc", 5_000_000, now);
  assert.ok(sellYes.fee > 0);
  assert.ok(sellYes.out > 0 && sellYes.out < 5_000_000);

  const sellNo = quoteSwap(m, "noToUsdc", 5_000_000, now);
  assert.ok(sellNo.fee > 0);
  assert.ok(sellNo.out > 0 && sellNo.out < 5_000_000);

  const yesToNo = quoteSwap(m, "yesToNo", 2_000_000, now);
  assert.equal(yesToNo.fee, 0, "YES<->NO swap is fee-free");
  assert.ok(yesToNo.out > 0);

  const noToYes = quoteSwap(m, "noToYes", 2_000_000, now);
  assert.equal(noToYes.fee, 0);
  assert.ok(noToYes.out > 0);
});

test("quoteSwap throws for expired or resolved markets", () => {
  const now = 1795879000;
  const expired = makeMockMarket({ endTs: new BN(now - 1) });
  assert.throws(() => quoteSwap(expired, "usdcToYes", 1_000_000, now));

  const resolved = makeMockMarket({ resolved: true, winningSide: 1 });
  assert.throws(() => quoteSwap(resolved, "usdcToYes", 1_000_000, now));
  assert.equal(marketState(resolved, now).price, 1);
});

test("vaultState derives committing, ready_to_launch, refundable, and launched phases", () => {
  const base: CommitmentVaultAccount = {
    authority: PublicKey.default,
    vaultId: new BN(1),
    collateralMint: PublicKey.default,
    name: [],
    commitEndTs: new BN(1000),
    marketEndTs: new BN(2000),
    yesTotal: new BN(30_000_000),
    noTotal: new BN(20_000_000),
    commitCount: 2,
    minTotal: new BN(50_000_000),
    launched: false,
    winningPriceBps: 0,
    market: PublicKey.default,
    lpPosition: PublicKey.default,
    bump: 255,
  };

  assert.equal(vaultState(base, 900).phase, "committing");
  const ready = vaultState(base, 1005);
  assert.equal(ready.phase, "ready_to_launch");
  assert.equal(ready.canLaunch, true);
  assert.equal(ready.impliedPriceBps, 6000);

  const underMin = vaultState({ ...base, yesTotal: new BN(10_000_000) }, 1005);
  assert.equal(underMin.phase, "refundable");
  assert.equal(underMin.canRefund, true);

  const launched = vaultState({ ...base, launched: true, winningPriceBps: 6000 }, 1100);
  assert.equal(launched.phase, "launched");

  const transitioned = deriveVaultTiming(
    {
      commitEndTs: 1000,
      marketEndTs: 2000,
      launched: false,
      totalUsdc: 50,
      minTotalUsdc: 50,
    },
    1001,
  );
  assert.equal(transitioned.commitEnded, true);
  assert.equal(transitioned.canLaunch, true);
  assert.equal(transitioned.phase, "ready_to_launch");

  const windowClosed = deriveVaultTiming(
    {
      commitEndTs: 1000,
      marketEndTs: 2000,
      launched: false,
      totalUsdc: 50,
      minTotalUsdc: 50,
    },
    1700, // now + 300 === marketEndTs => refund opens
  );
  assert.equal(windowClosed.canLaunch, false);
  assert.equal(windowClosed.canRefund, true);
  assert.equal(windowClosed.phase, "refundable");
});

test("parseMicroUnits avoids IEEE-754 float drift on 6-decimal inputs", () => {
  assert.equal(parseMicroUnits("0.57"), 570_000);
  assert.equal(parseMicroUnits("19.99"), 19_990_000);
  assert.equal(parseMicroUnits("9.130381"), 9_130_381);
  assert.equal(parseMicroUnits("5.123456789"), 5_123_456);
  assert.equal(parseMicroUnits("10"), 10_000_000);
  assert.equal(parseMicroUnits("0"), 0);
  assert.equal(parseMicroUnits("-5"), 0);
  assert.equal(parseMicroUnits("abc"), 0);
});

test("computeLpValueSummary includes entry surplus and avoids bogus post-resolution poolValue", () => {
  // Mirrors real resolved devnet LP position (cumY=0.2487912654, shares=150M, excessYes=112.681310, winningSide=YES)
  const resolved = computeLpValueSummary({
    lpSharesNum: 150_000_000,
    totalLpSharesNum: 150_000_000,
    depositedUsdc: 150,
    price: 1,
    lEff: 2_385_974,
    cumYesPerShare: 0.24879126542420238,
    cumNoPerShare: 1,
    yesCheckpoint: 0,
    noCheckpoint: 0,
    excessYesUsdc: 112.68131,
    excessNoUsdc: 0,
    walletYesRaw: 0,
    walletNoRaw: 0,
    reserveYesRaw: 0,
    reserveNoRaw: 0,
    resolved: true,
    winner: "yes",
  });
  assert.ok(Math.abs(resolved.pendingResYesUsdc - 150) < 0.001);
  assert.ok(Math.abs(resolved.pendingResNoUsdc - 150) < 0.001);
  assert.ok(Math.abs(resolved.estTotalValueUsdc - 150) < 0.001);
  assert.equal(resolved.poolSharePct, 100);

  // Active imbalanced market with entry surplus adds excessYes * P + excessNo * (1 - P)
  const active = computeLpValueSummary({
    lpSharesNum: 50_000_000,
    totalLpSharesNum: 50_000_000,
    depositedUsdc: 50,
    price: 0.7,
    lEff: 10_000_000,
    cumYesPerShare: 0,
    cumNoPerShare: 0,
    yesCheckpoint: 0,
    noCheckpoint: 0,
    excessYesUsdc: 10,
    excessNoUsdc: 0,
    walletYesRaw: 0,
    walletNoRaw: 0,
    reserveYesRaw: 5_000_000,
    reserveNoRaw: 10_000_000,
    resolved: false,
    winner: null,
  });
  assert.ok(active.estTotalValueUsdc > 7); // poolValue(0.7, 10M)/1e6 + 10*0.7 = ~3.48 + 7 = ~10.48
  assert.equal(active.pendingResYesUsdc, 10);
});

test("selectOracleScopedMarkets excludes foreign collateral mints and caps settled external markets", () => {
  const mMint = "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ";
  const foreignMint = "6TaWDRZu1fFsTGwDQbh1bJv11SRXcRh8iJWWw2sakoLH";
  const items = [
    {
      id: "live-ext",
      collateralMint: mMint,
      isResolverAuthority: false,
      endTs: 2000,
      state: { resolved: false, expired: false },
      oracleSpec: { isCanonicalPulse: false },
    },
    {
      id: "foreign-oracle",
      collateralMint: foreignMint,
      isResolverAuthority: false,
      endTs: 2000,
      state: { resolved: false, expired: false },
      oracleSpec: { isCanonicalPulse: false },
    },
    {
      id: "settled-ext",
      collateralMint: mMint,
      isResolverAuthority: false,
      endTs: 1500,
      state: { resolved: true, expired: true },
      oracleSpec: { isCanonicalPulse: false },
    },
    {
      id: "abandoned-ext",
      collateralMint: mMint,
      isResolverAuthority: false,
      endTs: 1400,
      state: { resolved: false, expired: true },
      oracleSpec: { isCanonicalPulse: false },
    },
    {
      id: "canonical-pending",
      collateralMint: mMint,
      isResolverAuthority: false,
      endTs: 1600,
      state: { resolved: false, expired: true },
      oracleSpec: { isCanonicalPulse: true },
    },
  ];
  const scoped = selectOracleScopedMarkets(items, mMint, false).map((x) => x.id);
  assert.deepEqual(scoped, ["live-ext", "canonical-pending", "settled-ext"]);

  const all = selectOracleScopedMarkets(items, mMint, true).map((x) => x.id);
  assert.equal(all.length, 5);
});

test("quoteSwapFromState matches quoteSwap on live market states", async () => {
  const { quoteSwap, quoteSwapFromState, marketState } = await import("../pm-amm-helpers.js");
  const { PublicKey } = await import("@solana/web3.js");
  const anchorPkg = await import("@anchor-lang/core");
  const BN = anchorPkg.BN ?? anchorPkg.default?.BN;
  const now = 1_795_000_000;
  const toQ64 = (val: number) =>
    new BN(((BigInt(Math.round(val * 1_000_000)) * (1n << 48n)) / 1_000_000n).toString());
  const lZero = 500_000;
  const lEff = lZero * Math.sqrt(900);
  const reserve = lEff * (1 / Math.sqrt(2 * Math.PI));
  const mockMarket = {
    authority: PublicKey.default,
    marketId: new BN(7),
    collateralMint: PublicKey.default,
    yesMint: PublicKey.default,
    noMint: PublicKey.default,
    vault: PublicKey.default,
    startTs: new BN(now),
    endTs: new BN(now + 900),
    lZero: toQ64(lZero),
    reserveYes: toQ64(reserve),
    reserveNo: toQ64(reserve),
    lastAccrualTs: new BN(now),
    cumYesPerShare: new BN(0),
    cumNoPerShare: new BN(0),
    totalYesDistributed: new BN(0),
    totalNoDistributed: new BN(0),
    totalLpShares: toQ64(50_000_000),
    resolved: false,
    winningSide: 0,
    bump: 255,
    name: new Array<number>(64).fill(0),
    initialPriceBps: 5000,
    group: PublicKey.default,
    unclaimedExcessYes: new BN(0),
    unclaimedExcessNo: new BN(0),
  };

  const state = marketState(mockMarket, now);
  const q1 = quoteSwap(mockMarket, "usdcToYes", 5_000_000, now);
  const q2 = quoteSwapFromState(state, "usdcToYes", 5_000_000);
  assert.equal(q2.out, q1.out);
  assert.equal(q2.fee, q1.fee);
});

test("extractAnchorErrorMessage recovers real Anchor error from SendTransactionError logs", async () => {
  const { extractAnchorErrorMessage } = await import("../pm-amm-helpers.js");
  const syntheticErr = Object.assign(new Error("Unknown action 'undefined'"), {
    transactionLogs: [
      "Program GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y invoke [1]",
      "Program log: AnchorError thrown in programs/pm_amm/src/instructions/initialize_market.rs:117. Error Code: InvalidDuration. Error Number: 6012. Error Message: Invalid duration.",
    ],
  });
  const msg = extractAnchorErrorMessage(syntheticErr);
  assert.equal(msg, "InvalidDuration (#6012): Invalid duration.");
});
