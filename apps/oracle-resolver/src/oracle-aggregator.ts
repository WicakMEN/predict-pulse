import { Connection } from "@solana/web3.js";
import {
  ORACLE_ASSET_LIST,
  computeOracleConsensus,
  fetchCoinGeckoPrices,
  fetchDeFiLlamaPrices,
  fetchJupiterV3Prices,
  fetchPythHermesPrices,
  fetchPythOnChainQuotes,
  type HttpOracleBatchResult,
  type OracleConsensusResult,
  type OracleSourceFailure,
  type OracleSourceName,
  type PulseAssetSymbol,
  type PythOnChainQuote,
} from "@predict-pulse/shared";
import type { ResolverConfig } from "./env";

export type OracleSnapshot = Record<PulseAssetSymbol, OracleConsensusResult>;

export interface OracleAggregatorOptions {
  cacheTtlMs?: number;
  includeHermesWithoutKey?: boolean;
}

export class OracleAggregator {
  private readonly primaryConn: Connection;
  private readonly mainnetPythConn: Connection | null;
  private readonly cacheTtlMs: number;
  private readonly includeHermesWithoutKey: boolean;
  private cachedSnapshot: OracleSnapshot | null = null;
  private cachedAtMs = 0;
  private inFlightSnapshot: Promise<OracleSnapshot> | null = null;

  constructor(
    private readonly config: ResolverConfig,
    opts: OracleAggregatorOptions = {},
  ) {
    this.primaryConn = new Connection(config.clusterConfig.rpcUrl, "confirmed");
    const sameRpc =
      config.clusterConfig.mainnetPythRpcUrl.replace(/\/+$/, "") ===
      config.clusterConfig.rpcUrl.replace(/\/+$/, "");
    this.mainnetPythConn = sameRpc
      ? null
      : new Connection(config.clusterConfig.mainnetPythRpcUrl, "confirmed");
    this.cacheTtlMs = opts.cacheTtlMs ?? 10_000;
    this.includeHermesWithoutKey = opts.includeHermesWithoutKey ?? false;
  }

  async getSnapshot(forceRefresh = false): Promise<OracleSnapshot> {
    const nowMs = Date.now();
    if (
      !forceRefresh &&
      this.cachedSnapshot &&
      nowMs - this.cachedAtMs < this.cacheTtlMs
    ) {
      return this.cachedSnapshot;
    }

    if (this.inFlightSnapshot && !forceRefresh) {
      return this.inFlightSnapshot;
    }

    const job = this.fetchFreshSnapshot().finally(() => {
      if (this.inFlightSnapshot === job) {
        this.inFlightSnapshot = null;
      }
    });
    this.inFlightSnapshot = job;
    return job;
  }

