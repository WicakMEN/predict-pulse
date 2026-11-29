import { Connection, PublicKey } from "@solana/web3.js";
import { ORACLE_ASSET_LIST, type OracleFeedConfig, type PulseAssetSymbol } from "./oracle-feeds";

export interface PythOnChainQuote {
  symbol: PulseAssetSymbol;
  account: string;
  feedId: string;
  price: number;
  conf: number;
  exponent: number;
  publishTime: number;
  prevPublishTime: number;
  emaPrice: number;
  postedSlot: number;
  verificationLevel: "full" | "partial";
}

const MIN_PRICE_UPDATE_V2_BYTES = 134;

/**
 * Decodes a Pyth Solana Receiver `PriceUpdateV2` account buffer (zero external dependencies).
 * Layout:
 *  - [0..8)   Anchor discriminator
 *  - [8..40)  writeAuthority (Pubkey)
 *  - [40..]   VerificationLevel enum (0 = Partial(u8), 1 = Full)
 *  - +32      feedId ([u8; 32])
 *  - +8       price (i64 LE)
 *  - +8       conf (u64 LE)
 *  - +4       exponent (i32 LE)
 *  - +8       publishTime (i64 LE)
 *  - +8       prevPublishTime (i64 LE)
 *  - +8       emaPrice (i64 LE)
 *  - +8       emaConf (u64 LE)
 *  - +8       postedSlot (u64 LE)
 */
export function decodePythPriceUpdateV2(
  data: Uint8Array,
  symbol: PulseAssetSymbol,
  account: string,
): PythOnChainQuote {
  if (data.length < MIN_PRICE_UPDATE_V2_BYTES) {
    throw new Error(
      `Invalid PriceUpdateV2 account length (${data.length} bytes < ${MIN_PRICE_UPDATE_V2_BYTES})`,
    );
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const verTag = data[40];
  let offset = verTag === 0 ? 42 : 41;
  if (verTag !== 0 && verTag !== 1) {
    throw new Error(`Unsupported Pyth verification level tag: ${verTag}`);
  }
  if (data.length < offset + 32 + 8 + 8 + 4 + 8 + 8 + 8 + 8 + 8) {
    throw new Error(`Truncated PriceUpdateV2 buffer (${data.length} bytes)`);
  }

  let feedHex = "0x";
  for (let i = 0; i < 32; i++) {
    feedHex += data[offset + i].toString(16).padStart(2, "0");
  }
  offset += 32;

  const rawPrice = view.getBigInt64(offset, true);
  offset += 8;
  const rawConf = view.getBigUint64(offset, true);
  offset += 8;
  const exponent = view.getInt32(offset, true);
  offset += 4;
  const publishTime = Number(view.getBigInt64(offset, true));
  offset += 8;
  const prevPublishTime = Number(view.getBigInt64(offset, true));
  offset += 8;
  const rawEmaPrice = view.getBigInt64(offset, true);
  offset += 8;
  offset += 8; // emaConf
  const postedSlot = Number(view.getBigUint64(offset, true));

  const scale = Math.pow(10, exponent);
  return {
    symbol,
    account,
    feedId: feedHex,
    price: Number(rawPrice) * scale,
    conf: Number(rawConf) * scale,
    exponent,
    publishTime,
    prevPublishTime,
    emaPrice: Number(rawEmaPrice) * scale,
    postedSlot,
    verificationLevel: verTag === 1 ? "full" : "partial",
  };
}

/**
 * Fetches Pyth on-chain PriceUpdateV2 accounts in ONE batched getMultipleAccountsInfo RPC call.
 * Browser & Node safe (uses DataView rather than Node-only Buffer.readBigInt64LE).
 */
export async function fetchPythOnChainQuotes(
  connection: Connection,
  feeds: OracleFeedConfig[] = ORACLE_ASSET_LIST,
): Promise<Partial<Record<PulseAssetSymbol, PythOnChainQuote>>> {
  const pubkeys = feeds.map((f) => new PublicKey(f.pythSolanaAccount));
  const accounts = await connection.getMultipleAccountsInfo(pubkeys, "confirmed");
  const result: Partial<Record<PulseAssetSymbol, PythOnChainQuote>> = {};

  for (let i = 0; i < feeds.length; i++) {
    const acc = accounts[i];
    const feed = feeds[i];
    if (!acc || !acc.data || acc.data.length < MIN_PRICE_UPDATE_V2_BYTES) continue;
    try {
      const parsed = decodePythPriceUpdateV2(acc.data, feed.symbol, feed.pythSolanaAccount);
      // Verify feedId matches expected Pyth feed to guard against account mismatch
      if (parsed.feedId.toLowerCase() === feed.pythFeedId.toLowerCase()) {
        result[feed.symbol] = parsed;
      }
    } catch {
      // Skip malformed accounts gracefully
    }
  }
  return result;
}
