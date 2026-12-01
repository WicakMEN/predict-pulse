# PredictPulse

![PredictPulse — Micro-Duration Crypto Prediction Markets on Solana pm-AMM](./apps/web/public/og-cover.png)

**Micro-Duration (5–60 Min) Crypto Price Prediction Markets & Crowd Liquidity Vaults on Solana pm-AMM with Verifiable Multi-Oracle Auto-Resolution and Dual Collateral (`USDC` + Native `◎ SOL`)**

Built for the **Solana Perps & Prediction Markets Hackathon** and the **Spark `$PREDICT` pm-AMM Bounty**.

- **Live App (1-Tap Free Devnet Demo + Mainnet-Beta):** https://predict-pulse.vercel.app/
- **Video Demo (1m 25s, Live On-Chain Devnet Txs):** https://youtu.be/GAKrTAkejY8
- **Solana pm-AMM Program ID:** `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`
- **Automated Test Suite:** `55 / 55` passing (`@predict-pulse/shared` 26, `@predict-pulse/oracle-resolver` 9, `@predict-pulse/web` 20)

---

## Why PredictPulse?

Traditional prediction markets focus on multi-week binary events with manual resolution and constant-product AMMs (`x * y = k`). **PredictPulse** unlocks **5–60 minute crypto price markets** (`SOL`, `BTC`, `ETH`, `JUP`) by combining four primitives:

1. **Dynamic Time-Decaying Liquidity (`@pm-amm/sdk`)**:
   Uses Paradigm's pm-AMM curve $P = \Phi\left(\frac{y - x}{L_{\text{eff}}}\right)$ with $L_{\text{eff}}(t) = L_0\sqrt{T - t}$. Uniform loss-versus-rebalancing (LVR) protects liquidity providers near short-duration expiry, while continuous $dC_t$ accrual streams reserves back to LPs.
2. **Autonomous Verifiable Multi-Oracle Consensus (`apps/oracle-resolver`)**:
   Solves the manual `resolveMarket` limitation in `@pm-amm/sdk`. Deterministic predicates are encoded inside the 64-byte on-chain `Market.name` (e.g., `PULSE SOL >= $73.00 @ 1h [1796138304]`). After expiry, the keeper aggregates:
   - **Pyth On-Chain `PriceUpdateV2`** (zero-dependency `DataView` decoder; batched `getMultipleAccountsInfo` across primary RPC + optional Mainnet Pyth RPC)
   - **Pyth Hermes v2** (optional `PYTH_API_KEY` for VAA proofs)
   - **Jupiter Price API v3**
   - **DeFiLlama Coins API**
   - **CoinGecko Simple Price API**

   Stale feeds (`>300s` old) and excessive spread divergence (`>3.5%`) are rejected before taking the median, settling on-chain, and persisting a **SHA-256 consensus proof** in `apps/oracle-resolver/data/resolutions.json`.
3. **Dual-Collateral Trading: `USDC / mUSDC` & Native `◎ SOL` (`apps/web/src/lib/collateral-tx.ts`)**:
   - Switch live between **6-decimal `mUSDC`/`USDC`** pools and **9-decimal `◎ SOL` (wSOL)** pools straight from the header or Launch Studio with zero page reload.
   - **Atomic 1-Tx Auto-Wrap / Unwrap:** Buying YES/NO, depositing LP, or launching SOL markets automatically wraps only the native SOL deficit into wSOL in the same transaction; selling shares, claiming winnings, redeeming pairs, or refunding vaults atomically unwraps wSOL back into native SOL in the user's wallet.
4. **Black-Scholes `Φ(d₂)` Fair Odds Seeding, Commitment Vaults & Zero-Friction UX**:
   - **Option Pricing Bridge:** Initial market odds are calibrated via Black-Scholes binary digital option probability $P_{\text{YES}} = \Phi(d_2)$ using `capitalPhi` from `@pm-amm/sdk`.
   - **Commitment Vaults:** Communities crowdfund liquidity via `createVault` → `vaultCommit` → permissionless `launchVaultMarket` → `claimCommitter` (or 1:1 refund if underfunded).
   - **Zero-Friction Judge UX:** 1-tap auto-funded Devnet Burner Wallet (`localStorage`, Phantom-exportable Base58) alongside Phantom & Solflare Wallet Adapter, zoomable dual-tone live chart (`1m`–`ALL`, `8x` zoom, entry markers), instant search/sort, and Dark & Daylight Light themes.

---

## Monorepo Layout

```text
predict-pulse/
├── packages/shared/           # Cluster & multi-collateral config (6dp USDC + 9dp wSOL),
│                              # 64-byte predicate codec, Pyth PriceUpdateV2 decoder,
│                              # multi-oracle consensus & spread guard, pm-AMM quote/vault math
├── apps/oracle-resolver/      # Express REST API + Autonomous Keeper + CLI (seed / launch / resolve)
├── apps/web/                  # Vite + React 18 + Tailwind v4 trading & LP terminal (code-split)
├── render.yaml                # 1-click free Docker Blueprint for hosting apps/oracle-resolver
└── vercel.json                # Zero-config monorepo frontend deploy for apps/web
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
- `SOLANA_CLUSTER`: `devnet` (default, mUSDC `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ` + wSOL) or `mainnet-beta` (Circle USDC `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` + wSOL).
- `SOLANA_RPC_URL` / `VITE_RPC_URL`: Swap between Public Devnet, **OrbitFlare**, **Helius**, or **QuickNode** with zero code changes (or paste directly inside the in-app RPC modal).
- `PYTH_API_KEY`: Optional; enables Pyth Hermes VAA feed alongside on-chain Pyth `PriceUpdateV2` + Jupiter v3 + DeFiLlama + CoinGecko.

### 3. Lint, Typecheck, Build & Run Full Test Suite (`55 / 55`)
```bash
npm run lint
npm run typecheck
npm run build
npm test
```

### 4. Start the Oracle Resolver & Frontend Locally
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
- **Devnet Stable Collateral (`mUSDC`, 6 decimals)**: `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`
- **Mainnet Stable Collateral (`USDC`, 6 decimals)**: `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`
- **Native SOL Collateral (`wSOL`, 9 decimals, Devnet & Mainnet)**: `So11111111111111111111111111111111111111112`
- **Devnet Faucet**: `https://pm-amm-devnet.vercel.app/api/faucet`

---

## Deployment Checklist

1. **Vercel Frontend (`apps/web` via root `vercel.json`)**:
   Import this repo on Vercel with Root Directory `./` and Preset `Other` (uses [`vercel.json`](./vercel.json)). On hosted HTTPS without `VITE_RESOLVER_URL`, the app automatically runs in **Direct RPC Mode** (on-chain pm-AMM + client-side multi-oracle consensus).
2. **Hosted Oracle Keeper (`apps/oracle-resolver` via root `render.yaml`)**:
   On [Render.com](https://render.com) → **New → Blueprint** → select this repo (`render.yaml` deploys [`apps/oracle-resolver/Dockerfile`](./apps/oracle-resolver/Dockerfile) on the free Docker tier). Paste your funded resolver wallet key into `RESOLVER_PRIVATE_KEY`, then set `VITE_RESOLVER_URL=https://<your-render-service>.onrender.com` in Vercel and redeploy to activate **Oracle Keeper Live** 24/7 globally.
3. **Hackathon Submission & Demo Guide**: See [`SUBMISSION.md`](./SUBMISSION.md).