  private async fetchFreshSnapshot(): Promise<OracleSnapshot> {

    const primarySourceName: OracleSourceName = this.config.clusterConfig.isMainnet
      ? "pyth-onchain-mainnet"
      : "pyth-onchain-devnet";

    type PythBatch = {
      quotes: Partial<Record<PulseAssetSymbol, PythOnChainQuote>>;
      failure?: OracleSourceFailure;
    };

    const [
      pythPrimaryRes,
      pythMainnetRes,
      hermesRes,
      jupiterRes,
      llamaRes,
      cgRes,
    ]: [
      PythBatch,
      PythBatch,
      HttpOracleBatchResult,
      HttpOracleBatchResult,
      HttpOracleBatchResult,
      HttpOracleBatchResult,
    ] = await Promise.all([
      fetchPythOnChainQuotes(this.primaryConn, ORACLE_ASSET_LIST)
        .then((quotes): PythBatch => ({ quotes }))
        .catch((err): PythBatch => ({
          quotes: {},
          failure: {
            source: primarySourceName,
            reason: err instanceof Error ? err.message : String(err),
          },
        })),
      this.mainnetPythConn
        ? fetchPythOnChainQuotes(this.mainnetPythConn, ORACLE_ASSET_LIST)
            .then((quotes): PythBatch => ({ quotes }))
            .catch((err): PythBatch => ({
              quotes: {},
              failure: {
                source: "pyth-onchain-mainnet",
                reason: err instanceof Error ? err.message : String(err),
              },
            }))
        : Promise.resolve<PythBatch>({ quotes: {} }),
      this.config.pythApiKey || this.includeHermesWithoutKey
        ? fetchPythHermesPrices(ORACLE_ASSET_LIST, {
            hermesUrl: this.config.pythHermesUrl,
            apiKey: this.config.pythApiKey,
          })
        : Promise.resolve<HttpOracleBatchResult>({
            quotes: {},
            failure: {
              source: "pyth-hermes",
              reason: "PYTH_API_KEY not set (optional)",
            },
          }),
      fetchJupiterV3Prices(ORACLE_ASSET_LIST),
      fetchDeFiLlamaPrices(ORACLE_ASSET_LIST),
      fetchCoinGeckoPrices(ORACLE_ASSET_LIST),
    ]);

    const nowSecs = Math.floor(Date.now() / 1000);
    const snapshot = {} as OracleSnapshot;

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

      const p1 = pythPrimaryRes.quotes[sym];
      if (p1) {
        quotes.push({
          source: primarySourceName,
          price: p1.price,
          timestamp: p1.publishTime,
          confidence: p1.conf,
          verificationLevel: p1.verificationLevel,
          meta: p1.account,
        });
      } else if (pythPrimaryRes.failure) {
        failedSources.push(pythPrimaryRes.failure);
      }

      if (this.mainnetPythConn) {
        const p2 = pythMainnetRes.quotes[sym];
        if (p2) {
          quotes.push({
            source: "pyth-onchain-mainnet",
            price: p2.price,
            timestamp: p2.publishTime,
            confidence: p2.conf,
            verificationLevel: p2.verificationLevel,
            meta: p2.account,
          });
        } else if (pythMainnetRes.failure) {
          failedSources.push(pythMainnetRes.failure);
        }
      }

      const hq = hermesRes.quotes[sym];
      if (hq) {
        quotes.push({
          source: "pyth-hermes",
          price: hq.price,
          timestamp: hq.timestamp,
          confidence: hq.confidence,
          meta: hq.meta,
        });
      } else if (hermesRes.failure) {
        failedSources.push(hermesRes.failure);
      }

      const jq = jupiterRes.quotes[sym];
      if (jq) {
        quotes.push({
          source: "jupiter-v3",
          price: jq.price,
          timestamp: jq.timestamp,
          meta: jq.meta,
        });
      } else if (jupiterRes.failure) {
        failedSources.push(jupiterRes.failure);
      }

      const lq = llamaRes.quotes[sym];
      if (lq) {
        quotes.push({
          source: "defillama",
          price: lq.price,
          timestamp: lq.timestamp,
          meta: lq.meta,
        });
      } else if (llamaRes.failure) {
        failedSources.push(llamaRes.failure);
      }

      const cq = cgRes.quotes[sym];
      if (cq) {
        quotes.push({
          source: "coingecko",
          price: cq.price,
          timestamp: cq.timestamp,
        });
      } else if (cgRes.failure) {
        failedSources.push(cgRes.failure);
      }

      snapshot[sym] = computeOracleConsensus({
        symbol: sym,
        quotes,
        failedSources,
        now: nowSecs,
        maxAgeSecs: this.config.oracleMaxAgeSecs,
        minSources: this.config.oracleMinSources,
        maxSpreadPct: this.config.oracleMaxSpreadPct,
      });
    }

    this.cachedSnapshot = snapshot;
    this.cachedAtMs = Date.now();
    return snapshot;
  }

  async getAssetConsensus(
    symbol: PulseAssetSymbol,
    forceRefresh = false,
  ): Promise<OracleConsensusResult> {
    const snap = await this.getSnapshot(forceRefresh);
    return snap[symbol];
  }
}
