export type PulseAssetSymbol = "SOL" | "BTC" | "ETH" | "JUP";

export interface OracleFeedConfig {
  symbol: PulseAssetSymbol;
  pair: `${PulseAssetSymbol}/USD`;
  name: string;
  /** Pyth Network Price Feed ID (32-byte hex with 0x prefix). */
  pythFeedId: string;
  /** Pyth Solana Receiver sponsored PriceUpdateV2 PDA/account on devnet & mainnet. */
  pythSolanaAccount: string;
  /** Solana token mint for Jupiter Price API v3. */
  jupiterMint: string;
  /** CoinGecko / DeFiLlama coin identifier. */
  coingeckoId: string;
  /** Default annualized realized volatility estimate for binary option pricing. */
  defaultAnnualVol: number;
  /** Display decimal precision for strike prices. */
  priceDecimals: number;
  /** Strike rounding step in USD for auto-seeded pulse markets. */
  strikeStep: number;
  accentColor: string;
}

export const ORACLE_FEEDS: Record<PulseAssetSymbol, OracleFeedConfig> = {
  SOL: {
    symbol: "SOL",
    pair: "SOL/USD",
    name: "Solana",
    pythFeedId: "0xef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
    pythSolanaAccount: "7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE",
    jupiterMint: "So11111111111111111111111111111111111111112",
    coingeckoId: "solana",
    defaultAnnualVol: 0.75,
    priceDecimals: 2,
    strikeStep: 0.25,
    accentColor: "#14F195",
  },
  BTC: {
    symbol: "BTC",
    pair: "BTC/USD",
    name: "Bitcoin",
    pythFeedId: "0xe62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
    pythSolanaAccount: "4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo",
    jupiterMint: "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh",
    coingeckoId: "bitcoin",
    defaultAnnualVol: 0.55,
    priceDecimals: 0,
    strikeStep: 100,
    accentColor: "#F7931A",
  },
  ETH: {
    symbol: "ETH",
    pair: "ETH/USD",
    name: "Ethereum",
    pythFeedId: "0xff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
    pythSolanaAccount: "42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC",
    jupiterMint: "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs",
    coingeckoId: "ethereum",
    defaultAnnualVol: 0.65,
    priceDecimals: 2,
    strikeStep: 5,
    accentColor: "#627EEA",
  },
  JUP: {
    symbol: "JUP",
    pair: "JUP/USD",
    name: "Jupiter",
    pythFeedId: "0x0a0408d619e9380abad35060f9192039ed5042fa6f82301d0e48bb52be830996",
    pythSolanaAccount: "7dbob1psH1iZBS7qPsm3Kwbf5DzSXK8Jyg31CTgTnxH5",
    jupiterMint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
    coingeckoId: "jupiter-exchange-solana",
    defaultAnnualVol: 0.95,
    priceDecimals: 4,
    strikeStep: 0.002,
    accentColor: "#00D1FF",
  },
};

export const ORACLE_ASSET_LIST: OracleFeedConfig[] = [
  ORACLE_FEEDS.SOL,
  ORACLE_FEEDS.BTC,
  ORACLE_FEEDS.ETH,
  ORACLE_FEEDS.JUP,
];

export function isSupportedAsset(sym: string): sym is PulseAssetSymbol {
  return sym === "SOL" || sym === "BTC" || sym === "ETH" || sym === "JUP";
}
