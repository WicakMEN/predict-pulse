import test from "node:test";
import assert from "node:assert/strict";
import { computeMedian, computeOracleConsensus } from "../oracle-consensus";

test("computeMedian handles empty, odd, and even arrays", () => {
  assert.equal(computeMedian([]), 0);
  assert.equal(computeMedian([70.6, 70.4, 70.5]), 70.5);
  assert.equal(computeMedian([70.6, 70.4, 70.5, 70.7]), 70.55);
});

test("computeOracleConsensus filters stale feeds and achieves quorum on fresh sources", () => {
  const now = 1795879000;
  const result = computeOracleConsensus({
    symbol: "BTC",
    now,
    maxAgeSecs: 300,
    minSources: 2,
    maxSpreadPct: 3.0,
    quotes: [
      { source: "pyth-onchain-devnet", price: 61601, timestamp: now - 112000 },
      { source: "jupiter-v3", price: 59453, timestamp: now - 2 },
      { source: "defillama", price: 59318, timestamp: now - 10 },
      { source: "coingecko", price: 59315, timestamp: now - 15 },
    ],
  });

  assert.equal(result.quorumMet, true);
  assert.equal(result.staleSources.length, 1);
  assert.equal(result.staleSources[0].source, "pyth-onchain-devnet");
  assert.equal(result.activeSources.length, 3);
  assert.equal(result.consensusPrice, 59318);
  assert.ok(result.spreadPct < 0.5);
  assert.ok(result.proofHash.startsWith("0x"));
});

test("computeOracleConsensus refuses quorum on high source divergence or insufficient fresh feeds", () => {
  const now = 1795879000;

  const diverged = computeOracleConsensus({
    symbol: "SOL",
    now,
    maxAgeSecs: 300,
    minSources: 2,
    maxSpreadPct: 2.0,
    quotes: [
      { source: "jupiter-v3", price: 70.5, timestamp: now - 1 },
      { source: "coingecko", price: 78.0, timestamp: now - 1 },
    ],
  });
  assert.equal(diverged.quorumMet, false);
  assert.equal(diverged.disagreement, true);
  assert.match(diverged.reason ?? "", /spread/i);

  const single = computeOracleConsensus({
    symbol: "ETH",
    now,
    maxAgeSecs: 300,
    minSources: 2,
    quotes: [
      { source: "jupiter-v3", price: 1647, timestamp: now - 5 },
      { source: "pyth-onchain-devnet", price: 1820, timestamp: now - 50000 },
      { source: "defillama", price: -5, timestamp: now - 5 },
      { source: "coingecko", price: 1650, timestamp: 0 },
    ],
  });
  assert.equal(single.quorumMet, false);
  assert.equal(single.activeSources.length, 1);
  assert.equal(single.failedSources.length, 2);

  const futureTs = computeOracleConsensus({
    symbol: "SOL",
    now,
    maxAgeSecs: 300,
    minSources: 2,
    quotes: [
      { source: "jupiter-v3", price: 71.5, timestamp: now + 900 },
      { source: "defillama", price: 71.5, timestamp: now - 5 },
      { source: "coingecko", price: 71.5, timestamp: now + 10 },
    ],
  });
  assert.equal(futureTs.quorumMet, true);
  assert.equal(futureTs.activeSources.length, 2);
  assert.equal(futureTs.failedSources.length, 1);
  assert.match(futureTs.failedSources[0].reason, /future/i);
});
