import test from "node:test";
import assert from "node:assert/strict";
import {
  computeDigitalOptionBps,
  evaluateOracleOutcome,
  formatPulseMarketName,
  formatStrikeUsd,
  parseOracleMarketName,
  roundStrikeForAsset,
} from "../oracle-spec";

test("formatPulseMarketName respects 64-byte on-chain limit and round-trips through parser", () => {
  const name = formatPulseMarketName({
    asset: "SOL",
    operator: ">=",
    strike: 70.5,
    durationSecs: 900,
    endTs: 1795879000,
  });
  assert.equal(name, "PULSE SOL >= $70.50 @ 15m [1795879000]");
  assert.ok(new TextEncoder().encode(name).length <= 64);

  const parsed = parseOracleMarketName(name, 1795879000);
  assert.ok(parsed);
  assert.equal(parsed.asset, "SOL");
  assert.equal(parsed.operator, ">=");
  assert.equal(parsed.strike, 70.5);
  assert.equal(parsed.windowLabel, "15m");
  assert.equal(parsed.targetEndTs, 1795879000);
  assert.equal(parsed.isCanonicalPulse, true);
});

test("parseOracleMarketName supports natural crypto price predicates and ignores unrelated markets", () => {
  const natural = parseOracleMarketName("SOL/USD >= $84.80 by 2026-11-11", 1794406552);
  assert.ok(natural);
  assert.equal(natural.asset, "SOL");
  assert.equal(natural.operator, ">=");
  assert.equal(natural.strike, 84.8);
  assert.equal(natural.isCanonicalPulse, false);

  const btc = parseOracleMarketName("Will BTC > $60,000?", 1795879999);
  assert.ok(btc);
  assert.equal(btc.asset, "BTC");
  assert.equal(btc.operator, ">");
  assert.equal(btc.strike, 60000);

  const compact = parseOracleMarketName("AC SOL>70.25 @1795880874", 1795880874);
  assert.ok(compact);
  assert.equal(compact.asset, "SOL");
  assert.equal(compact.operator, ">");
  assert.equal(compact.strike, 70.25);

  const kSuffix = parseOracleMarketName("BTC>=64k 11/17", 1794931200);
  assert.ok(kSuffix);
  assert.equal(kSuffix.asset, "BTC");
  assert.equal(kSuffix.operator, ">=");
  assert.equal(kSuffix.strike, 64000);

  const ethK = parseOracleMarketName("ETH > $2.5K", 1794931200);
  assert.ok(ethK);
  assert.equal(ethK.asset, "ETH");
  assert.equal(ethK.strike, 2500);

  const btcFractional = formatPulseMarketName({
    asset: "BTC",
    operator: ">=",
    strike: 59500.5,
    durationSecs: 900,
    endTs: 1795879000,
  });
  assert.equal(btcFractional, "PULSE BTC >= $59500.5 @ 15m [1795879000]");

  assert.equal(parseOracleMarketName("Grizzlies vs. Hornets", 1795478400), null);
  assert.equal(parseOracleMarketName("", 1795478400), null);
});

test("evaluateOracleOutcome evaluates all 4 comparison operators and boundary ties", () => {
  assert.equal(evaluateOracleOutcome({ operator: ">=", strike: 70 }, 70), "yes");
  assert.equal(evaluateOracleOutcome({ operator: ">", strike: 70 }, 70), "no");
  assert.equal(evaluateOracleOutcome({ operator: "<=", strike: 70 }, 70), "yes");
  assert.equal(evaluateOracleOutcome({ operator: "<", strike: 70 }, 70), "no");
  assert.throws(() => evaluateOracleOutcome({ operator: ">=", strike: 70 }, 0));
  assert.throws(() => evaluateOracleOutcome({ operator: ">=", strike: 70 }, Number.NaN));
});

