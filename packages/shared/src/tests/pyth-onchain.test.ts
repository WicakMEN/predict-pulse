import test from "node:test";
import assert from "node:assert/strict";
import { ORACLE_FEEDS } from "../oracle-feeds";
import { decodePythPriceUpdateV2 } from "../pyth-onchain";

function buildSyntheticPriceUpdateV2(params: {
  verTag: 0 | 1;
  feedHex: string;
  priceInt: bigint;
  confUint: bigint;
  exponent: number;
  publishTime: bigint;
  prevPublishTime: bigint;
  emaPriceInt: bigint;
  postedSlot: bigint;
}): Uint8Array {
  const buf = new Uint8Array(134);
  const view = new DataView(buf.buffer);
  buf[40] = params.verTag;
  let offset = params.verTag === 0 ? 42 : 41;

  const cleanHex = params.feedHex.replace(/^0x/, "");
  for (let i = 0; i < 32; i++) {
    buf[offset + i] = parseInt(cleanHex.slice(i * 2, i * 2 + 2), 16);
  }
  offset += 32;

  view.setBigInt64(offset, params.priceInt, true);
  offset += 8;
  view.setBigUint64(offset, params.confUint, true);
  offset += 8;
  view.setInt32(offset, params.exponent, true);
  offset += 4;
  view.setBigInt64(offset, params.publishTime, true);
  offset += 8;
  view.setBigInt64(offset, params.prevPublishTime, true);
  offset += 8;
  view.setBigInt64(offset, params.emaPriceInt, true);
  offset += 8;
  view.setBigUint64(offset, 100n, true);
  offset += 8;
  view.setBigUint64(offset, params.postedSlot, true);

  return buf;
}

test("decodePythPriceUpdateV2 decodes Full (tag=1) and Partial (tag=0) accounts accurately", () => {
  const rawFull = buildSyntheticPriceUpdateV2({
    verTag: 1,
    feedHex: ORACLE_FEEDS.SOL.pythFeedId,
    priceInt: 7058486191n,
    confUint: 1748938n,
    exponent: -8,
    publishTime: 1795878775n,
    prevPublishTime: 1795878774n,
    emaPriceInt: 7060000000n,
    postedSlot: 400123456n,
  });

  const decodedFull = decodePythPriceUpdateV2(
    rawFull,
    "SOL",
    ORACLE_FEEDS.SOL.pythSolanaAccount,
  );
  assert.equal(decodedFull.verificationLevel, "full");
  assert.equal(decodedFull.feedId, ORACLE_FEEDS.SOL.pythFeedId);
  assert.ok(Math.abs(decodedFull.price - 70.58486191) < 1e-8);
  assert.ok(Math.abs(decodedFull.conf - 0.01748938) < 1e-8);
  assert.equal(decodedFull.publishTime, 1795878775);
  assert.equal(decodedFull.postedSlot, 400123456);

  const rawPartial = buildSyntheticPriceUpdateV2({
    verTag: 0,
    feedHex: ORACLE_FEEDS.JUP.pythFeedId,
    priceInt: 23939750n,
    confUint: 20250n,
    exponent: -8,
    publishTime: 1795878755n,
    prevPublishTime: 1795878750n,
    emaPriceInt: 24000000n,
    postedSlot: 300111222n,
  });

  const decodedPartial = decodePythPriceUpdateV2(
    rawPartial,
    "JUP",
    ORACLE_FEEDS.JUP.pythSolanaAccount,
  );
  assert.equal(decodedPartial.verificationLevel, "partial");
  assert.ok(Math.abs(decodedPartial.price - 0.2393975) < 1e-8);
});

test("decodePythPriceUpdateV2 rejects short or invalid buffers", () => {
  assert.throws(() => decodePythPriceUpdateV2(new Uint8Array(64), "SOL", "x"));
  const badTag = new Uint8Array(134);
  badTag[40] = 9;
  assert.throws(() => decodePythPriceUpdateV2(badTag, "SOL", "x"));
});
