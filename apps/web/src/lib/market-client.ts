import { AnchorProvider } from "@anchor-lang/core";
import {
  PmAmmClient,
  decodeName,
  i80f48ToNumber,
  poolValue,
  solscanAccountUrl,
  type CommitmentVaultAccount,
  type MarketAccount,
} from "@pm-amm/sdk";
import { TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import {
  Connection,
  PublicKey,
  Transaction,
  VersionedTransaction,
} from "@solana/web3.js";
import {
  DEFAULT_MAINNET_RPC,
  MARKET_ACCOUNT_SIZE,
  ORACLE_ASSET_LIST,
  ORACLE_FEEDS,
  computeDigitalOptionBps,
  computeOracleConsensus,
  evaluateOracleOutcome,
  extractAnchorErrorMessage,
  fetchCoinGeckoPrices,
  fetchDeFiLlamaPrices,
  fetchJupiterV3Prices,
  fetchMarkets,
  fetchPythOnChainQuotes,
  getCollateralDescriptor,
  marketState,
  parseOracleMarketName,
  selectOracleScopedMarkets,
  vaultState,
  type ClusterConfig,
  type MarketState,
  type OracleConsensusResult,
  type OracleMarketSpec,
  type OracleOperator,
  type OracleSourceFailure,
  type OracleSourceName,
  type PulseAssetSymbol,
  type VaultState,
} from "@predict-pulse/shared";

export interface ResolutionProofView {
  id: string;
  marketPda: string;
  marketName: string;
  asset: PulseAssetSymbol;
  operator: OracleOperator;
  strike: number;
  marketEndTs: number;
  resolvedAt: number;
  winningSide: "yes" | "no";
  consensusPrice: number;
  spreadPct: number;
  txSignature: string;
  cluster: string;
  sources: OracleConsensusResult["activeSources"];
  staleSources: OracleConsensusResult["staleSources"];
  consensusProofHash: string;
  sha256Proof: string;
}

export interface PulseMarketView {
  marketPda: string;
  name: string;
  authority: string;
  collateralMint: string;
  isGroupLeg: boolean;
  isResolverAuthority: boolean;
  startTs: number;
  endTs: number;
  initialPriceBps: number;
  lZero: number;
  reserveYesUsdc: number;
  reserveNoUsdc: number;
  totalLpSharesUsdc: number;
  poolValueUsdc: number;
  state: MarketState;
  oracleSpec: OracleMarketSpec | null;
  spotPrice: number | null;
  oracleQuorumMet: boolean;
  fairYesBps: number | null;
  impliedWinnerNow: "yes" | "no" | null;
  resolutionProof: ResolutionProofView | null;
  solscanUrl: string;
}

export interface PulseVaultView {
  vaultPda: string;
  name: string;
  authority: string;
  collateralMint: string;
  isResolverAuthority: boolean;
  minTotalUsdc: number;
  commitCount: number;
  marketPda: string | null;
  state: VaultState;
  oracleSpec: OracleMarketSpec | null;
  spotPrice: number | null;
  solscanUrl: string;
}

export interface ResolverHealthView {
  ok: boolean;
  cluster: string;
  rpcUrl: string;
  resolverPubkey: string;
  balances: { sol: number; collateral: number } | null;
  keeperEnabled: boolean;
  pythHermesConfigured: boolean;
  allowPublicMarketCreation?: boolean;
  maxPublicSeedUsdc?: number;
  resolutionCount: number;
}

export interface UserMarketPosition {
  yesBalance: number;
  noBalance: number;
  yesBalanceRaw: number;
  noBalanceRaw: number;
  lpSharesBnStr: string;
  lpSharesNum: number;
  lpSharesHuman: number;
  lpDepositedUsdc: number;
  lpYesCheckpoint: number;
  lpNoCheckpoint: number;
  lpExcessYes: number;
  lpExcessNo: number;
}

export function formatMicroFloor(rawMicro: number, decimals = 6): string {
  const safeInt = Math.floor(Math.max(0, Number.isFinite(rawMicro) ? rawMicro : 0));
  if (safeInt === 0) return "0";
  const unitScale = 10 ** decimals;
  const whole = Math.floor(safeInt / unitScale);
  const frac = String(safeInt % unitScale).padStart(decimals, "0").replace(/0+$/, "");
  return frac.length > 0 ? `${whole}.${frac}` : `${whole}`;
}

export interface UserVaultPosition {
  yesAmountUsdc: number;
  noAmountUsdc: number;
  totalUsdc: number;
  claimed: boolean;
}

export interface AdapterWalletLike {
  publicKey: PublicKey;
  signTransaction<T extends Transaction | VersionedTransaction>(tx: T): Promise<T>;
  signAllTransactions<T extends Transaction | VersionedTransaction>(txs: T[]): Promise<T[]>;
}

export function createWalletAdapterClient(
  connection: Connection,
  wallet: AdapterWalletLike,
  clusterConfig: ClusterConfig,
): PmAmmClient {
  const provider = new AnchorProvider(connection, wallet, {
    commitment: "confirmed",
  });
  return PmAmmClient.fromProvider(
    provider,
    clusterConfig.programId,
    clusterConfig.collateralMint,
  );
}

export function formatOnChainError(err: unknown): string {
  const msg = extractAnchorErrorMessage(err);
  if (/^[A-Za-z0-9_]+ \(#\d+\)/.test(msg)) {
    return msg;
  }
  if (/User rejected|cancelled|declined/i.test(msg)) {
    return "Transaction cancelled in wallet.";
  }
  if (
    /Attempt to debit an account|no record of a prior credit|insufficient lamports/i.test(
      msg,
    )
  ) {
    return "Wallet lacks SOL for transaction fees/rent. Fund ~0.05 devnet SOL via faucet.solana.com or switch to Extension wallet.";
  }
  if (/custom program error: 0x1\b|insufficient funds/i.test(msg)) {
    return "Insufficient token or collateral balance for this order.";
  }
  if (/Blockhash not found|block height exceeded/i.test(msg)) {
    return "Solana transaction expired before confirmation — please retry.";
  }
  if (/429|Too Many Requests/i.test(msg)) {
    return "RPC endpoint rate-limited (429). Retry shortly or set a custom RPC in the header.";
  }
  if (/AbortError|TimeoutError|timed out/i.test(msg)) {
    return "Request timed out — RPC or oracle endpoint was slow. Please retry.";
  }
  return msg;
}

async function fetchJson<T>(url: string, init?: RequestInit, timeoutMs = 5000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg =
        (data as { error?: string }).error ?? `HTTP ${res.status} ${res.statusText}`;
      throw new Error(msg);
    }
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

const DIRECT_PRICE_CACHE_TTL_MS = 10_000;
const DIRECT_CHAIN_CACHE_TTL_MS = 12_000;
const PROGRAM_ACTIVITY_CACHE_TTL_MS = 60_000;

let directPriceCache: {
  key: string;
  atMs: number;
  prices: Record<PulseAssetSymbol, OracleConsensusResult>;
} | null = null;

let directChainCache: {
  key: string;
  atMs: number;
  rawMarkets: Array<{ publicKey: PublicKey; account: MarketAccount }>;
  rawVaults: Array<{ publicKey: PublicKey; account: CommitmentVaultAccount }>;
} | null = null;

export interface ProgramActivityStats {
  sampledTxCount: number;
  confirmedTxCount: number;
  txsLast24h: number;
  latestTxTs: number | null;
  programSolscanUrl: string;
}

let programActivityCache: {
  key: string;
  atMs: number;
  stats: ProgramActivityStats;
} | null = null;

export function clearDirectClientCaches(): void {
  directPriceCache = null;
  directChainCache = null;
  programActivityCache = null;
}

export async function fetchPricesWithFallback(
  resolverUrl: string,
  connection: Connection,
  clusterConfig: ClusterConfig,
  forceRefresh = false,
): Promise<{
  prices: Record<PulseAssetSymbol, OracleConsensusResult>;
  viaResolver: boolean;
}> {
  if (resolverUrl) {
    try {
      const res = await fetchJson<{
        ok: boolean;
        prices: Record<PulseAssetSymbol, OracleConsensusResult>;
      }>(`${resolverUrl}/api/prices${forceRefresh ? "?refresh=1" : ""}`);
      if (res.ok && res.prices) {
        return { prices: res.prices, viaResolver: true };
      }
    } catch {
      // Fallback to direct client-side multi-oracle aggregation
    }
  }

  const priceCacheKey = `${clusterConfig.cluster}|${clusterConfig.rpcUrl}|${clusterConfig.mainnetPythRpcUrl}`;
  if (
    !forceRefresh &&
    directPriceCache &&
    directPriceCache.key === priceCacheKey &&
    Date.now() - directPriceCache.atMs < DIRECT_PRICE_CACHE_TTL_MS
  ) {
    return { prices: directPriceCache.prices, viaResolver: false };
  }

  const pythSource: OracleSourceName = clusterConfig.isMainnet
    ? "pyth-onchain-mainnet"
    : "pyth-onchain-devnet";

  const isBrowser = typeof window !== "undefined";
  const normalizedMainnetPyth = clusterConfig.mainnetPythRpcUrl.replace(/\/+$/, "");
  const skipMainnetPythFallback =
    clusterConfig.isMainnet ||
    !normalizedMainnetPyth ||
    normalizedMainnetPyth === clusterConfig.rpcUrl.replace(/\/+$/, "") ||
    (isBrowser && normalizedMainnetPyth === DEFAULT_MAINNET_RPC);

  type PythBatchOut = {
    quotes: Awaited<ReturnType<typeof fetchPythOnChainQuotes>>;
    failure?: OracleSourceFailure;
  };

  const [pythRes, pythMainnetRes, jupRes, llamaRes, cgRes] = await Promise.all([
    fetchPythOnChainQuotes(connection, ORACLE_ASSET_LIST)
      .then((quotes): PythBatchOut => ({ quotes }))
      .catch((err): PythBatchOut => ({
        quotes: {},
        failure: {
          source: pythSource,
          reason: err instanceof Error ? err.message : String(err),
        },
      })),
    skipMainnetPythFallback
      ? Promise.resolve<PythBatchOut>({ quotes: {} })
      : fetchPythOnChainQuotes(
          new Connection(clusterConfig.mainnetPythRpcUrl, "confirmed"),
          ORACLE_ASSET_LIST,
        )
          .then((quotes): PythBatchOut => ({ quotes }))
          .catch((err): PythBatchOut => ({
            quotes: {},
            failure: {
              source: "pyth-onchain-mainnet",
              reason: err instanceof Error ? err.message : String(err),
            },
          })),
    fetchJupiterV3Prices(ORACLE_ASSET_LIST),
    fetchDeFiLlamaPrices(ORACLE_ASSET_LIST),
    fetchCoinGeckoPrices(ORACLE_ASSET_LIST),
  ]);

  const now = Math.floor(Date.now() / 1000);
  const prices = {} as Record<PulseAssetSymbol, OracleConsensusResult>;

  for (const feed of ORACLE_ASSET_LIST) {
    const sym = feed.symbol;
    const quotes: Array<{
      source: OracleSourceName;
      price: number;
      timestamp: number;
      confidence?: number;
      verificationLevel?: "full" | "partial";
      meta?: string;
    }> = [];
    const failedSources: OracleSourceFailure[] = [];

    const pq = pythRes.quotes[sym];
    if (pq) {
      quotes.push({
        source: pythSource,
        price: pq.price,
        timestamp: pq.publishTime,
        confidence: pq.conf,
        verificationLevel: pq.verificationLevel,
        meta: pq.account,
      });
    } else if (pythRes.failure) {
      failedSources.push(pythRes.failure);
    }

    if (!skipMainnetPythFallback) {
      const pmq = pythMainnetRes.quotes[sym];
      if (pmq) {
        quotes.push({
          source: "pyth-onchain-mainnet",
          price: pmq.price,
          timestamp: pmq.publishTime,
          confidence: pmq.conf,
          verificationLevel: pmq.verificationLevel,
          meta: pmq.account,
        });
      } else if (pythMainnetRes.failure) {
        failedSources.push(pythMainnetRes.failure);
      }
    }
    const jq = jupRes.quotes[sym];
    if (jq) quotes.push({ source: "jupiter-v3", price: jq.price, timestamp: jq.timestamp, meta: jq.meta });
    else if (jupRes.failure) failedSources.push(jupRes.failure);

    const lq = llamaRes.quotes[sym];
    if (lq) quotes.push({ source: "defillama", price: lq.price, timestamp: lq.timestamp, meta: lq.meta });
    else if (llamaRes.failure) failedSources.push(llamaRes.failure);

    const cq = cgRes.quotes[sym];
    if (cq) quotes.push({ source: "coingecko", price: cq.price, timestamp: cq.timestamp });
    else if (cgRes.failure) failedSources.push(cgRes.failure);

    prices[sym] = computeOracleConsensus({
      symbol: sym,
      quotes,
      failedSources,
      now,
      maxAgeSecs: 300,
      minSources: 2,
      maxSpreadPct: 3.5,
    });
  }

  directPriceCache = { key: priceCacheKey, atMs: Date.now(), prices };
  return { prices, viaResolver: false };
}

export function buildMarketViewFromAccount(
  publicKey: PublicKey,
  m: MarketAccount,
  prices: Record<PulseAssetSymbol, OracleConsensusResult> | null,
  clusterConfig: ClusterConfig,
  resolverPubkey?: string,
): PulseMarketView {
  const nowSecs = Math.floor(Date.now() / 1000);
  const pdaStr = publicKey.toBase58();
  const name = decodeName(m.name);
  const endTs = m.endTs.toNumber();
  const startTs = m.startTs.toNumber();
  const state = marketState(m, nowSecs);
  const oracleSpec = parseOracleMarketName(name, endTs);
  const colScale = getCollateralDescriptor(
    m.collateralMint.toBase58(),
    clusterConfig.cluster,
  ).scale;
  const lZero = i80f48ToNumber(m.lZero);
  const totalLpSharesUsdc = i80f48ToNumber(m.totalLpShares) / colScale;
  const poolValueUsdc =
    state.lEff > 0 && !state.resolved
      ? poolValue(state.price, state.lEff) / colScale
      : 0;

  let spotPrice: number | null = null;
  let oracleQuorumMet = false;
  let fairYesBps: number | null = null;
  let impliedWinnerNow: "yes" | "no" | null = null;

  if (oracleSpec && prices) {
    const c = prices[oracleSpec.asset];
    if (c && c.consensusPrice > 0) {
      spotPrice = c.consensusPrice;
      oracleQuorumMet = c.quorumMet;
      impliedWinnerNow = evaluateOracleOutcome(oracleSpec, spotPrice);
      if (!state.expired && !state.resolved) {
        fairYesBps = computeDigitalOptionBps({
          spot: spotPrice,
          strike: oracleSpec.strike,
          operator: oracleSpec.operator,
          durationSecs: Math.max(60, state.secondsLeft),
          annualVol: ORACLE_FEEDS[oracleSpec.asset].defaultAnnualVol,
        });
      } else {
        fairYesBps = impliedWinnerNow === "yes" ? 10_000 : 0;
      }
    }
  }

  return {
    marketPda: pdaStr,
    name,
    authority: m.authority.toBase58(),
    collateralMint: m.collateralMint.toBase58(),
    isGroupLeg: !m.group.equals(PublicKey.default),
    isResolverAuthority: resolverPubkey ? m.authority.toBase58() === resolverPubkey : false,
    startTs,
    endTs,
    initialPriceBps: m.initialPriceBps,
    lZero,
    reserveYesUsdc: state.x / colScale,
    reserveNoUsdc: state.y / colScale,
    totalLpSharesUsdc,
    poolValueUsdc,
    state,
    oracleSpec,
    spotPrice,
    oracleQuorumMet,
    fairYesBps,
    impliedWinnerNow,
    resolutionProof: null,
    solscanUrl: solscanAccountUrl(pdaStr, clusterConfig.cluster),
  };
}

export function buildVaultViewFromAccount(
  publicKey: PublicKey,
  v: CommitmentVaultAccount,
  prices: Record<PulseAssetSymbol, OracleConsensusResult> | null,
  clusterConfig: ClusterConfig,
  resolverPubkey?: string,
): PulseVaultView {
  const nowSecs = Math.floor(Date.now() / 1000);
  const pdaStr = publicKey.toBase58();
  const name = decodeName(v.name);
  const state = vaultState(v, nowSecs);
  const oracleSpec = parseOracleMarketName(name, state.marketEndTs);
  const spotPrice =
    oracleSpec && prices && prices[oracleSpec.asset]?.consensusPrice > 0
      ? prices[oracleSpec.asset].consensusPrice
      : null;

  return {
    vaultPda: pdaStr,
    name,
    authority: v.authority.toBase58(),
    collateralMint: v.collateralMint.toBase58(),
    isResolverAuthority: resolverPubkey ? v.authority.toBase58() === resolverPubkey : false,
    minTotalUsdc: state.minTotalUsdc,
    commitCount: v.commitCount,
    marketPda: v.market.equals(PublicKey.default) ? null : v.market.toBase58(),
    state,
    oracleSpec,
    spotPrice,
    solscanUrl: solscanAccountUrl(pdaStr, clusterConfig.cluster),
  };
}

export async function fetchUserMarketPosition(
  client: PmAmmClient,
  marketPda: PublicKey,
  owner: PublicKey,
  collateralDecimals = 6,
): Promise<UserMarketPosition> {
  const unitScale = 10 ** collateralDecimals;
  const yesAta = getAssociatedTokenAddressSync(client.yesMint(marketPda), owner);
  const noAta = getAssociatedTokenAddressSync(client.noMint(marketPda), owner);

  const [tokenAccounts, lpPos] = await Promise.all([
    client.connection.getMultipleParsedAccounts([yesAta, noAta], {
      commitment: "confirmed",
    }),
    client.fetchLpPosition(marketPda, owner),
  ]);

  const readTokenBal = (idx: number): { ui: number; raw: number } => {
    const info = tokenAccounts.value[idx];
    if (!info || !("parsed" in info.data)) return { ui: 0, raw: 0 };
    const parsed = info.data.parsed as {
      info?: { tokenAmount?: { amount?: string; uiAmount?: number | null } };
    };
    const raw = Number(parsed?.info?.tokenAmount?.amount ?? "0");
    const ui = Number(parsed?.info?.tokenAmount?.uiAmount ?? 0);
    return {
      ui: Number.isFinite(ui) ? ui : 0,
      raw: Number.isFinite(raw) ? raw : 0,
    };
  };

  const yesBal = readTokenBal(0);
  const noBal = readTokenBal(1);
  const lpSharesNum = lpPos ? i80f48ToNumber(lpPos.shares) : 0;

  return {
    yesBalance: yesBal.ui,
    noBalance: noBal.ui,
    yesBalanceRaw: yesBal.raw,
    noBalanceRaw: noBal.raw,
    lpSharesBnStr: lpPos ? lpPos.shares.toString() : "0",
    lpSharesNum,
    lpSharesHuman: lpSharesNum / unitScale,
    lpDepositedUsdc: lpPos ? Number(lpPos.collateralDeposited.toString()) / unitScale : 0,
    lpYesCheckpoint: lpPos ? i80f48ToNumber(lpPos.yesPerShareCheckpoint) : 0,
    lpNoCheckpoint: lpPos ? i80f48ToNumber(lpPos.noPerShareCheckpoint) : 0,
    lpExcessYes: lpPos ? Number(lpPos.excessYes.toString()) / unitScale : 0,
    lpExcessNo: lpPos ? Number(lpPos.excessNo.toString()) / unitScale : 0,
  };
}

export async function fetchUserVaultPositionsBatch(
  client: PmAmmClient,
  vaultPdas: string[],
  owner: PublicKey,
  collateralDecimals = 6,
): Promise<Record<string, UserVaultPosition | null>> {
  const out: Record<string, UserVaultPosition | null> = {};
  if (vaultPdas.length === 0) return out;
  const unitScale = 10 ** collateralDecimals;

  const commitPdas = vaultPdas.map((pda) =>
    client.commitPosition(new PublicKey(pda), owner),
  );
  const CHUNK = 100;
  for (let i = 0; i < commitPdas.length; i += CHUNK) {
    const slicePdas = commitPdas.slice(i, i + CHUNK);
    const sliceVaults = vaultPdas.slice(i, i + CHUNK);
    const infos = await client.connection.getMultipleAccountsInfo(slicePdas, "confirmed");
    for (let j = 0; j < sliceVaults.length; j++) {
      const vaultKey = sliceVaults[j];
      const acc = infos[j];
      if (!acc || !acc.data || acc.data.length === 0) {
        out[vaultKey] = null;
        continue;
      }
      try {
        const pos = client.program.coder.accounts.decode(
          "commitPosition",
          Buffer.from(acc.data),
        ) as {
          yesAmount: { toString(): string };
          noAmount: { toString(): string };
          claimed: boolean;
        };
        const yesAmountUsdc = Number(pos.yesAmount.toString()) / unitScale;
        const noAmountUsdc = Number(pos.noAmount.toString()) / unitScale;
        out[vaultKey] = {
          yesAmountUsdc,
          noAmountUsdc,
          totalUsdc: yesAmountUsdc + noAmountUsdc,
          claimed: Boolean(pos.claimed),
        };
      } catch {
        out[vaultKey] = null;
      }
    }
  }
  return out;
}

export async function fetchUserVaultPosition(
  client: PmAmmClient,
  vaultPda: PublicKey,
  owner: PublicKey,
  collateralDecimals = 6,
): Promise<UserVaultPosition | null> {
  const pos = await client.fetchCommitPosition(vaultPda, owner);
  if (!pos) return null;
  const unitScale = 10 ** collateralDecimals;
  const yesAmountUsdc = Number(pos.yesAmount.toString()) / unitScale;
  const noAmountUsdc = Number(pos.noAmount.toString()) / unitScale;
  return {
    yesAmountUsdc,
    noAmountUsdc,
    totalUsdc: yesAmountUsdc + noAmountUsdc,
    claimed: pos.claimed,
  };
}

export async function fetchSingleMarketAccount(
  client: PmAmmClient,
  marketPda: string,
): Promise<MarketAccount | null> {
  const list = await fetchMarkets(client, [new PublicKey(marketPda)]);
  return list[0] ?? null;
}

export type MarketQueryScope = "oracle" | "all" | "resolver";

export async function fetchResolverBundle(
  resolverUrl: string,
  scope: MarketQueryScope,
  collateralMint?: string,
): Promise<{
  health: ResolverHealthView;
  markets: PulseMarketView[];
  vaults: PulseVaultView[];
  resolutions: ResolutionProofView[];
} | null> {
  if (!resolverUrl) return null;
  const includeAll = scope === "all";
  const includeOracle = scope === "oracle";
  const mintParam = collateralMint
    ? `&collateralMint=${encodeURIComponent(collateralMint)}`
    : "";
  try {
    const health = await fetchJson<ResolverHealthView>(
      `${resolverUrl}/health`,
      undefined,
      4_000,
    );
    if (!health?.ok) return null;

    const [marketsRes, vaultsRes, resRes] = await Promise.all([
      fetchJson<{ ok: boolean; markets: PulseMarketView[] }>(
        `${resolverUrl}/api/markets?includeAll=${includeAll ? "true" : "false"}&includeOracle=${includeOracle ? "true" : "false"}${mintParam}`,
        undefined,
        12_000,
      ),
      fetchJson<{ ok: boolean; vaults: PulseVaultView[] }>(
        `${resolverUrl}/api/vaults?includeAll=${includeAll ? "true" : "false"}${mintParam}`,
        undefined,
        12_000,
      ),
      fetchJson<{ ok: boolean; resolutions: ResolutionProofView[] }>(
        `${resolverUrl}/api/resolutions`,
        undefined,
        8_000,
      ),
    ]);
    return {
      health,
      markets: marketsRes.markets ?? [],
      vaults: vaultsRes.vaults ?? [],
      resolutions: resRes.resolutions ?? [],
    };
  } catch {
    return null;
  }
}

export function shouldIncludeDirectMarket(
  m: PulseMarketView,
  includeAll: boolean,
  expectedCollateralMint?: string,
): boolean {
  if (includeAll) return true;
  if (expectedCollateralMint && m.collateralMint !== expectedCollateralMint) {
    return false;
  }
  return (
    m.isResolverAuthority ||
    (m.oracleSpec !== null &&
      (!m.state.expired || m.state.resolved || m.oracleSpec.isCanonicalPulse))
  );
}

export function shouldIncludeDirectVault(
  v: PulseVaultView,
  includeAll: boolean,
  expectedCollateralMint?: string,
): boolean {
  if (includeAll) return true;
  if (expectedCollateralMint && v.collateralMint !== expectedCollateralMint) {
    return false;
  }
  return v.isResolverAuthority || v.oracleSpec !== null;
}

export async function fetchDirectChainBundle(
  readClient: PmAmmClient,
  prices: Record<PulseAssetSymbol, OracleConsensusResult> | null,
  clusterConfig: ClusterConfig,
  includeAll: boolean,
  resolverPubkey?: string,
  forceRefresh = false,
): Promise<{
  markets: PulseMarketView[];
  vaults: PulseVaultView[];
}> {
  const expectedMint = clusterConfig.collateralMint.toBase58();
  const chainCacheKey = `${clusterConfig.rpcUrl}|${clusterConfig.programId.toBase58()}|${expectedMint}`;
  let rawMarkets: Array<{ publicKey: PublicKey; account: MarketAccount }>;
  let rawVaults: Array<{ publicKey: PublicKey; account: CommitmentVaultAccount }>;

  if (
    !forceRefresh &&
    directChainCache &&
    directChainCache.key === chainCacheKey &&
    Date.now() - directChainCache.atMs < DIRECT_CHAIN_CACHE_TTL_MS
  ) {
    rawMarkets = directChainCache.rawMarkets;
    rawVaults = directChainCache.rawVaults;
  } else {
    const [fetchedMarkets, fetchedVaults] = await Promise.all([
      readClient.fetchAllMarkets(MARKET_ACCOUNT_SIZE),
      readClient.fetchAllVaults(),
    ]);
    rawMarkets = fetchedMarkets;
    rawVaults = fetchedVaults;
    directChainCache = {
      key: chainCacheKey,
      atMs: Date.now(),
      rawMarkets,
      rawVaults,
    };
  }

  const enrichedMarkets = rawMarkets.map(({ publicKey, account }) =>
    buildMarketViewFromAccount(
      publicKey,
      account,
      prices,
      clusterConfig,
      resolverPubkey,
    ),
  );
  const markets = selectOracleScopedMarkets(enrichedMarkets, expectedMint, includeAll);

  const vaults = rawVaults
    .map(({ publicKey, account }) =>
      buildVaultViewFromAccount(
        publicKey,
        account,
        prices,
        clusterConfig,
        resolverPubkey,
      ),
    )
    .filter((v) => shouldIncludeDirectVault(v, includeAll, expectedMint))
    .sort((a, b) => b.state.marketEndTs - a.state.marketEndTs);

  return { markets, vaults };
}

export async function createMarketViaResolver(
  resolverUrl: string,
  payload: {
    asset: PulseAssetSymbol;
    operator: OracleOperator;
    strike: number;
    durationSecs: number;
    depositUsdc: number;
    collateralMint?: string;
  },
): Promise<{
  marketId: number;
  marketPda: string;
  name: string;
  initialPriceBps: number;
  depositUsdc: number;
  signature: string;
  solscanTx: string;
}> {
  return fetchJson(`${resolverUrl}/api/markets`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  }, 30_000);
}

export async function createVaultViaResolver(
  resolverUrl: string,
  payload: {
    asset: PulseAssetSymbol;
    operator: OracleOperator;
    strike: number;
    commitDurationSecs: number;
    marketDurationSecs: number;
    minTotalUsdc: number;
    collateralMint?: string;
  },
): Promise<{
  vaultId: number;
  vaultPda: string;
  name: string;
  signature: string;
  solscanTx: string;
}> {
  return fetchJson(`${resolverUrl}/api/vaults`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  }, 30_000);
}

