import { AnchorProvider } from "@anchor-lang/core";
import { PmAmmClient } from "@pm-amm/sdk";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  Transaction,
  VersionedTransaction,
} from "@solana/web3.js";
import { DEVNET_FAUCET_URL, type ClusterConfig } from "@predict-pulse/shared";
import bs58 from "bs58";

export const DEFAULT_BURNER_STORAGE_KEY = "predict-pulse-burner-v1";

export const LOW_BALANCES = {
  sol: 0.003,
  usdc: 10,
};

export interface BurnerBalances {
  sol: number;
  usdc: number;
}

export type FundBurnerResult =
  | {
      funded: true;
      signature: string;
      usdc: number;
      sol: number;
      solSkipped?: string;
    }
  | {
      funded: false;
      reason: string;
      retryAfterSecs?: number;
    };

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getStorage(storage?: StorageLike): StorageLike {
  if (storage) return storage;
  return globalThis.localStorage;
}

export function loadOrCreateBurner(
  storageKey = DEFAULT_BURNER_STORAGE_KEY,
  storage?: StorageLike,
): Keypair {
  const store = getStorage(storage);
  const saved = store.getItem(storageKey);
  if (saved) {
    try {
      return Keypair.fromSecretKey(bs58.decode(saved));
    } catch {
      // Corrupted key; generate fresh replacement
    }
  }
  const kp = Keypair.generate();
  store.setItem(storageKey, bs58.encode(kp.secretKey));
  return kp;
}

export function exportBurner(
  storageKey = DEFAULT_BURNER_STORAGE_KEY,
  storage?: StorageLike,
): string | null {
  return getStorage(storage).getItem(storageKey);
}

export function importBurner(
  secretInput: string,
  storageKey = DEFAULT_BURNER_STORAGE_KEY,
  storage?: StorageLike,
): Keypair {
  const trimmed = secretInput.trim();
  if (!trimmed) {
    throw new Error("Secret key cannot be empty");
  }
  let kp: Keypair;
  if (trimmed.startsWith("[")) {
    const parsed = JSON.parse(trimmed) as unknown;
    if (
      !Array.isArray(parsed) ||
      parsed.length < 32 ||
      parsed.some((n) => typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 255)
    ) {
      throw new Error("Invalid JSON keypair byte array");
    }
    const bytes = Uint8Array.from(parsed);
    kp = bytes.length === 32 ? Keypair.fromSeed(bytes) : Keypair.fromSecretKey(bytes);
  } else {
    const decoded = bs58.decode(trimmed);
    kp = decoded.length === 32 ? Keypair.fromSeed(decoded) : Keypair.fromSecretKey(decoded);
  }
  getStorage(storage).setItem(storageKey, bs58.encode(kp.secretKey));
  return kp;
}

export function resetBurner(
  storageKey = DEFAULT_BURNER_STORAGE_KEY,
  storage?: StorageLike,
): void {
  getStorage(storage).removeItem(storageKey);
}

export async function getBurnerBalances(
  connection: Connection,
  owner: PublicKey,
  collateralMint: PublicKey,
): Promise<BurnerBalances> {
  const ata = getAssociatedTokenAddressSync(collateralMint, owner);
  const [lamports, usdc] = await Promise.all([
    connection.getBalance(owner, "confirmed"),
    connection
      .getTokenAccountBalance(ata, "confirmed")
      .then((b) => Number(b.value.uiAmount ?? 0))
      .catch(() => 0),
  ]);
  return {
    sol: lamports / LAMPORTS_PER_SOL,
    usdc,
  };
}

export async function fundBurner(
  connection: Connection,
  owner: PublicKey,
): Promise<FundBurnerResult> {
  try {
    const res = await fetch(DEVNET_FAUCET_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: owner.toBase58(), role: "player" }),
      signal: AbortSignal.timeout(8000),
    });
    const body = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      signature?: string;
      amount?: number;
      sol?: number;
      solSkipped?: string;
      error?: string;
    };
    if (!res.ok || body.ok === false) {
      const retry = Number(res.headers.get("Retry-After")) || undefined;
      return {
        funded: false,
        reason: body.error ?? `Faucet HTTP ${res.status}`,
        retryAfterSecs: retry,
      };
    }
    if (body.signature) {
      try {
        await connection.confirmTransaction(body.signature, "confirmed");
      } catch {
        // Confirmation WS timeouts should not mask an accepted faucet drip
      }
    }
    return {
      funded: true,
      signature: body.signature ?? "",
      usdc: body.amount ?? 1000,
      sol: body.sol ?? 0,
      solSkipped: body.solSkipped,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { funded: false, reason: `Faucet unreachable (${msg})` };
  }
}

export async function ensureBurnerFunded(
  connection: Connection,
  owner: PublicKey,
  clusterConfig: ClusterConfig,
): Promise<{
  balances: BurnerBalances;
  fund: FundBurnerResult | null;
}> {
  const before = await getBurnerBalances(
    connection,
    owner,
    clusterConfig.collateralMint,
  );
  if (clusterConfig.isMainnet) {
    return { balances: before, fund: null };
  }
  if (before.sol >= LOW_BALANCES.sol && before.usdc >= LOW_BALANCES.usdc) {
    return { balances: before, fund: null };
  }
  const fund = await fundBurner(connection, owner);
  const after = fund.funded
    ? await getBurnerBalances(connection, owner, clusterConfig.collateralMint)
    : before;
  return { balances: after, fund };
}

export function keypairAnchorWallet(kp: Keypair) {
  const sign = <T extends Transaction | VersionedTransaction>(tx: T): T => {
    if (tx instanceof VersionedTransaction) {
      tx.sign([kp]);
    } else {
      tx.partialSign(kp);
    }
    return tx;
  };
  return {
    publicKey: kp.publicKey,
    payer: kp,
    signTransaction: async <T extends Transaction | VersionedTransaction>(tx: T) =>
      sign(tx),
    signAllTransactions: async <T extends Transaction | VersionedTransaction>(
      txs: T[],
    ) => txs.map(sign),
  };
}

export function createBurnerClient(
  connection: Connection,
  kp: Keypair,
  clusterConfig: ClusterConfig,
): PmAmmClient {
  const provider = new AnchorProvider(connection, keypairAnchorWallet(kp), {
    commitment: "confirmed",
  });
  return PmAmmClient.fromProvider(
    provider,
    clusterConfig.programId,
    clusterConfig.collateralMint,
  );
}
