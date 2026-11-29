import fs from "node:fs";
import path from "node:path";
import { AnchorProvider, Wallet, utils } from "@anchor-lang/core";
import { PmAmmClient } from "@pm-amm/sdk";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { DEVNET_FAUCET_URL, type ClusterConfig } from "@predict-pulse/shared";

export interface WalletBalances {
  sol: number;
  collateral: number;
}

export function parseSecretKeyString(rawSecret: string): Keypair {
  const trimmed = rawSecret.trim();
  if (!trimmed) {
    throw new Error("Secret key string is empty");
  }
  if (trimmed.startsWith("[")) {
    const secret = JSON.parse(trimmed) as unknown;
    if (
      !Array.isArray(secret) ||
      secret.length < 32 ||
      secret.some((n) => typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 255)
    ) {
      throw new Error("Invalid JSON secret key byte array");
    }
    const bytes = Uint8Array.from(secret);
    return bytes.length === 32 ? Keypair.fromSeed(bytes) : Keypair.fromSecretKey(bytes);
  }
  const decoded = utils.bytes.bs58.decode(trimmed);
  if (decoded.length === 32) {
    return Keypair.fromSeed(decoded);
  }
  return Keypair.fromSecretKey(decoded);
}

export function loadOrCreateResolverKeypair(
  walletPath: string,
  privateKeySecret?: string,
): {
  keypair: Keypair;
  created: boolean;
  source: "env" | "file" | "generated";
} {
  if (privateKeySecret && privateKeySecret.trim()) {
    return {
      keypair: parseSecretKeyString(privateKeySecret),
      created: false,
      source: "env",
    };
  }

  if (fs.existsSync(walletPath)) {
    const raw = fs.readFileSync(walletPath, "utf8").trim();
    const secret = JSON.parse(raw) as number[];
    if (!Array.isArray(secret) || secret.length < 32) {
      throw new Error(`Invalid keypair JSON in ${walletPath}`);
    }
    return {
      keypair: Keypair.fromSecretKey(Uint8Array.from(secret)),
      created: false,
      source: "file",
    };
  }

  fs.mkdirSync(path.dirname(walletPath), { recursive: true });
  const keypair = Keypair.generate();
  fs.writeFileSync(
    walletPath,
    JSON.stringify(Array.from(keypair.secretKey)),
    { mode: 0o600 },
  );
  return { keypair, created: true, source: "generated" };
}

export async function getWalletBalances(
  connection: Connection,
  owner: PublicKey,
  collateralMint: PublicKey,
): Promise<WalletBalances> {
  const ata = getAssociatedTokenAddressSync(collateralMint, owner);
  const [lamports, collateral] = await Promise.all([
    connection.getBalance(owner, "confirmed"),
    connection
      .getTokenAccountBalance(ata, "confirmed")
      .then((res) => Number(res.value.uiAmount ?? 0))
      .catch(() => 0),
  ]);
  return {
    sol: lamports / LAMPORTS_PER_SOL,
    collateral,
  };
}

export async function ensureDevnetResolverFunded(
  connection: Connection,
  owner: PublicKey,
  clusterConfig: ClusterConfig,
): Promise<{
  balances: WalletBalances;
  faucetCalled: boolean;
  faucetOk: boolean;
  message?: string;
}> {
  const before = await getWalletBalances(
    connection,
    owner,
    clusterConfig.collateralMint,
  );

  if (clusterConfig.isMainnet) {
    return { balances: before, faucetCalled: false, faucetOk: true };
  }

  if (before.sol >= 0.05 && before.collateral >= 20) {
    return { balances: before, faucetCalled: false, faucetOk: true };
  }

  try {
    const res = await fetch(DEVNET_FAUCET_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: owner.toBase58() }),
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
      return {
        balances: before,
        faucetCalled: true,
        faucetOk: false,
        message: body.error ?? `Faucet HTTP ${res.status}`,
      };
    }
    if (body.signature) {
      try {
        await connection.confirmTransaction(body.signature, "confirmed");
      } catch {
        // Non-fatal: faucet tx may already be confirmed even if WS confirm timed out
      }
    }
    const after = await getWalletBalances(
      connection,
      owner,
      clusterConfig.collateralMint,
    );
    const note = body.solSkipped
      ? `tx=${body.signature ?? "ok"} (SOL skipped: ${body.solSkipped} — fund via https://faucet.solana.com)`
      : body.signature;
    return {
      balances: after,
      faucetCalled: true,
      faucetOk: true,
      message: note,
    };
  } catch (err) {
    return {
      balances: before,
      faucetCalled: true,
      faucetOk: false,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export function createResolverClient(
  clusterConfig: ClusterConfig,
  keypair: Keypair,
): { connection: Connection; client: PmAmmClient; provider: AnchorProvider } {
  const connection = new Connection(clusterConfig.rpcUrl, "confirmed");
  const wallet = new Wallet(keypair);
  const provider = new AnchorProvider(connection, wallet, {
    commitment: "confirmed",
    preflightCommitment: "confirmed",
  });
  const client = PmAmmClient.fromProvider(
    provider,
    clusterConfig.programId,
    clusterConfig.collateralMint,
  );
  return { connection, client, provider };
}
