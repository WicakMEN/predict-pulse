import type { AnchorProvider } from "@anchor-lang/core";
import {
  ComputeBudgetProgram,
  PublicKey,
  SystemProgram,
  type Connection,
  type TransactionInstruction,
} from "@solana/web3.js";
import {
  NATIVE_MINT,
  createAssociatedTokenAccountIdempotentInstruction,
  createCloseAccountInstruction,
  createSyncNativeInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  CU,
  PmAmmClient,
  decodeName,
  i80f48ToNumber,
  poolValue,
  randomU48,
  solscanAccountUrl,
  solscanTxUrl,
  toRaw,
  type CommitmentVaultAccount,
  type MarketAccount,
} from "@pm-amm/sdk";
import {
  MARKET_ACCOUNT_SIZE,
  ORACLE_ASSET_LIST,
  ORACLE_FEEDS,
  PROTOCOL_LIMITS,
  WSOL_MINT_STR,
  computeDigitalOptionBps,
  evaluateOracleOutcome,
  fetchMarkets,
  formatPulseMarketName,
  getCollateralDescriptor,
  isSupportedAsset,
  marketState,
  parseOracleMarketName,
  roundStrikeForAsset,
  safeMarketDurationSecs,
  selectOracleScopedMarkets,
  vaultState,
  type MarketState,
  type OracleConsensusResult,
  type OracleMarketSpec,
  type OracleOperator,
  type PulseAssetSymbol,
  type VaultState,
} from "@predict-pulse/shared";
import type { ResolverConfig } from "./env";
import type { AuditStore, ResolutionProofRecord } from "./audit-store";
import type { OracleSnapshot } from "./oracle-aggregator";
import { getWalletBalances, type WalletBalances } from "./wallet";

export interface OracleFeedProvider {
  getSnapshot(forceRefresh?: boolean): Promise<OracleSnapshot>;
  getAssetConsensus(
    symbol: PulseAssetSymbol,
    forceRefresh?: boolean,
  ): Promise<OracleConsensusResult>;
}

export interface EnrichedPulseMarket {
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
  resolutionProof: ResolutionProofRecord | null;
  solscanUrl: string;
}

export interface EnrichedPulseVault {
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

export interface KeeperTickReport {
  startedAt: number;
  finishedAt: number;
  scannedMarkets: number;
  scannedVaults: number;
  resolved: ResolutionProofRecord[];
  launchedVaults: Array<{ vaultPda: string; marketPda: string; signature: string }>;
  seededMarkets: Array<{ marketPda: string; name: string; signature: string }>;
  errors: string[];
}

export interface CreatePulseMarketInput {
  asset: PulseAssetSymbol;
  operator: OracleOperator;
  strike: number;
  durationSecs: number;
  depositUsdc?: number;
  collateralMint?: string;
}

export interface CreatePulseVaultInput {
  asset: PulseAssetSymbol;
  operator: OracleOperator;
  strike: number;
  commitDurationSecs: number;
  marketDurationSecs: number;
  minTotalUsdc: number;
  collateralMint?: string;
}

export class PulseKeeper {
  private inFlightTick: Promise<KeeperTickReport> | null = null;
  private lastTickReport: KeeperTickReport | null = null;
  private cachedAllMarkets: { atMs: number; items: Array<{ publicKey: PublicKey; account: MarketAccount }> } | null = null;
  private readonly cooldownUntil = new Map<string, number>();

  constructor(
    private readonly config: ResolverConfig,
    private readonly client: PmAmmClient,
    private readonly oracle: OracleFeedProvider,
    private readonly auditStore: AuditStore,
  ) {}

  get resolverPubkey(): PublicKey {
    return this.client.walletPubkey();
  }

  get connection(): Connection {
    return this.client.connection;
  }

  getLastTick(): KeeperTickReport | null {
    return this.lastTickReport;
  }

