import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  OracleConsensusResult,
  OracleOperator,
  PulseAssetSymbol,
  SolanaCluster,
} from "@predict-pulse/shared";

export interface ResolutionProofRecord {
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
  cluster: SolanaCluster;
  sources: OracleConsensusResult["activeSources"];
  staleSources: OracleConsensusResult["staleSources"];
  consensusProofHash: string;
  sha256Proof: string;
}

export interface PersistedAuditData {
  version: 1;
  resolutions: ResolutionProofRecord[];
  trackedMarkets: string[];
  trackedVaults: string[];
}

export class AuditStore {
  private data: PersistedAuditData;

  constructor(private readonly filePath: string) {
    this.data = this.load();
  }

  private load(): PersistedAuditData {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as Partial<PersistedAuditData>;
        return {
          version: 1,
          resolutions: Array.isArray(parsed.resolutions) ? parsed.resolutions : [],
          trackedMarkets: Array.isArray(parsed.trackedMarkets) ? parsed.trackedMarkets : [],
          trackedVaults: Array.isArray(parsed.trackedVaults) ? parsed.trackedVaults : [],
        };
      }
    } catch {
      // Fall back to empty store if corrupted
    }
    return { version: 1, resolutions: [], trackedMarkets: [], trackedVaults: [] };
  }

  private save(): void {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), "utf8");
    fs.renameSync(tmp, this.filePath);
  }

  addTrackedMarket(marketPda: string): void {
    if (!this.data.trackedMarkets.includes(marketPda)) {
      this.data.trackedMarkets.push(marketPda);
      this.save();
    }
  }

  addTrackedVault(vaultPda: string): void {
    if (!this.data.trackedVaults.includes(vaultPda)) {
      this.data.trackedVaults.push(vaultPda);
      this.save();
    }
  }

  getTrackedMarkets(): string[] {
    return [...this.data.trackedMarkets];
  }

  getTrackedVaults(): string[] {
    return [...this.data.trackedVaults];
  }

  getResolutions(): ResolutionProofRecord[] {
    return [...this.data.resolutions].sort((a, b) => b.resolvedAt - a.resolvedAt);
  }

  findResolutionByMarket(marketPda: string): ResolutionProofRecord | undefined {
    return this.data.resolutions.find((r) => r.marketPda === marketPda);
  }

  recordResolution(input: Omit<ResolutionProofRecord, "id" | "sha256Proof">): ResolutionProofRecord {
    const existing = this.findResolutionByMarket(input.marketPda);
    if (existing) return existing;

    const canonicalPayload = JSON.stringify({
      marketPda: input.marketPda,
      marketName: input.marketName,
      asset: input.asset,
      operator: input.operator,
      strike: input.strike,
      marketEndTs: input.marketEndTs,
      resolvedAt: input.resolvedAt,
      winningSide: input.winningSide,
      consensusPrice: input.consensusPrice,
      txSignature: input.txSignature,
      sources: input.sources.map((s) => ({
        source: s.source,
        price: s.price,
        timestamp: s.timestamp,
      })),
    });

    const sha256Proof = crypto
      .createHash("sha256")
      .update(canonicalPayload)
      .digest("hex");

    const record: ResolutionProofRecord = {
      ...input,
      id: `${input.asset}-${input.resolvedAt}-${sha256Proof.slice(0, 8)}`,
      sha256Proof,
    };

    this.data.resolutions.unshift(record);
    this.addTrackedMarket(input.marketPda);
    this.save();
    return record;
  }
}
