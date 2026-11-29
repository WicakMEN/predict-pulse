import { useEffect, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  Coins,
  ExternalLink,
  Flame,
  ShieldCheck,
  Sparkles,
  Users,
  Wallet,
  X,
} from "lucide-react";
import type { ClusterConfig } from "@predict-pulse/shared";

interface WelcomeGuideModalProps {
  open: boolean;
  clusterConfig: ClusterConfig;
  onClose: () => void;
  onSelectModeAndGo: (tab: "markets" | "vaults" | "launch") => void;
}

export function WelcomeGuideModal({
  open,
  clusterConfig,
  onClose,
  onSelectModeAndGo,
}: WelcomeGuideModalProps) {
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (open) setStep(0);
  }, [open]);

  if (!open) return null;

  const steps = [
    {
      badge: "Step 1 of 3 • Practice Free or Trade Real USDC",
      title: "Two Ways to Play: Demo Money or Real Wallet",
      description:
        "Start risk-free on Solana Devnet with an automatic 1-Tap Burner wallet (1,000 free mUSDC), or switch to Mainnet with Phantom / Solflare to trade real Circle USDC.",
      icon: Wallet,
      visual: (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs">
            <div className="mb-1 flex items-center gap-1.5 font-bold text-emerald-300">
              <Sparkles className="h-4 w-4" /> Devnet Free Play (Active Now)
            </div>
            <p className="leading-relaxed text-zinc-300">
              1-Tap Burner auto-generates a local test wallet and drips{" "}
              <strong className="text-white">1,000 free mUSDC</strong>. Zero real funds at
              risk — perfect for trying bets in 5 seconds.
            </p>
          </div>
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs">
            <div className="mb-1 flex items-center gap-1.5 font-bold text-amber-300">
              <Coins className="h-4 w-4" /> Mainnet (Real USDC)
            </div>
            <p className="leading-relaxed text-zinc-300">
              Click the network pill in the top header anytime to switch to{" "}
              <strong className="text-white">Mainnet-Beta</strong> and sign directly with
              your Phantom or Solflare extension using real Circle USDC.
            </p>
          </div>
        </div>
      ),
    },
    {
      badge: "Step 2 of 3 • How Rounds Work",
      title: "Pick Above or Below Before the Timer Hits Zero",
      description:
        "Every round tracks a live crypto asset (SOL, BTC, ETH, JUP) against a target price for 5–60 minutes. Each winning token settles for 1.00 " +
        clusterConfig.collateralSymbol +
        ".",
      icon: Flame,
      visual: (
        <div className="rounded-xl border border-white/[0.08] bg-zinc-950/80 p-4 text-xs">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-semibold text-white">
              Example: &ldquo;Will SOL finish above $70.50?&rdquo;
            </span>
            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
              15m round
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5">
              <div className="font-bold text-emerald-300">↗ Bet YES (Above)</div>
              <div className="mt-0.5 text-zinc-400">
                Bet $5 → Est. payout <strong className="text-white">$9.26 (1.85x)</strong>{" "}
                if SOL finishes above $70.50
              </div>
            </div>
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5">
              <div className="font-bold text-rose-300">↘ Bet NO (Below)</div>
              <div className="mt-0.5 text-zinc-400">
                Bet $5 → Est. payout <strong className="text-white">$9.26 (1.85x)</strong>{" "}
                if SOL finishes at/below $70.50
              </div>
            </div>
          </div>
        </div>
      ),
    },
    {
      badge: "Step 3 of 3 • On-Chain Escrow Payouts & Oracles",
      title: "Where Do Winnings Go? Safe On-Chain Escrow → 1-Tap Claim",
      description:
        "When you bet, USDC locks in an immutable Solana program vault while your wallet holds YES/NO outcome tokens. After Multi-Oracle settlement, 1 tap burns winning tokens and returns 1.00 USDC each directly to your wallet.",
      icon: ShieldCheck,
      visual: (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs">
            <div className="mb-1 flex items-center gap-1.5 font-bold text-emerald-300">
              <CheckCircle2 className="h-4 w-4" /> Claim Winnings to Wallet
            </div>
            <p className="text-zinc-300">
              In Solana SPL, our oracle cannot move tokens out of your Phantom without your
              signature. Whenever you win, a glowing{" "}
              <strong className="text-white">Claim to Wallet</strong> banner appears at the
              top of the dashboard to redeem immediately.
            </p>
          </div>
          <div className="rounded-xl border border-white/[0.08] bg-zinc-950/80 p-3.5 text-xs">
            <div className="mb-1 flex items-center gap-1.5 font-bold text-cyan-300">
              <Users className="h-4 w-4" /> Verifiable Oracles &amp; Vaults
            </div>
            <p className="text-zinc-300">
              Multi-source consensus (Pyth, Jupiter, DeFiLlama, CoinGecko) records SHA-256
              settlement proofs on-chain, and Commitment Vaults let crowds earn LP fees.
            </p>
          </div>
        </div>
      ),
    },
  ];

  const current = steps[step];
  const StepIcon = current.icon;

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="pp-animate-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md"
    >
      <div className="pp-animate-modal w-full max-w-2xl rounded-2xl border border-white/[0.1] bg-[#111218] p-6 shadow-2xl">
        {/* Top bar */}
        <div className="mb-5 flex items-center justify-between">
          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-[11px] font-semibold text-emerald-300">
            <StepIcon className="h-3.5 w-3.5" />
            {current.badge}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-white"
            aria-label="Close guide"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Step dots */}
        <div className="mb-4 flex gap-1.5">
          {steps.map((_, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => setStep(idx)}
              className={`h-1.5 flex-1 rounded-full transition-all ${
                idx === step
                  ? "bg-emerald-400"
                  : idx < step
                    ? "bg-emerald-500/40"
                    : "bg-zinc-800"
              }`}
              aria-label={`Go to step ${idx + 1}`}
            />
          ))}
        </div>

        <div key={step} className="pp-animate-panel space-y-4">
          <div>
            <h2 className="text-xl font-bold tracking-tight text-white">
              {current.title}
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-zinc-300">
              {current.description}
            </p>
          </div>

          {current.visual}
        </div>

        {/* Footer actions */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] pt-4">
          <a
            href="https://phantom.app/"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-emerald-300"
          >
            Need a browser wallet? Get Phantom <ExternalLink className="h-3 w-3" />
          </a>

          <div className="flex items-center gap-2">
            {step > 0 && (
              <button
                type="button"
                onClick={() => setStep((s) => s - 1)}
                className="rounded-xl border border-zinc-700 px-3.5 py-2 text-xs font-semibold text-zinc-300 hover:bg-zinc-800"
              >
                Back
              </button>
            )}
            {step < steps.length - 1 ? (
              <button
                type="button"
                onClick={() => setStep((s) => s + 1)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 transition-transform hover:bg-emerald-400 active:scale-[0.98]"
              >
                Next <ArrowRight className="h-3.5 w-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onSelectModeAndGo("markets");
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 transition-transform hover:bg-emerald-400 active:scale-[0.98]"
              >
                Start Trading Now <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