  async getBalances(): Promise<WalletBalances> {
    return getWalletBalances(
      this.connection,
      this.resolverPubkey,
      this.config.clusterConfig.collateralMint,
    );
  }

  private async fetchResolverMarkets(): Promise<
    Array<{ publicKey: PublicKey; account: MarketAccount }>
  > {
    const authBase58 = this.resolverPubkey.toBase58();
    const accountNs = this.client.program.account as unknown as {
      market: {
        all(filters?: unknown[]): Promise<Array<{ publicKey: PublicKey; account: MarketAccount }>>;
      };
    };

    const byAuth = await accountNs.market.all([
      { dataSize: MARKET_ACCOUNT_SIZE },
      { memcmp: { offset: 8, bytes: authBase58 } },
    ]);

    const seen = new Set(byAuth.map((m) => m.publicKey.toBase58()));
    const missingTracked: PublicKey[] = [];
    for (const pdaStr of this.auditStore.getTrackedMarkets()) {
      if (!seen.has(pdaStr)) {
        try {
          missingTracked.push(new PublicKey(pdaStr));
        } catch {
          // ignore malformed stored key
        }
      }
    }

    if (missingTracked.length > 0) {
      const fetched = await fetchMarkets(this.client, missingTracked);
      for (let i = 0; i < missingTracked.length; i++) {
        const acc = fetched[i];
        if (acc) {
          byAuth.push({ publicKey: missingTracked[i], account: acc });
        }
      }
    }

    return byAuth;
  }

  private async fetchAllDevnetMarketsCached(): Promise<
    Array<{ publicKey: PublicKey; account: MarketAccount }>
  > {
    const nowMs = Date.now();
    if (this.cachedAllMarkets && nowMs - this.cachedAllMarkets.atMs < 45_000) {
      return this.cachedAllMarkets.items;
    }
    const items = await this.client.fetchAllMarkets(MARKET_ACCOUNT_SIZE);
    this.cachedAllMarkets = { atMs: nowMs, items };
    return items;
  }

