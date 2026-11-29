import test from "node:test";
import assert from "node:assert/strict";
import { BN } from "@anchor-lang/core";
import { PublicKey } from "@solana/web3.js";
import type { CommitmentVaultAccount, MarketAccount } from "@pm-amm/sdk";
import { marketState, minOutput, parseMicroUnits, quoteSwap } from "../pm-amm-helpers";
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