export async function triggerKeeperTick(resolverUrl: string): Promise<{
  resolved: number;
  launchedVaults: number;
  errors: string[];
}> {
  const res = await fetchJson<{
    ok: boolean;
    report: {
      resolved: unknown[];
      launchedVaults: unknown[];
      errors: string[];
    };
  }>(`${resolverUrl}/api/keeper/tick`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ autoSeed: false }),
  }, 30_000);

  return {
    resolved: res.report?.resolved?.length ?? 0,
    launchedVaults: res.report?.launchedVaults?.length ?? 0,
    errors: res.report?.errors ?? [],
  };
}

/**
 * Fetches lightweight recent signature statistics for the pm-AMM program
 * (1 RPC call cached for 60s) so the Traction view reflects genuine chain velocity.
 */
export async function fetchProgramActivityStats(
  connection: Connection,
  clusterConfig: ClusterConfig,
  forceRefresh = false,
): Promise<ProgramActivityStats | null> {
  const key = `${clusterConfig.rpcUrl}|${clusterConfig.programId.toBase58()}`;
  if (
    !forceRefresh &&
    programActivityCache &&
    programActivityCache.key === key &&
    Date.now() - programActivityCache.atMs < PROGRAM_ACTIVITY_CACHE_TTL_MS
  ) {
    return programActivityCache.stats;
  }

  try {
    const sigs = await connection.getSignaturesForAddress(
      clusterConfig.programId,
      { limit: 100 },
      "confirmed",
    );
    const cutoff24h = Math.floor(Date.now() / 1000) - 86_400;
    let confirmedTxCount = 0;
    let txsLast24h = 0;
    let latestTxTs: number | null = null;

    for (const s of sigs) {
      if (s.err === null) confirmedTxCount++;
      if (typeof s.blockTime === "number") {
        if (latestTxTs === null || s.blockTime > latestTxTs) {
          latestTxTs = s.blockTime;
        }
        if (s.blockTime >= cutoff24h && s.err === null) {
          txsLast24h++;
        }
      }
    }

    const stats: ProgramActivityStats = {
      sampledTxCount: sigs.length,
      confirmedTxCount,
      txsLast24h,
      latestTxTs,
      programSolscanUrl: solscanAccountUrl(
        clusterConfig.programId.toBase58(),
        clusterConfig.cluster,
      ),
    };
    programActivityCache = { key, atMs: Date.now(), stats };
    return stats;
  } catch {
    return programActivityCache?.key === key ? programActivityCache.stats : null;
  }
}

