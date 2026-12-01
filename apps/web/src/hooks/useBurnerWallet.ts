import { useCallback, useEffect, useMemo, useState } from "react";
import { Connection, Keypair } from "@solana/web3.js";
import type { PmAmmClient } from "@pm-amm/sdk";
import type { ClusterConfig } from "@predict-pulse/shared";
import {
  DEFAULT_BURNER_STORAGE_KEY,
  type BurnerBalances,
  type FundBurnerResult,
  createBurnerClient,
  ensureBurnerFunded,
  exportBurner,
  fundBurner,
  getBurnerBalances,
  importBurner,
  loadOrCreateBurner,
  resetBurner,
} from "../lib/burner";

export type BurnerStatus = "loading" | "funding" | "ready" | "error";

export function useBurnerWallet(
  clusterConfig: ClusterConfig,
  storageKey = DEFAULT_BURNER_STORAGE_KEY,
) {
  const connection = useMemo(
    () => new Connection(clusterConfig.rpcUrl, "confirmed"),
    [clusterConfig.rpcUrl],
  );
  const [keypair, setKeypair] = useState<Keypair | null>(null);
  const [balances, setBalances] = useState<BurnerBalances | null>(null);
  const [status, setStatus] = useState<BurnerStatus>("loading");
  const [error, setError] = useState<string | null>(null);
  const [lastFund, setLastFund] = useState<FundBurnerResult | null>(null);

  useEffect(() => {
    setKeypair(loadOrCreateBurner(storageKey));
  }, [storageKey]);

  const client: PmAmmClient | null = useMemo(
    () => (keypair ? createBurnerClient(connection, keypair, clusterConfig) : null),
    [connection, keypair, clusterConfig],
  );

  useEffect(() => {
    if (!keypair) return;
    let cancelled = false;

    // In SOL-collateral mode, read balances directly without re-triggering the mUSDC faucet
    if (clusterConfig.isNativeSolCollateral) {
      getBurnerBalances(connection, keypair.publicKey, clusterConfig.collateralMint)
        .then((b) => {
          if (cancelled) return;
          setBalances(b);
          setError(null);
          setStatus("ready");
        })
        .catch((err) => {
          if (cancelled) return;
          setError(err instanceof Error ? err.message : String(err));
          setStatus("error");
        });
      return () => {
        cancelled = true;
      };
    }

    setStatus("funding");
    ensureBurnerFunded(connection, keypair.publicKey, clusterConfig)
      .then(({ balances: b, fund }) => {
        if (cancelled) return;
        setBalances(b);
        setLastFund(fund);
        const bothEmpty = b.sol === 0 && b.usdc === 0;
        if (!clusterConfig.isMainnet && fund && !fund.funded && bothEmpty) {
          setError(fund.reason);
          setStatus("error");
        } else {
          setError(null);
          setStatus("ready");
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        setStatus("error");
      });

    return () => {
      cancelled = true;
    };
  }, [connection, keypair, clusterConfig]);

  const refresh = useCallback(async () => {
    if (!keypair) return;
    const b = await getBurnerBalances(
      connection,
      keypair.publicKey,
      clusterConfig.collateralMint,
    );
    setBalances(b);
  }, [connection, keypair, clusterConfig.collateralMint]);

  const refill = useCallback(async (): Promise<FundBurnerResult | null> => {
    if (!keypair || clusterConfig.isMainnet) return null;
    const res = await fundBurner(connection, keypair.publicKey);
    setLastFund(res);
    const updated = await getBurnerBalances(
      connection,
      keypair.publicKey,
      clusterConfig.collateralMint,
    ).catch(() => null);
    if (updated) {
      setBalances(updated);
    }
    if (res.funded || (updated && (updated.sol > 0 || updated.usdc > 0))) {
      setError(null);
      setStatus("ready");
    }
    return res;
  }, [connection, keypair, clusterConfig.isMainnet, clusterConfig.collateralMint]);

  const publicKey = useMemo(() => keypair?.publicKey ?? null, [keypair]);

  return {
    publicKey,
    client,
    connection,
    balances,
    status,
    error,
    lastFund,
    refresh,
    refill,
    exportKey: () => exportBurner(storageKey),
    importKey: (secret: string) => setKeypair(importBurner(secret, storageKey)),
    reset: () => {
      resetBurner(storageKey);
      setKeypair(loadOrCreateBurner(storageKey));
    },
  };
}