test("computeDigitalOptionBps reflects moneyness and clamps to [100, 9900]", () => {
  const atm = computeDigitalOptionBps({
    spot: 70,
    strike: 70,
    operator: ">=",
    durationSecs: 900,
    annualVol: 0.75,
  });
  assert.ok(atm >= 4800 && atm <= 5200, `expected ATM near 5000, got ${atm}`);

  const deepItm = computeDigitalOptionBps({
    spot: 120,
    strike: 70,
    operator: ">=",
    durationSecs: 900,
    annualVol: 0.75,
  });
  assert.equal(deepItm, 9900);

  const deepOtm = computeDigitalOptionBps({
    spot: 30,
    strike: 70,
    operator: ">=",
    durationSecs: 900,
    annualVol: 0.75,
  });
  assert.equal(deepOtm, 100);

  const inverted = computeDigitalOptionBps({
    spot: 75,
    strike: 70,
    operator: "<=",
    durationSecs: 900,
    annualVol: 0.75,
  });
  assert.ok(inverted < 5000);
});

test("roundStrikeForAsset snaps strikes cleanly per asset tick size", () => {
  assert.equal(roundStrikeForAsset("SOL", 70.61), 70.5);
  assert.equal(roundStrikeForAsset("BTC", 59449), 59400);
  assert.equal(roundStrikeForAsset("JUP", 0.2393), 0.24);
});

test("parseOracleMarketName supports -USD and /USDC suffixes and formatStrikeUsd formats cleanly", () => {
  const dashUsd = parseOracleMarketName("SOL-USD >= $71.25", 1795879000);
  assert.ok(dashUsd);
  assert.equal(dashUsd.asset, "SOL");
  assert.equal(dashUsd.strike, 71.25);

  const usdcPair = parseOracleMarketName("JUP/USDC <= $0.245", 1795879000);
  assert.ok(usdcPair);
  assert.equal(usdcPair.asset, "JUP");
  assert.equal(usdcPair.operator, "<=");
  assert.equal(usdcPair.strike, 0.245);

  assert.equal(formatStrikeUsd("BTC", 60000), "$60,000");
  assert.equal(formatStrikeUsd("SOL", 70.5), "$70.50");
  assert.equal(formatStrikeUsd("JUP", 0.246), "$0.2460");

  assert.throws(() =>
    formatPulseMarketName({
      asset: "SOL",
      operator: ">=",
      strike: 1e-9,
      durationSecs: 900,
    }),
  );
});

test("parseOracleMarketName parses English comparators safely without false positives", () => {
  const solVault = parseOracleMarketName("Will SOL close above $322 on Nov 29, 2026?", 1796230472);
  assert.ok(solVault);
  assert.equal(solVault.asset, "SOL");
  assert.equal(solVault.operator, ">");
  assert.equal(solVault.strike, 322);

  const cgMarket = parseOracleMarketName(
    "SOL above $70 at 2026-11-30 12:00 UTC? (CoinGecko)",
    1796040002,
  );
  assert.ok(cgMarket);
  assert.equal(cgMarket.asset, "SOL");
  assert.equal(cgMarket.operator, ">");
  assert.equal(cgMarket.strike, 70);

  const btcK = parseOracleMarketName("Will BTC close above $100k on Dec 31, 2026?", 1798761599);
  assert.ok(btcK);
  assert.equal(btcK.asset, "BTC");
  assert.equal(btcK.operator, ">");
  assert.equal(btcK.strike, 100000);

  const ethBelow = parseOracleMarketName("PriceCall: ETH below 1800 @ 2026-11-25T03:50:09Z", 1795578609);
  assert.ok(ethBelow);
  assert.equal(ethBelow.asset, "ETH");
  assert.equal(ethBelow.operator, "<");
  assert.equal(ethBelow.strike, 1800);

  const atOrAbove = parseOracleMarketName("Will JUP trade at or above $0.25 by EOD?", 1796000000);
  assert.ok(atOrAbove);
  assert.equal(atOrAbove.asset, "JUP");
  assert.equal(atOrAbove.operator, ">=");
  assert.equal(atOrAbove.strike, 0.25);

  // Reject non-USD-spot phrases
  assert.equal(
    parseOracleMarketName("Will Solana chain fees be above $1.53B in November 2026?", 1796083195),
    null,
  );
  assert.equal(
    parseOracleMarketName("Will $JUP Clout be 34+ at 30 Nov 13:18 UTC?", 1796044680),
    null,
  );
  assert.equal(parseOracleMarketName("SOL above 5% today?", 1796044680), null);
});
