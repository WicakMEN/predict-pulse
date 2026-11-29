import test from "node:test";
import assert from "node:assert/strict";
import {
  DEVNET_USDC_MINT_STR,
  MAINNET_USDC_MINT_STR,
  PM_AMM_PROGRAM_ID_STR,
  decodeUtf8Bytes,
  maskRpcUrl,
  normalizeCluster,
  resolveClusterConfig,
  safeMarketDurationSecs,
} from "../config";

test("normalizeCluster handles devnet, mainnet, mainnet-beta, and whitespace", () => {
  assert.equal(normalizeCluster(undefined), "devnet");
  assert.equal(normalizeCluster(""), "devnet");
  assert.equal(normalizeCluster("DEVNET"), "devnet");
  assert.equal(normalizeCluster("mainnet"), "mainnet-beta");
  assert.equal(normalizeCluster("  mainnet-beta "), "mainnet-beta");
});

test("resolveClusterConfig switches defaults cleanly between devnet and mainnet-beta", () => {
  const dev = resolveClusterConfig();
  assert.equal(dev.cluster, "devnet");
  assert.equal(dev.isMainnet, false);
  assert.equal(dev.collateralSymbol, "mUSDC");
  assert.equal(dev.collateralMint.toBase58(), DEVNET_USDC_MINT_STR);
  assert.equal(dev.programId.toBase58(), PM_AMM_PROGRAM_ID_STR);

  const main = resolveClusterConfig({
    cluster: "mainnet-beta",
    rpcUrl: "https://rpc.orbitflare.com/?api-key=secret-key-123",
  });
  assert.equal(main.cluster, "mainnet-beta");
  assert.equal(main.isMainnet, true);
  assert.equal(main.collateralSymbol, "USDC");
  assert.equal(main.collateralMint.toBase58(), MAINNET_USDC_MINT_STR);
  assert.equal(main.rpcUrl, "https://rpc.orbitflare.com/?api-key=secret-key-123");
});

test("maskRpcUrl redacts query API keys and long path tokens", () => {
  assert.equal(
    maskRpcUrl("https://rpc.orbitflare.com/?api-key=my-secret-token"),
    "https://rpc.orbitflare.com?***",
  );
  assert.equal(
    maskRpcUrl("https://devnet.helius-rpc.com/v0/abcdefghijklmnopqrstuvwxyz123456"),
    "https://devnet.helius-rpc.com/v0/***",
  );
  assert.equal(
    maskRpcUrl("https://api.devnet.solana.com"),
    "https://api.devnet.solana.com",
  );
  assert.equal(maskRpcUrl("not-a-valid-url"), "custom-rpc");
});

test("decodeUtf8Bytes trims trailing null padding and whitespace", () => {
  const bytes = new Array<number>(64).fill(0);
  const encoded = new TextEncoder().encode("PULSE SOL >= $70.50 @ 15m ");
  for (let i = 0; i < encoded.length; i++) bytes[i] = encoded[i];
  assert.equal(decodeUtf8Bytes(bytes), "PULSE SOL >= $70.50 @ 15m");
});

test("safeMarketDurationSecs buffers near-minimum durations against clock drift", () => {
  assert.equal(safeMarketDurationSecs(300), 325);
  assert.equal(safeMarketDurationSecs(310), 325);
  assert.equal(safeMarketDurationSecs(900), 900);
});
