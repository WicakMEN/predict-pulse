# PredictPulse — Hackathon & Spark `$PREDICT` Bounty Submission Guide

Target tracks:
- **Solana Perps & Prediction Markets Hackathon** (7-day sprint, Main Track)
- **Spark `$PREDICT` pm-AMM Bounty** (`GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`)

---

## 1. Core Problem Solved

`@pm-amm/sdk` provides Paradigm's time-decaying liquidity curve (`L_eff(t) = L0 * sqrt(T - t)`), uniform LVR, `dC_t` accrual, and Commitment Vaults, **but `resolveMarket` is manual** and short-duration crypto markets cannot rely on human resolution.

**PredictPulse** solves this end-to-end:
1. **Deterministic 64-Byte On-Chain Oracle Predicates (`@predict-pulse/shared`)**:
   Every market encodes its asset, operator, strike, window, and target timestamp inside `MarketAccount.name` (`PULSE SOL >= $70.50 @ 15m [1795879000]`), plus parses natural crypto market names (`SOL/USD >= $84.80`, `BTC>=64k`, `AC SOL>70.25`).
2. **Multi-Oracle Median + Spread & Staleness Guards (`apps/oracle-resolver`)**:
   Aggregates **Pyth On-Chain `PriceUpdateV2`** (zero-dependency `DataView` decoder across primary RPC + optional Mainnet Pyth RPC), optional **Pyth Hermes** (`PYTH_API_KEY`), **Jupiter Price API v3**, **DeFiLlama**, and **CoinGecko**, rejecting stale quotes (`>300s`) and excessive spread (`>3.5%`) before signing `resolveMarket` and persisting a SHA-256 consensus audit proof (`apps/oracle-resolver/data/resolutions.json`).
3. **Black-Scholes Digital Option Odds Seeding**:
   Bridges perp spot & volatility directly to `initialPriceBps` using `P_YES = Phi(d2)` (`capitalPhi` from `@pm-amm/sdk`).
4. **Crowd-Bootstrapped Commitment Vaults (`createVault` -> `vaultCommit` -> `launchVaultMarket` -> `claimCommitter`)**:
   Live 1-second phase transitions (`committing` -> `ready_to_launch` / `refundable` -> `launched`), batched `CommitPosition` reads, and permissionless keeper auto-launch.
5. **Zero-Friction Judge UX (`apps/web`)**:
   - **1-Tap Devnet Burner Wallet** (`localStorage` + auto-faucet + Phantom-compatible Base58 export/import) alongside **Solana Wallet Adapter** (`Phantom`, `Solflare`, etc.).
   - **Exact `quoteSwap` across all 6 swap directions**, `minOutput` slippage guard, exact 6-decimal floor `MAX` fills, live `lpPositionPnl`, and guided post-resolution LP settlement (`claimLpResiduals` -> `claimWinnings`).
   - **Zero-code-change RPC & Cluster switching**: via `.env` (`SOLANA_CLUSTER`, `SOLANA_RPC_URL`, `VITE_RPC_URL`) or the in-app **RPC Endpoint Override** modal (Public Devnet, OrbitFlare, Helius, QuickNode, Mainnet).

---

## 2. Pre-Demo Checklist (Devnet)

1. Fund the resolver authority wallet (`FW9GbXFmBJpY3jY5Y8k15NTmCFDMtak1tQKzH62V47NN`, or generate your own `resolver-wallet.json`) with `~0.25 devnet SOL` via `https://faucet.solana.com` and run `npm run seed` / `npm run seed-vault` (`1000 mUSDC` is already dripped via `pm-amm-devnet.vercel.app/api/faucet`).
2. Verify lint, typecheck, build, and tests, then start the backend keeper and frontend locally:
   ```bash
   npm run lint
   npm run typecheck
   npm run build
   npm test
   npm run dev:resolver
   npm run dev:web
   ```
3. Verify `/health` at `http://localhost:8787/health` shows `ok: true` and live oracle consensus at `http://localhost:8787/api/prices`.
4. **1-Command Vercel Frontend Deploy**:
   ```bash
   npx vercel --prod
   ```
   Root [`vercel.json`](./vercel.json) builds `apps/web/dist` cleanly with zero configuration. When `VITE_RESOLVER_URL` is unset on a hosted HTTPS URL, the app runs directly in **Direct RPC Mode** (on-chain pm-AMM + client-side multi-oracle consensus + on-chain settled ledger) with zero localhost fetch errors.
5. **Hosted Oracle Keeper (`apps/oracle-resolver`)**:
   Deploy [`apps/oracle-resolver/Dockerfile`](./apps/oracle-resolver/Dockerfile) to Railway, Fly.io, or Render with `RESOLVER_PRIVATE_KEY` set to your funded resolver wallet secret, then set `VITE_RESOLVER_URL` in Vercel to enable automated keeper resolution + SHA-256 consensus proofs globally.

---

## 3. Switching to OrbitFlare / Helius / Mainnet Beta

### OrbitFlare / Helius Devnet
Update `.env` and `apps/web/.env`:
```env
SOLANA_CLUSTER=devnet
SOLANA_RPC_URL=https://rpc.orbitflare.com/?api-key=YOUR_KEY
VITE_SOLANA_CLUSTER=devnet
VITE_RPC_URL=https://rpc.orbitflare.com/?api-key=YOUR_KEY
```

### Mainnet Beta (Real Circle USDC)
```env
SOLANA_CLUSTER=mainnet-beta
SOLANA_RPC_URL=https://mainnet.helius-rpc.com/?api-key=YOUR_KEY
VITE_SOLANA_CLUSTER=mainnet-beta
VITE_RPC_URL=https://mainnet.helius-rpc.com/?api-key=YOUR_KEY
```
When `SOLANA_CLUSTER=mainnet-beta`:
- Collateral mint switches automatically from devnet `mUSDC` (`3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`) to Circle `USDC` (`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`).
- Browser burner wallet auto-disables so users sign exclusively with Solana Wallet Adapter.

---

## 4. Build-in-Public Demo Script (60–90 Seconds)

1. **0:00–0:15 — Problem & Architecture**: Show live multi-oracle ticker (`SOL`, `BTC`, `ETH`, `JUP`) and open the Consensus Inspector to display live Pyth `PriceUpdateV2` + Jupiter v3 + DeFiLlama + CoinGecko quotes and automatic stale-feed exclusion.
2. **0:15–0:35 — 1-Tap Trading on Dynamic pm-AMM**: Show auto-funded Devnet Burner balance (`1000 mUSDC`), open a live Pulse Market, switch across swap directions (`Buy YES`, `YES -> NO`, `Sell YES`), and show exact `quoteSwap` output + 2% fee transparency + Black-Scholes fair odds `Phi(d2)`.
3. **0:35–0:55 — Crowd Commitment Vault**: Open Launch Studio -> create a 1m commit / 5m market Vault, commit YES & NO, watch phase transition live to `ready_to_launch`, trigger permissionless `launchVaultMarket`, and claim committer LP shares.
4. **0:55–1:20 — Autonomous Multi-Oracle Settlement**: Wait for 5m market expiry -> keeper resolves automatically on-chain -> inspect **Oracle Proofs & Math** tab showing the SHA-256 consensus proof, source breakdown, and Solscan transaction link -> claim winnings (`1 mUSDC` per winning token).
