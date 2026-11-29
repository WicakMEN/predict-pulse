/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SOLANA_CLUSTER?: string;
  readonly VITE_RPC_URL?: string;
  readonly VITE_MAINNET_PYTH_RPC_URL?: string;
  readonly VITE_PM_AMM_PROGRAM_ID?: string;
  readonly VITE_COLLATERAL_MINT?: string;
  readonly VITE_RESOLVER_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