export interface WalletTokenBalanceEntry {
  mint: string;
  uiAmount: number;
  rawAmount: number;
}

export interface WalletMarketHolding {
  marketPda: string;
  yesBalance: number;
  noBalance: number;
  yesRaw: number;
  noRaw: number;
}

export interface UnclaimedMarketWin {
  market: PulseMarketView;
  side: "yes" | "no";
  winningTokens: number;
}

export interface WalletMarketHoldingsBundle {
  holdingsByMarket: Record<string, WalletMarketHolding>;
  unclaimedWins: UnclaimedMarketWin[];
  totalUnclaimedUsdc: number;
}

/**
 * Pure reconciler matching wallet SPL token balances against market YES/NO mints
 * so both live positions and post-resolution claimable escrow winnings surface in 1 pass.
 */
export function reconcileWalletHoldings(
  tokenEntries: WalletTokenBalanceEntry[],
  markets: PulseMarketView[],
  mintPairsByMarket: Record<string, { yesMint: string; noMint: string }>,
  expectedCollateralMint: string,
): WalletMarketHoldingsBundle {
  const balanceByMint = new Map<string, { ui: number; raw: number }>();
  for (const entry of tokenEntries) {
    if (entry.rawAmount <= 0 && entry.uiAmount <= 0) continue;
    const prev = balanceByMint.get(entry.mint);
    balanceByMint.set(entry.mint, {
      ui: (prev?.ui ?? 0) + entry.uiAmount,
      raw: (prev?.raw ?? 0) + entry.rawAmount,
    });
  }

  const holdingsByMarket: Record<string, WalletMarketHolding> = {};
  const unclaimedWins: UnclaimedMarketWin[] = [];
  let totalUnclaimedUsdc = 0;

  for (const m of markets) {
    const pair = mintPairsByMarket[m.marketPda];
    if (!pair) continue;
    const yBal = balanceByMint.get(pair.yesMint);
    const nBal = balanceByMint.get(pair.noMint);
    if (!yBal && !nBal) continue;

    const holding: WalletMarketHolding = {
      marketPda: m.marketPda,
      yesBalance: yBal?.ui ?? 0,
      noBalance: nBal?.ui ?? 0,
      yesRaw: yBal?.raw ?? 0,
      noRaw: nBal?.raw ?? 0,
    };
    holdingsByMarket[m.marketPda] = holding;

    if (
      m.state.resolved &&
      m.state.winner &&
      m.collateralMint === expectedCollateralMint
    ) {
      const winAmt = m.state.winner === "yes" ? holding.yesBalance : holding.noBalance;
      if (winAmt >= 0.000001) {
        unclaimedWins.push({
          market: m,
          side: m.state.winner,
          winningTokens: winAmt,
        });
        totalUnclaimedUsdc += winAmt;
      }
    }
  }

  unclaimedWins.sort((a, b) => b.winningTokens - a.winningTokens);
  return { holdingsByMarket, unclaimedWins, totalUnclaimedUsdc };
}