  private enrichMarket(
    publicKey: PublicKey,
    m: MarketAccount,
    snapshot: OracleSnapshot,
    nowSecs: number,
  ): EnrichedPulseMarket {
    const pdaStr = publicKey.toBase58();
    const name = decodeName(m.name);
    const endTs = m.endTs.toNumber();
    const startTs = m.startTs.toNumber();
    const state = marketState(m, nowSecs);
    const oracleSpec = parseOracleMarketName(name, endTs);
    const colScale = getCollateralDescriptor(
      m.collateralMint.toBase58(),
      this.config.clusterConfig.cluster,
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

    if (oracleSpec) {
      const consensus = snapshot[oracleSpec.asset];
      if (consensus && consensus.consensusPrice > 0) {
        spotPrice = consensus.consensusPrice;
        oracleQuorumMet = consensus.quorumMet;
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

    const proof = this.auditStore.findResolutionByMarket(pdaStr) ?? null;

    return {
      marketPda: pdaStr,
      name,
      authority: m.authority.toBase58(),
      collateralMint: m.collateralMint.toBase58(),
      isGroupLeg: !m.group.equals(PublicKey.default),
      isResolverAuthority: m.authority.equals(this.resolverPubkey),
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
      resolutionProof: proof,
      solscanUrl: solscanAccountUrl(pdaStr, this.config.clusterConfig.cluster),
    };
  }

  private enrichVault(
    publicKey: PublicKey,
    v: CommitmentVaultAccount,
    snapshot: OracleSnapshot,
    nowSecs: number,
  ): EnrichedPulseVault {
    const pdaStr = publicKey.toBase58();
    const name = decodeName(v.name);
    const state = vaultState(v, nowSecs);
    const oracleSpec = parseOracleMarketName(name, state.marketEndTs);
    const spotPrice =
      oracleSpec && snapshot[oracleSpec.asset]?.consensusPrice > 0
        ? snapshot[oracleSpec.asset].consensusPrice
        : null;
    const marketStr = v.market.equals(PublicKey.default) ? null : v.market.toBase58();

    return {
      vaultPda: pdaStr,
      name,
      authority: v.authority.toBase58(),
      collateralMint: v.collateralMint.toBase58(),
      isResolverAuthority: v.authority.equals(this.resolverPubkey),
      minTotalUsdc: state.minTotalUsdc,
      commitCount: v.commitCount,
      marketPda: marketStr,
      state,
      oracleSpec,
      spotPrice,
      solscanUrl: solscanAccountUrl(pdaStr, this.config.clusterConfig.cluster),
    };
  }

  async listMarkets(
    opts: { includeAll?: boolean; includeOracle?: boolean; collateralMint?: string } = {},
  ): Promise<EnrichedPulseMarket[]> {
    const nowSecs = Math.floor(Date.now() / 1000);
    const needGlobal = Boolean(opts.includeAll || opts.includeOracle);
    const [snapshot, rawMarkets] = await Promise.all([
      this.oracle.getSnapshot(false),
      needGlobal ? this.fetchAllDevnetMarketsCached() : this.fetchResolverMarkets(),
    ]);

    const enriched = rawMarkets.map(({ publicKey, account }) =>
      this.enrichMarket(publicKey, account, snapshot, nowSecs),
    );
    const expectedMint =
      opts.collateralMint?.trim() || this.config.clusterConfig.collateralMint.toBase58();

    if (opts.includeAll) {
      return selectOracleScopedMarkets(enriched, expectedMint, true);
    }
    if (opts.includeOracle) {
      return selectOracleScopedMarkets(enriched, expectedMint, false);
    }
    return selectOracleScopedMarkets(enriched, expectedMint, true);
  }

  async listVaults(
    opts: { includeAll?: boolean; collateralMint?: string } = {},
  ): Promise<EnrichedPulseVault[]> {
    const nowSecs = Math.floor(Date.now() / 1000);
    const [snapshot, allVaults] = await Promise.all([
      this.oracle.getSnapshot(false),
      this.client.fetchAllVaults(),
    ]);

    const enriched = allVaults.map(({ publicKey, account }) =>
      this.enrichVault(publicKey, account, snapshot, nowSecs),
    );
    const expectedMint =
      opts.collateralMint?.trim() || this.config.clusterConfig.collateralMint.toBase58();

    const filtered = opts.includeAll
      ? enriched
      : enriched.filter(
          (v) =>
            v.collateralMint === expectedMint &&
            (v.isResolverAuthority || v.oracleSpec !== null),
        );

    return filtered.sort((a, b) => b.state.marketEndTs - a.state.marketEndTs);
  }

  async createPulseMarket(input: CreatePulseMarketInput): Promise<{
    marketId: number;
    marketPda: string;
    name: string;
    initialPriceBps: number;
    depositUsdc: number;
    signature: string;
    solscanTx: string;
  }> {
    if (!isSupportedAsset(input.asset)) {
      throw new Error(`Unsupported asset: ${input.asset}`);
    }
    if (!Number.isFinite(input.strike) || input.strike <= 0) {
      throw new Error("Strike price must be a positive number");
    }
    if (
      !Number.isFinite(input.durationSecs) ||
      input.durationSecs < PROTOCOL_LIMITS.MIN_MARKET_DURATION_SECS
    ) {
      throw new Error(
        `Duration must be at least ${PROTOCOL_LIMITS.MIN_MARKET_DURATION_SECS} seconds (5 minutes)`,
      );
    }

    const consensus = await this.oracle.getAssetConsensus(input.asset, false);
    if (consensus.consensusPrice <= 0) {
      throw new Error(`No oracle price available for ${input.asset}`);
    }

    const nowSecs = Math.floor(Date.now() / 1000);
    const effectiveDurationSecs = safeMarketDurationSecs(input.durationSecs);
    const estimatedEndTs = nowSecs + effectiveDurationSecs;
    const name = formatPulseMarketName({
      asset: input.asset,
      operator: input.operator,
      strike: input.strike,
      durationSecs: input.durationSecs,
      endTs: estimatedEndTs,
    });

    const initialPriceBps = computeDigitalOptionBps({
      spot: consensus.consensusPrice,
      strike: input.strike,
      operator: input.operator,
      durationSecs: effectiveDurationSecs,
      annualVol: ORACLE_FEEDS[input.asset].defaultAnnualVol,
    });

    const targetMintStr =
      input.collateralMint?.trim() || this.config.clusterConfig.collateralMint.toBase58();
    const isWsol = targetMintStr === WSOL_MINT_STR;

    const depositUsdc =
      input.depositUsdc !== undefined && Number.isFinite(input.depositUsdc) && input.depositUsdc > 0
        ? input.depositUsdc
        : isWsol
          ? 0.1
          : this.config.defaultSeedLiquidityUsdc;

    let created: { marketId: number; marketPda: string; signature: string };
    if (isWsol) {
      const authority = this.resolverPubkey;
      const marketId = randomU48();
      const market = this.client.marketPda(marketId);
      const endTs = Math.floor(Date.now() / 1000) + effectiveDurationSecs;
      const userWsol = getAssociatedTokenAddressSync(NATIVE_MINT, authority);
      const lamports = toRaw(depositUsdc, 9);
      const ixs: TransactionInstruction[] = [
        ComputeBudgetProgram.setComputeUnitLimit({ units: CU.HEAVY }),
        createAssociatedTokenAccountIdempotentInstruction(
          authority,
          userWsol,
          authority,
          NATIVE_MINT,
        ),
        SystemProgram.transfer({
          fromPubkey: authority,
          toPubkey: userWsol,
          lamports,
        }),
        createSyncNativeInstruction(userWsol),
        await this.client.ix.initializeMarket({
          authority,
          marketId,
          endTs,
          name,
          initialPriceBps,
          collateralMint: NATIVE_MINT,
        }),
        await this.client.ix.depositLiquidity({
          signer: authority,
          market,
          amount: lamports,
          collateralMint: NATIVE_MINT,
        }),
        createCloseAccountInstruction(userWsol, authority, authority),
      ];
      const signature = await this.client.sendIxs(ixs);
      created = { marketId, marketPda: market.toBase58(), signature };
    } else {
      created = await this.client.send.createMarket({
        name,
        durationSecs: effectiveDurationSecs,
        initialPriceBps,
        depositUsdc,
        collateralMint: new PublicKey(targetMintStr),
      });
    }

    this.auditStore.addTrackedMarket(created.marketPda);
    this.cachedAllMarkets = null;

    return {
      marketId: created.marketId,
      marketPda: created.marketPda,
      name,
      initialPriceBps,
      depositUsdc,
      signature: created.signature,
      solscanTx: solscanTxUrl(created.signature, this.config.clusterConfig.cluster),
    };
  }

  async createPulseVault(input: CreatePulseVaultInput): Promise<{
    vaultId: number;
    vaultPda: string;
    name: string;
    signature: string;
    solscanTx: string;
  }> {
    if (!isSupportedAsset(input.asset)) {
      throw new Error(`Unsupported asset: ${input.asset}`);
    }
    if (!Number.isFinite(input.strike) || input.strike <= 0) {
      throw new Error("Strike price must be positive");
    }
    if (input.commitDurationSecs < PROTOCOL_LIMITS.MIN_VAULT_COMMIT_SECS) {
      throw new Error(
        `Commit duration must be at least ${PROTOCOL_LIMITS.MIN_VAULT_COMMIT_SECS} seconds`,
      );
    }
    if (input.marketDurationSecs < PROTOCOL_LIMITS.MIN_MARKET_DURATION_SECS) {
      throw new Error(
        `Market duration must be at least ${PROTOCOL_LIMITS.MIN_MARKET_DURATION_SECS} seconds`,
      );
    }
    const targetMintStr =
      input.collateralMint?.trim() || this.config.clusterConfig.collateralMint.toBase58();
    const isWsol = targetMintStr === WSOL_MINT_STR;
    const minFloor = isWsol ? 0.01 : 1;
    if (!Number.isFinite(input.minTotalUsdc) || input.minTotalUsdc < minFloor) {
      throw new Error(`minTotalUsdc must be at least ${minFloor}`);
    }

    const nowSecs = Math.floor(Date.now() / 1000);
    const totalLifetimeSecs =
      Math.floor(input.commitDurationSecs) + Math.floor(input.marketDurationSecs);
    const name = formatPulseMarketName({
      asset: input.asset,
      operator: input.operator,
      strike: input.strike,
      durationSecs: Math.floor(input.marketDurationSecs),
      endTs: nowSecs + totalLifetimeSecs,
    });

    let created: { vaultId: number; vaultPda: string; signature: string };
    if (isWsol) {
      const anchorProvider = this.client.program?.provider as AnchorProvider | undefined;
      if (!anchorProvider) {
        throw new Error("Resolver AnchorProvider unavailable for wSOL vault creation");
      }
      const solClient = PmAmmClient.fromProvider(
        anchorProvider,
        this.client.programId,
        NATIVE_MINT,
      );
      const vaultId = randomU48();
      const ix = await solClient.ix.initializeVault({
        authority: this.resolverPubkey,
        vaultId,
        name,
        commitDurationSecs: Math.floor(input.commitDurationSecs),
        marketDurationSecs: Math.floor(input.marketDurationSecs),
        minTotal: toRaw(input.minTotalUsdc, 9),
      });
      const signature = await solClient.sendIxs([
        ComputeBudgetProgram.setComputeUnitLimit({ units: CU.DEFAULT }),
        ix,
      ]);
      created = { vaultId, vaultPda: solClient.vaultPda(vaultId).toBase58(), signature };
    } else {
      created = await this.client.send.createVault({
        name,
        commitDurationSecs: Math.floor(input.commitDurationSecs),
        marketDurationSecs: Math.floor(input.marketDurationSecs),
        minTotalUsdc: input.minTotalUsdc,
      });
    }

    this.auditStore.addTrackedVault(created.vaultPda);

    return {
      vaultId: created.vaultId,
      vaultPda: created.vaultPda,
      name,
      signature: created.signature,
      solscanTx: solscanTxUrl(created.signature, this.config.clusterConfig.cluster),
    };
  }

  async seedBalancedPulseMarkets(
    targetActiveCount = this.config.minActivePulseMarkets,
    seedLiquidityUsdc = this.config.defaultSeedLiquidityUsdc,
  ): Promise<Array<{ marketPda: string; name: string; signature: string }>> {
    const effectiveLiquidityUsdc = Math.max(1, seedLiquidityUsdc);
    const existing = await this.fetchResolverMarkets();
    const nowSecs = Math.floor(Date.now() / 1000);
    const activePulse = existing.filter(({ account }) => {
      if (account.resolved || account.endTs.toNumber() <= nowSecs + 60) return false;
      const spec = parseOracleMarketName(decodeName(account.name), account.endTs.toNumber());
      return spec !== null;
    });

    const needed = Math.max(0, targetActiveCount - activePulse.length);
    if (needed === 0) return [];

    const balances = await this.getBalances();
    const snapshot = await this.oracle.getSnapshot(true);

    const existingAssets = new Set<PulseAssetSymbol>();
    for (const { account } of activePulse) {
      const spec = parseOracleMarketName(decodeName(account.name), account.endTs.toNumber());
      if (spec) existingAssets.add(spec.asset);
    }

    const candidates = ORACLE_ASSET_LIST.filter((f) => !existingAssets.has(f.symbol)).concat(
      ORACLE_ASSET_LIST,
    );
    const durations = [300, 900, 1800, 3600]; // 5m, 15m, 30m, 1h
    const created: Array<{ marketPda: string; name: string; signature: string }> = [];

    let remainingSol = balances.sol;
    let remainingCol = balances.collateral;

    for (let i = 0; i < needed && i < candidates.length; i++) {
      if (remainingSol < 0.05 || remainingCol < effectiveLiquidityUsdc) {
        break;
      }
      const feed = candidates[i];
      const consensus = snapshot[feed.symbol];
      if (!consensus || !consensus.quorumMet || consensus.consensusPrice <= 0) continue;

      const durationSecs = durations[i % durations.length];
      // Slight directional tilt or ATM strike rounded cleanly to asset tick
      const strike = roundStrikeForAsset(feed.symbol, consensus.consensusPrice);
      const operator: OracleOperator = i % 2 === 0 ? ">=" : "<=";

      const res = await this.createPulseMarket({
        asset: feed.symbol,
        operator,
        strike,
        durationSecs,
        depositUsdc: effectiveLiquidityUsdc,
      });

      created.push({
        marketPda: res.marketPda,
        name: res.name,
        signature: res.signature,
      });

      remainingSol -= 0.045;
      remainingCol -= effectiveLiquidityUsdc;
    }

    return created;
  }

  async runTick(opts: { autoSeed?: boolean } = {}): Promise<KeeperTickReport> {
    if (this.inFlightTick) {
      return this.inFlightTick;
    }

    this.inFlightTick = this.executeTick(opts).finally(() => {
      this.inFlightTick = null;
    });
    return this.inFlightTick;
  }

  private async executeTick(opts: { autoSeed?: boolean }): Promise<KeeperTickReport> {
    const startedAt = Math.floor(Date.now() / 1000);
    const resolved: ResolutionProofRecord[] = [];
    const launchedVaults: Array<{ vaultPda: string; marketPda: string; signature: string }> = [];
    const seededMarkets: Array<{ marketPda: string; name: string; signature: string }> = [];
    const errors: string[] = [];

    let scannedMarkets = 0;
    let scannedVaults = 0;

    try {
      const [resolverMarkets, allVaults] = await Promise.all([
        this.fetchResolverMarkets(),
        this.client.fetchAllVaults(),
      ]);

      scannedMarkets = resolverMarkets.length;
      scannedVaults = allVaults.length;

      // 1. Auto-launch any ready oracle Commitment Vaults owned by resolver authority
      // (Since launched market authority inherits vault.authority, third-party vaults cannot be auto-resolved by this keeper)
      const nowSecs = Math.floor(Date.now() / 1000);
      for (const [k, exp] of this.cooldownUntil.entries()) {
        if (Date.now() >= exp) this.cooldownUntil.delete(k);
      }
      const launchCandidates = allVaults.filter(({ publicKey, account }) => {
        const vaultPdaStr = publicKey.toBase58();
        const cooldown = this.cooldownUntil.get(`launch:${vaultPdaStr}`) ?? 0;
        if (Date.now() < cooldown) return false;
        const vState = vaultState(account, nowSecs);
        const isOurs = account.authority.equals(this.resolverPubkey);
        return vState.canLaunch && isOurs;
      });

      if (launchCandidates.length > 0) {
        const balances = await this.getBalances().catch(() => ({ sol: 0, collateral: 0 }));
        let availableSol = balances.sol;
        for (const { publicKey, account } of launchCandidates) {
          const vaultPdaStr = publicKey.toBase58();
          if (availableSol < 0.03) {
            errors.push(
              `launchVault(${vaultPdaStr}): insufficient resolver SOL (${availableSol.toFixed(4)} SOL < 0.03 SOL)`,
            );
            this.cooldownUntil.set(`launch:${vaultPdaStr}`, Date.now() + 120_000);
            continue;
          }
          try {
            const anchorProvider = this.client.program?.provider as
              | AnchorProvider
              | undefined;
            const launchClient =
              this.client.collateralMint &&
              !account.collateralMint.equals(this.client.collateralMint) &&
              anchorProvider
                ? PmAmmClient.fromProvider(
                    anchorProvider,
                    this.client.programId,
                    account.collateralMint,
                  )
                : this.client;
            const launched = await launchClient.send.launchVaultMarket(publicKey);
            this.auditStore.addTrackedMarket(launched.marketPda);
            this.cooldownUntil.delete(`launch:${vaultPdaStr}`);
            this.cachedAllMarkets = null;
            availableSol -= 0.03;
            launchedVaults.push({
              vaultPda: vaultPdaStr,
              marketPda: launched.marketPda,
              signature: launched.signature,
            });
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            errors.push(`launchVault(${vaultPdaStr}): ${msg}`);
            this.cooldownUntil.set(`launch:${vaultPdaStr}`, Date.now() + 120_000);
          }
        }
      }

      // 2. Auto-resolve expired standalone oracle markets owned by resolver authority
      const dueMarkets = resolverMarkets.filter(({ publicKey, account }) => {
        if (account.resolved) return false;
        if (!account.authority.equals(this.resolverPubkey)) return false;
        if (!account.group.equals(PublicKey.default)) return false;
        if (account.endTs.toNumber() > nowSecs) return false;
        const cooldown = this.cooldownUntil.get(`resolve:${publicKey.toBase58()}`) ?? 0;
        if (Date.now() < cooldown) return false;
        const spec = parseOracleMarketName(
          decodeName(account.name),
          account.endTs.toNumber(),
        );
        return spec !== null;
      });

      if (dueMarkets.length > 0) {
        const freshSnapshot = await this.oracle.getSnapshot(true);

        for (const { publicKey, account } of dueMarkets) {
          const marketPdaStr = publicKey.toBase58();
          const name = decodeName(account.name);
          const endTs = account.endTs.toNumber();
          const spec = parseOracleMarketName(name, endTs);
          if (!spec) continue;

          const consensus = freshSnapshot[spec.asset];
          if (!consensus || !consensus.quorumMet) {
            errors.push(
              `resolve(${marketPdaStr}): oracle quorum not met for ${spec.asset} (${consensus?.reason ?? "unavailable"})`,
            );
            continue;
          }

          const winningSide = evaluateOracleOutcome(spec, consensus.consensusPrice);

          try {
            const txSignature = await this.client.send.resolveMarket(
              publicKey,
              winningSide,
            );
            const proof = this.auditStore.recordResolution({
              marketPda: marketPdaStr,
              marketName: name,
              asset: spec.asset,
              operator: spec.operator,
              strike: spec.strike,
              marketEndTs: endTs,
              resolvedAt: Math.floor(Date.now() / 1000),
              winningSide,
              consensusPrice: consensus.consensusPrice,
              spreadPct: consensus.spreadPct,
              txSignature,
              cluster: this.config.clusterConfig.cluster,
              sources: consensus.activeSources,
              staleSources: consensus.staleSources,
              consensusProofHash: consensus.proofHash,
            });
            resolved.push(proof);
            this.cooldownUntil.delete(`resolve:${marketPdaStr}`);
            this.cachedAllMarkets = null;
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            errors.push(`resolve(${marketPdaStr}): ${msg}`);
            this.cooldownUntil.set(`resolve:${marketPdaStr}`, Date.now() + 60_000);
          }
        }
      }

      // 3. Optional auto-seeding when active Pulse market count drops below floor
      if (opts.autoSeed && this.config.minActivePulseMarkets > 0) {
        const seeded = await this.seedBalancedPulseMarkets(
          this.config.minActivePulseMarkets,
          this.config.defaultSeedLiquidityUsdc,
        );
        seededMarkets.push(...seeded);
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }

    const report: KeeperTickReport = {
      startedAt,
      finishedAt: Math.floor(Date.now() / 1000),
      scannedMarkets,
      scannedVaults,
      resolved,
      launchedVaults,
      seededMarkets,
      errors,
    };
    this.lastTickReport = report;
    return report;
  }
}
