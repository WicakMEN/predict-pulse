# PredictPulse

**Micro-Duration Crypto Price Prediction Markets & Crowd Liquidity Vaults on Solana pm-AMM with Verifiable Multi-Oracle Auto-Resolution**

Built for the **Solana Perps & Prediction Markets Hackathon** and the **Spark `$PREDICT` pm-AMM Bounty**.

---

## Why PredictPulse?

Traditional prediction markets focus on multi-week binary events with manual resolution and stale constant-product AMMs (`x * y = k`). **PredictPulse** unlocks **5–60 minute crypto price markets** (`SOL`, `BTC`, `ETH`, `JUP`) by combining three primitives:

1. **Dynamic Time-Decaying Liquidity (`@pm-amm/sdk`)**:
   Uses Paradigm's pm-AMM curve $P = \Phi\left(\frac{y - x}{L_{\text{eff}}}\right)$ with $L_{\text{eff}}(t) = L_0\sqrt{T - t}$. Uniform loss-versus-rebalancing (LVR) protects liquidity providers near short-duration expiry, while continuous $dC_t$ accrual streams reserves back to LPs.
2. **Autonomous Verifiable Multi-Oracle Consensus (`apps/oracle-resolver`)**:
   Solves the manual `resolveMarket` limitation in `@pm-amm/sdk`. Deterministic predicates are encoded inside the 64-byte on-chain `Market.name` (e.g., `PULSE SOL >= $70.50 @ 15m [1795879000]`). After expiry, the keeper aggregates:
   - **Pyth On-Chain `PriceUpdateV2`** (zero-dependency `DataView` decoder; batched `getMultipleAccountsInfo` across primary RPC + optional Mainnet Pyth RPC)
   - **Pyth Hermes v2** (optional `PYTH_API_KEY` for VAA proofs)
   - **Jupiter Price API v3**
   - **DeFiLlama Coins API**
   - **CoinGecko Simple Price API**
   
   Stale feeds (`>300s` old) and excessive spread divergence (`>3.5%`) are rejected before taking the median, settling on-chain, and persisting a **SHA-256 consensus proof** in `apps/oracle-resolver/data/resolutions.json`.
3. **Black-Scholes Digital Option Seeding & Crowd Commitment Vaults**:
   - **Option Pricing Bridge**: Initial market odds are calibrated via Black-Scholes binary digital option probability $P_{\text{YES}} = \Phi(d_2)$ using `capitalPhi` from `@pm-amm/sdk`.
   - **Commitment Vaults**: Communities can crowdfund liquidity via `createVault` → `vaultCommit` → permissionless `launchVaultMarket` → `claimCommitter` (receiving LP shares proportional to their commitment).
   - **Zero-Friction Judge UX**: One-tap auto-funded Devnet Burner Wallet (`localStorage`, Phantom-exportable Base58) alongside full Solana Wallet Adapter support (`Phantom` / `Solflare`).

---

## Monorepo Layout

```text
predict-pulse/
├── packages/shared/           # Cluster config, 64-byte predicate codec, Pyth PriceUpdateV2 decoder,
│                              # multi-oracle consensus & spread guard, pm-AMM quote/vault math
├── apps/oracle-resolver/      # Express REST API + Autonomous Keeper + CLI (seed / launch / resolve)
└── apps/web/                  # Vite + React 18 + Tailwind v4 trading & LP terminal
```

---

## Quick Start

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment (Optional — Works Out of the Box on Devnet)
```bash
cp .env.example .env
```
Key variables in `.env`:
- `SOLANA_CLUSTER`: `devnet` (default, mUSDC `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`) or `mainnet-beta` (Circle USDC `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`).
- `SOLANA_RPC_URL` / `VITE_RPC_URL`: Swap between Public Devnet, **OrbitFlare**, **Helius**, or **QuickNode** with zero code changes.
- `PYTH_API_KEY`: Optional; enables Pyth Hermes VAA feed alongside on-chain Pyth `PriceUpdateV2` + Jupiter v3 + DeFiLlama + CoinGecko.

### 3. Lint, Typecheck, Build & Run Full Test Suite
```bash
npm run lint
npm run typecheck
npm run build
npm test
```

### 4. Start the Oracle Resolver & Frontend
Terminal 1 (Oracle Keeper + REST API on `http://localhost:8787`):
```bash
npm run dev:resolver
```

Terminal 2 (Web App on `http://localhost:5173`):
```bash
npm run dev:web
```

### 5. CLI Commands (Resolver Wallet)
```bash
# Check resolver wallet SOL & mUSDC balances (+ manual faucet instructions)
npm run fund-check

# Verify live resolver API health (/health, /api/prices, /api/markets, /api/vaults)
npm run health-check

# Inspect live multi-oracle consensus, markets, and vaults
npx tsx apps/oracle-resolver/src/cli.ts status

# Seed 3 micro-duration markets across SOL / BTC / ETH / JUP
npm run seed

# Open an oracle-backed Commitment Vault
npm run seed-vault

# Run a single keeper launch & resolution cycle
npm run resolve-once
```

---

## On-Chain Protocol Constants

- **pm-AMM Program ID (Devnet & Mainnet)**: `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`
- **Devnet Collateral (`mUSDC`, 6 decimals)**: `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`
- **Mainnet Collateral (`USDC`, 6 decimals)**: `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`
- **Devnet Faucet**: `https://pm-amm-devnet.vercel.app/api/faucet`

> **Note on Devnet SOL**: If the pm-AMM devnet faucet reports `solSkipped: "reserve"`, the resolver or burner wallet receives `1,000 mUSDC` and needs ~`0.05` devnet SOL for account rent/fees via `https://faucet.solana.com` or an imported Phantom devnet wallet.

---

## Deployment Checklist

1. **1-Command Vercel Frontend Deploy (`apps/web` via root `vercel.json`)**:
   ```bash
   npx vercel --prod
   ```
   The root [`vercel.json`](./vercel.json) is preconfigured for this npm-workspaces monorepo (`npm run build:shared && npm run build:web` -> `apps/web/dist` with SPA rewrites). On any remote HTTPS origin where `VITE_RESOLVER_URL` is omitted, the frontend automatically boots in **Direct RPC Mode** (zero localhost mixed-content errors) using direct on-chain pm-AMM reads + client-side multi-oracle consensus. Optionally set `VITE_SOLANA_CLUSTER`, `VITE_RPC_URL`, and `VITE_RESOLVER_URL` in Vercel Project Environment Variables.
2. **Oracle Keeper (`apps/oracle-resolver`)**: Deploy via [`apps/oracle-resolver/Dockerfile`](./apps/oracle-resolver/Dockerfile) on Fly.io / Railway / Render / VPS (`npm run build:shared && npm run build:resolver && npm run start:resolver`). Set `RESOLVER_PRIVATE_KEY` (Base58 or JSON array) in cloud secrets so the resolver identity persists across container restarts, and optionally mount a volume for `apps/oracle-resolver/data/resolutions.json`.
3. **Hackathon Submission & Build-in-Public Guide**: See [`SUBMISSION.md`](./SUBMISSION.md).