/**
 * Fetches all SPL tokens owned by `ownerPubkey` in ONE RPC call and reconciles
 * active bets + claimable escrow winnings across loaded markets.
 */
export async function fetchWalletMarketHoldings(
  connection: Connection,
  readClient: PmAmmClient,
  markets: PulseMarketView[],
  ownerPubkey: string,
  expectedCollateralMint: string,
): Promise<WalletMarketHoldingsBundle> {
  if (markets.length === 0) {
    return { holdingsByMarket: {}, unclaimedWins: [], totalUnclaimedUsdc: 0 };
  }
  const ownerPk = new PublicKey(ownerPubkey);
  const res = await connection.getParsedTokenAccountsByOwner(
    ownerPk,
    { programId: TOKEN_PROGRAM_ID },
    "confirmed",
  );

  const entries: WalletTokenBalanceEntry[] = [];
  for (const item of res.value) {
    const data = item.account.data;
    if (!("parsed" in data)) continue;
    const info = (data.parsed as {
      info?: {
        mint?: string;
        tokenAmount?: { amount?: string; uiAmount?: number | null };
      };
    })?.info;
    if (!info?.mint || !info.tokenAmount) continue;
    const raw = Number(info.tokenAmount.amount ?? "0");
    const ui = Number(info.tokenAmount.uiAmount ?? 0);
    if (raw > 0 || ui > 0) {
      entries.push({
        mint: info.mint,
        rawAmount: Number.isFinite(raw) ? raw : 0,
        uiAmount: Number.isFinite(ui) ? ui : 0,
      });
    }
  }

  const mintPairsByMarket: Record<string, { yesMint: string; noMint: string }> = {};
  for (const m of markets) {
    const pk = new PublicKey(m.marketPda);
    mintPairsByMarket[m.marketPda] = {
      yesMint: readClient.yesMint(pk).toBase58(),
      noMint: readClient.noMint(pk).toBase58(),
    };
  }

  return reconcileWalletHoldings(
    entries,
    markets,
    mintPairsByMarket,
    expectedCollateralMint,
  );
}
