import { useEffect } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Coins,
  Compass,
  ExternalLink,
  Flame,
  Lock,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
  Wallet,
} from "lucide-react";
import type { UiTheme } from "../lib/ux-helpers";

interface OnboardingLandingProps {
  uiTheme: UiTheme;
  isMainnetConfigured: boolean;
  onToggleTheme: () => void;
  onEnterDemo: (withTour: boolean) => void;
  onSwitchAndEnterReal: (clusterTarget: "mainnet-beta") => void;
  onEnterRealConnected: (withTour: boolean) => void;
}

export function OnboardingLanding({
  uiTheme,
  isMainnetConfigured,
  onToggleTheme,
  onEnterDemo,
  onSwitchAndEnterReal,
  onEnterRealConnected,
}: OnboardingLandingProps) {
  const { wallets, connected, publicKey } = useWallet();
  const { setVisible } = useWalletModal();

  const hasExtensionWallet = wallets.some(
    (w) => w.readyState === "Installed" || w.readyState === "Loadable",
  );

  // If user chose Mainnet login and just completed wallet connection via WalletModal, proceed smoothly
  useEffect(() => {
    if (isMainnetConfigured && connected && publicKey) {
      onEnterRealConnected(false);
    }
  }, [isMainnetConfigured, connected, publicKey, onEnterRealConnected]);

  return (
    <div className="pp-canvas-bg min-h-screen">
      {/* Compact Welcome Top Bar */}
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 ring-1 ring-emerald-400/35">
            <Activity className="h-5 w-5 text-emerald-400" />
          </div>
          <div>
            <span className="text-base font-extrabold tracking-tight text-white">
              PredictPulse
            </span>
            <span className="ml-2 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300 ring-1 ring-emerald-400/30">
              SOLANA pm-AMM
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={onToggleTheme}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-zinc-900/90 px-3 py-1.5 text-xs font-semibold text-zinc-200 transition-all hover:border-cyan-400/40 active:scale-[0.98]"
          title="Switch Light / Dark mode"
        >
          {uiTheme === "light" ? (
            <>
              <Moon className="h-3.5 w-3.5 text-cyan-400" /> Dark Mode
            </>
          ) : (
            <>
              <Sun className="h-3.5 w-3.5 text-amber-300" /> Light Mode
            </>
          )}
        </button>
      </div>

      <main className="mx-auto max-w-6xl px-4 pb-12 pt-4">
        {/* Hero Intro Grid */}
        <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12">
          {/* Left Copy & Entry Mode Selector */}
          <div className="space-y-5 lg:col-span-7">
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-300">
              <Flame className="h-3.5 w-3.5" />
              5–60 Min Crypto Predictions • Autonomous Multi-Oracle Settlement
            </div>

            <h1 className="text-3xl font-extrabold leading-tight tracking-tight text-white sm:text-4xl">
              Prediksi Arah Harga Crypto Dalam Menit —{" "}
              <span className="text-emerald-400">Transparan di On-Chain</span>
            </h1>

            <p className="max-w-2xl text-sm leading-relaxed text-zinc-300">
              Pilih harga <strong className="text-white">SOL, BTC, ETH, atau JUP</strong> bakal
              berakhir di atas atau di bawah target dalam 5–60 menit. Digerakkan kurva
              likuiditas <code className="text-cyan-300">L(t) = L₀√(T−t)</code>, diselesaikan
              4-sumber oracle independen, dan kemenangan langsung bisa di-claim ke walletmu.
            </p>

            {/* 3 Micro Feature Highlights */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div className="rounded-xl border border-white/[0.08] bg-[#111218]/90 p-3 text-xs">
                <div className="mb-1 flex items-center gap-1.5 font-bold text-emerald-300">
                  <Sparkles className="h-3.5 w-3.5" /> 1-Tap Bet &amp; Grafik
                </div>
                <p className="text-[11px] text-zinc-400">
                  Lihat grafik pergerakan harga 1 jam vs garis target sebelum pasang posisi.
                </p>
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-[#111218]/90 p-3 text-xs">
                <div className="mb-1 flex items-center gap-1.5 font-bold text-cyan-300">
                  <ShieldCheck className="h-3.5 w-3.5" /> Anti-Manipulasi
                </div>
                <p className="text-[11px] text-zinc-400">
                  Konsensus Pyth, Jupiter, DeFiLlama &amp; CoinGecko dengan bukti SHA-256.
                </p>
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-[#111218]/90 p-3 text-xs">
                <div className="mb-1 flex items-center gap-1.5 font-bold text-amber-300">
                  <Lock className="h-3.5 w-3.5" /> Escrow &amp; Claim
                </div>
                <p className="text-[11px] text-zinc-400">
                  USDC dikunci aman di vault program; menang 1-klik tarik balik ke wallet.
                </p>
              </div>
            </div>

            {/* Dual Mode Entry Gate */}
            <div className="grid grid-cols-1 gap-3.5 pt-2 sm:grid-cols-2">
              {/* Option 1: Free Demo (No Login Needed) */}
              <div className="pp-spotlight flex flex-col justify-between rounded-2xl border border-emerald-400/35 bg-[#111218]/95 p-4 shadow-xl">
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-300">
                      <Sparkles className="h-4 w-4" /> Free Demo Playground
                    </span>
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                      NO LOGIN NEEDED
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-zinc-300">
                    Main langsung di <strong className="text-white">Solana Devnet</strong> pakai
                    wallet tester otomatis + <strong className="text-emerald-300">1,000 mUSDC gratis</strong>.
                    Cocok buat cobain fitur tanpa modal atau login.
                  </p>
                </div>

                <div className="mt-4 space-y-2">
                  <button
                    type="button"
                    onClick={() => onEnterDemo(true)}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-bold text-zinc-950 transition-all hover:bg-emerald-400 active:scale-[0.98]"
                  >
                    <Compass className="h-4 w-4" />
                    Mulai Demo + Bubble Tour Interaktif
                  </button>
                  <button
                    type="button"
                    onClick={() => onEnterDemo(false)}
                    className="flex w-full items-center justify-center gap-1 rounded-xl border border-white/[0.1] bg-zinc-900 px-3 py-2 text-[11px] font-semibold text-zinc-300 hover:bg-zinc-800 hover:text-white"
                  >
                    Langsung Masuk Dashboard Demo <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Option 2: Real USDC (Wallet Login Required!) */}
              <div className="pp-spotlight flex flex-col justify-between rounded-2xl border border-amber-400/35 bg-[#111218]/95 p-4 shadow-xl">
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-300">
                      <Coins className="h-4 w-4" /> Main Real USDC
                    </span>
                    <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                      WALLET LOGIN REQUIRED
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-zinc-300">
                    Trading pakai <strong className="text-white">Circle USDC asli</strong> di{" "}
                    <strong className="text-white">Solana Mainnet-Beta</strong>. Wajib connect
                    wallet pribadimu (Phantom / Solflare) dulu biar semua dana &amp; claim
                    sepenuhnya milikmu.
                  </p>
                </div>

                <div className="mt-4 space-y-2">
                  {connected && publicKey ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (!isMainnetConfigured) {
                          onSwitchAndEnterReal("mainnet-beta");
                        } else {
                          onEnterRealConnected(false);
                        }
                      }}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-400 px-4 py-2.5 text-xs font-bold text-zinc-950 transition-all hover:bg-amber-300 active:scale-[0.98]"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      Wallet Connected • Masuk Mainnet Real
                    </button>
                  ) : hasExtensionWallet ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (!isMainnetConfigured) {
                          onSwitchAndEnterReal("mainnet-beta");
                        } else {
                          setVisible(true);
                        }
                      }}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-400 px-4 py-2.5 text-xs font-bold text-zinc-950 transition-all hover:bg-amber-300 active:scale-[0.98]"
                    >
                      <Wallet className="h-4 w-4" />
                      Login Wallet &amp; Masuk Real USDC
                    </button>
                  ) : (
                    <div className="space-y-1.5">
                      <div className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                        Wajib punya wallet extension untuk mode uang asli:
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <a
                          href="https://phantom.app/"
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center justify-center gap-1 rounded-xl border border-white/[0.1] bg-zinc-900 px-2.5 py-2 text-[11px] font-semibold text-white hover:border-emerald-400/40"
                        >
                          Install Phantom <ExternalLink className="h-3 w-3" />
                        </a>
                        <a
                          href="https://solflare.com/"
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center justify-center gap-1 rounded-xl border border-white/[0.1] bg-zinc-900 px-2.5 py-2 text-[11px] font-semibold text-white hover:border-cyan-400/40"
                        >
                          Install Solflare <ExternalLink className="h-3 w-3" />
                        </a>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Right Custom Illustrated Architecture Diagram */}
          <div className="lg:col-span-5">
            <div className="pp-spotlight rounded-2xl border border-white/[0.1] bg-[#111218]/90 p-5 shadow-2xl">
              <div className="mb-3 flex items-center justify-between text-xs">
                <span className="font-bold text-white">Bagaimana PredictPulse Bekerja</span>
                <span className="rounded-full bg-cyan-500/15 px-2 py-0.5 font-mono text-[10px] text-cyan-300">
                  3 Langkah Singkat
                </span>
              </div>

              {/* Illustrated SVG: Mini Live Chart + Target + Escrow Loop */}
              <svg
                viewBox="0 0 380 260"
                className="w-full rounded-xl border border-white/[0.08] bg-zinc-950/75"
                role="img"
                aria-label="Illustration of price prediction chart, multi-oracle verification, and wallet escrow payout"
              >
                <defs>
                  <linearGradient id="introArea" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#10b981" stopOpacity="0.34" />
                    <stop offset="100%" stopColor="#10b981" stopOpacity="0.02" />
                  </linearGradient>
                </defs>

                {/* Grid backdrop lines */}
                <line x1="20" y1="50" x2="360" y2="50" stroke="#71717a" strokeOpacity="0.14" />
                <line x1="20" y1="100" x2="360" y2="100" stroke="#71717a" strokeOpacity="0.14" />
                <line x1="20" y1="150" x2="360" y2="150" stroke="#71717a" strokeOpacity="0.14" />

                {/* Target Strike Dashed Line */}
                <line
                  x1="20"
                  y1="112"
                  x2="360"
                  y2="112"
                  stroke="#f59e0b"
                  strokeWidth="1.5"
                  strokeDasharray="5 4"
                />
                <rect x="24" y="95" width="112" height="16" rx="5" fill="#f59e0b" fillOpacity="0.16" />
                <text x="30" y="106" fill="#fbbf24" fontSize="9.5" fontFamily="monospace" fontWeight="700">
                  TARGET STRIKE $70.50
                </text>

                {/* Live Price Path */}
                <path
                  d="M20,136 L65,126 L108,132 L152,118 L195,121 L238,94 L285,84 L335,62 L335,165 L20,165 Z"
                  fill="url(#introArea)"
                />
                <path
                  d="M20,136 L65,126 L108,132 L152,118 L195,121 L238,94 L285,84 L335,62"
                  fill="none"
                  stroke="#34d399"
                  strokeWidth="2.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle cx="335" cy="62" r="8" fill="#34d399" fillOpacity="0.25" />
                <circle cx="335" cy="62" r="4" fill="#34d399" />

                {/* Step Flow Cards inside bottom SVG */}
                <rect x="20" y="178" width="106" height="62" rx="10" fill="#10b981" fillOpacity="0.14" stroke="#10b981" strokeOpacity="0.35" />
                <text x="30" y="198" fill="#34d399" fontSize="10" fontWeight="700">
                  1. Pilih YES / NO
                </text>
                <text x="30" y="213" fill="#a1a1aa" fontSize="8.8">
                  USDC masuk Escrow
                </text>
                <text x="30" y="226" fill="#a1a1aa" fontSize="8.8">
                  Wallet pegang token
                </text>

                <rect x="137" y="178" width="106" height="62" rx="10" fill="#38bdf8" fillOpacity="0.14" stroke="#38bdf8" strokeOpacity="0.35" />
                <text x="147" y="198" fill="#38bdf8" fontSize="10" fontWeight="700">
                  2. Oracle Median
                </text>
                <text x="147" y="213" fill="#a1a1aa" fontSize="8.8">
                  4 sumber real-time
                </text>
                <text x="147" y="226" fill="#a1a1aa" fontSize="8.8">
                  Settle otomatis
                </text>

                <rect x="254" y="178" width="106" height="62" rx="10" fill="#f59e0b" fillOpacity="0.14" stroke="#f59e0b" strokeOpacity="0.35" />
                <text x="264" y="198" fill="#fbbf24" fontSize="10" fontWeight="700">
                  3. Menang = Claim
                </text>
                <text x="264" y="213" fill="#a1a1aa" fontSize="8.8">
                  1 Token = 1.00 USDC
                </text>
                <text x="264" y="226" fill="#a1a1aa" fontSize="8.8">
                  Cair ke walletmu!
                </text>
              </svg>

              <p className="mt-3 text-[11px] leading-relaxed text-zinc-400">
                Setiap transaksi tercatat di Solana &amp; riwayat menang/kalah langsung masuk ke
                tombol <strong className="text-white">Lonceng Notifikasi (🔔)</strong> di atas
                supaya posisi &amp; hasil taruhanmu selalu jelas.
              </p>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
