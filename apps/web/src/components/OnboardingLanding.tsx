import { useEffect, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Coins,
  Compass,
  ExternalLink,
  Flame,
  Lock,
  LogIn,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
  Wallet,
  X,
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
  const { wallets, connected, publicKey, disconnect } = useWallet();
  const { setVisible } = useWalletModal();
  const [showWalletLoginModal, setShowWalletLoginModal] = useState(false);

  const detectedWallets = wallets.filter(
    (w) => w.readyState === "Installed" || w.readyState === "Loadable",
  );
  const hasExtensionWallet = detectedWallets.length > 0;

  // Auto-proceed into Mainnet Real Dashboard once user finishes connecting wallet when Mainnet is active
  useEffect(() => {
    if (isMainnetConfigured && connected && publicKey) {
      onEnterRealConnected(false);
    }
  }, [isMainnetConfigured, connected, publicKey, onEnterRealConnected]);

  const handleRealLoginClick = () => {
    if (connected && publicKey) {
      if (!isMainnetConfigured) {
        onSwitchAndEnterReal("mainnet-beta");
      } else {
        onEnterRealConnected(false);
      }
      return;
    }
    if (hasExtensionWallet) {
      if (!isMainnetConfigured) {
        onSwitchAndEnterReal("mainnet-beta");
      } else {
        setVisible(true);
      }
      return;
    }
    // No browser wallet extension installed yet -> show rich Login / Connect guide modal
    setShowWalletLoginModal(true);
  };

  return (
    <div className="pp-canvas-bg flex min-h-screen flex-col">
      {/* Full-Width Responsive Top Bar */}
      <header className="border-b border-white/[0.08] bg-[#090d16]/85 backdrop-blur-xl">
        <div className="mx-auto flex w-full max-w-7xl items-center justify-between px-4 py-3.5 sm:px-6">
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

          <div className="flex items-center gap-2">
            {connected && publicKey ? (
              <button
                type="button"
                onClick={() => void disconnect()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25"
                title="Disconnect wallet"
              >
                <Wallet className="h-3.5 w-3.5" />
                {publicKey.toBase58().slice(0, 4)}...{publicKey.toBase58().slice(-4)}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleRealLoginClick}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/40 bg-amber-500/15 px-3 py-1.5 text-xs font-bold text-amber-300 transition-all hover:bg-amber-500/25 active:scale-[0.98]"
              >
                <LogIn className="h-3.5 w-3.5" />
                Login Wallet
              </button>
            )}

            <button
              type="button"
              onClick={onToggleTheme}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-zinc-900/90 px-3 py-1.5 text-xs font-semibold text-zinc-200 transition-all hover:border-cyan-400/40 active:scale-[0.98]"
              title="Switch Light / Dark mode"
            >
              {uiTheme === "light" ? (
                <>
                  <Moon className="h-3.5 w-3.5 text-cyan-400" /> Dark
                </>
              ) : (
                <>
                  <Sun className="h-3.5 w-3.5 text-amber-300" /> Light
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Main Centered Full-Viewport Grid */}
      <main className="mx-auto flex w-full max-w-7xl flex-1 items-center px-4 py-6 sm:px-6 lg:py-10">
        <div className="grid w-full grid-cols-1 items-center gap-8 lg:grid-cols-12 lg:gap-10">
          {/* Left Hero & Entry Mode Cards */}
          <div className="space-y-5 lg:col-span-7">
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-300">
              <Flame className="h-3.5 w-3.5" />
              5–60 Min Crypto Predictions • Multi-Oracle Settlement
            </div>

            <h1 className="text-3xl font-extrabold leading-tight tracking-tight text-white sm:text-4xl xl:text-[2.65rem]">
              Prediksi Arah Harga Crypto Dalam Menit —{" "}
              <span className="text-emerald-400">Transparan di On-Chain</span>
            </h1>

            <p className="max-w-2xl text-sm leading-relaxed text-zinc-300 sm:text-[15px]">
              Tebak harga <strong className="text-white">SOL, BTC, ETH, atau JUP</strong>{" "}
              berakhir di atas atau di bawah target dalam 5–60 menit. Digerakkan kurva
              likuiditas <code className="text-cyan-300">L(t) = L₀√(T−t)</code>, diselesaikan
              4-sumber oracle independen, dan hasil kemenangan langsung cair ke wallet lewat
              1-tap claim.
            </p>

            {/* 3 Micro Feature Highlights */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-white/[0.08] bg-[#111218]/90 p-3.5 text-xs">
                <div className="mb-1 flex items-center gap-1.5 font-bold text-emerald-300">
                  <Sparkles className="h-3.5 w-3.5" /> 1-Tap Bet &amp; Grafik
                </div>
                <p className="text-[11px] leading-relaxed text-zinc-400">
                  Pantau grafik harga 1 jam vs garis target sebelum memasang posisi.
                </p>
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-[#111218]/90 p-3.5 text-xs">
                <div className="mb-1 flex items-center gap-1.5 font-bold text-cyan-300">
                  <ShieldCheck className="h-3.5 w-3.5" /> Anti-Manipulasi
                </div>
                <p className="text-[11px] leading-relaxed text-zinc-400">
                  Konsensus Pyth, Jupiter, DeFiLlama &amp; CoinGecko dengan bukti SHA-256.
                </p>
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-[#111218]/90 p-3.5 text-xs">
                <div className="mb-1 flex items-center gap-1.5 font-bold text-amber-300">
                  <Lock className="h-3.5 w-3.5" /> Escrow &amp; Claim
                </div>
                <p className="text-[11px] leading-relaxed text-zinc-400">
                  Menang → 1-klik Claim USDC ke wallet; Kalah → taruhan hangus ke pool pemenang.
                </p>
              </div>
            </div>

            {/* Dual Mode Entry Gate */}
            <div className="grid grid-cols-1 gap-4 pt-1 sm:grid-cols-2">
              {/* Option 1: Free Demo (No Login Needed) */}
              <div className="pp-spotlight flex flex-col justify-between rounded-2xl border border-emerald-400/35 bg-[#111218]/95 p-5 shadow-xl">
                <div>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-300">
                      <Sparkles className="h-4 w-4" /> Free Demo Playground
                    </span>
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                      NO LOGIN NEEDED
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-zinc-300">
                    Coba langsung di <strong className="text-white">Solana Devnet</strong>{" "}
                    pakai wallet otomatis +{" "}
                    <strong className="text-emerald-300">1,000 mUSDC gratis</strong>. Nol
                    risiko, cocok buat latihan &amp; demo juri!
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
              <div className="pp-spotlight flex flex-col justify-between rounded-2xl border border-amber-400/35 bg-[#111218]/95 p-5 shadow-xl">
                <div>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-300">
                      <Coins className="h-4 w-4" /> Main Real USDC
                    </span>
                    <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                      LOGIN REQUIRED
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-zinc-300">
                    Trading pakai <strong className="text-white">Circle USDC asli</strong> di{" "}
                    <strong className="text-white">Solana Mainnet-Beta</strong>. Wajib login
                    wallet pribadimu (Phantom/Solflare) dulu.
                  </p>
                  <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-amber-500/20 bg-amber-500/10 p-2 text-[10px] leading-snug text-amber-200">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>
                      Info jujur: Mainnet saat ini memiliki 0 live pool aktif &amp; keeper
                      berjalan di Devnet. Jika kalah prediksi, modal bet hangus; jika menang,
                      claim langsung balik ke wallet.
                    </span>
                  </div>
                </div>

                <div className="mt-4">
                  <button
                    type="button"
                    onClick={handleRealLoginClick}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-400 px-4 py-2.5 text-xs font-bold text-zinc-950 transition-all hover:bg-amber-300 active:scale-[0.98]"
                  >
                    {connected && publicKey ? (
                      <>
                        <CheckCircle2 className="h-4 w-4" />
                        Wallet Connected • Masuk Mainnet
                      </>
                    ) : (
                      <>
                        <LogIn className="h-4 w-4" />
                        Login Wallet (Connect Phantom / Solflare)
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Right Custom Illustrated Architecture Diagram */}
          <div className="lg:col-span-5">
            <div className="pp-spotlight rounded-2xl border border-white/[0.1] bg-[#111218]/90 p-5 shadow-2xl sm:p-6">
              <div className="mb-3 flex items-center justify-between text-xs">
                <span className="font-bold text-white">Bagaimana PredictPulse Bekerja</span>
                <span className="rounded-full bg-cyan-500/15 px-2.5 py-0.5 font-mono text-[10px] text-cyan-300">
                  3 Langkah Singkat
                </span>
              </div>

              <svg
                viewBox="0 0 380 270"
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

                <line x1="20" y1="50" x2="360" y2="50" stroke="#71717a" strokeOpacity="0.14" />
                <line x1="20" y1="100" x2="360" y2="100" stroke="#71717a" strokeOpacity="0.14" />
                <line x1="20" y1="150" x2="360" y2="150" stroke="#71717a" strokeOpacity="0.14" />

                <line
                  x1="20"
                  y1="112"
                  x2="360"
                  y2="112"
                  stroke="#f59e0b"
                  strokeWidth="1.5"
                  strokeDasharray="5 4"
                />
                <rect x="24" y="95" width="118" height="16" rx="5" fill="#f59e0b" fillOpacity="0.18" />
                <text x="30" y="106" fill="#fbbf24" fontSize="9.5" fontFamily="monospace" fontWeight="700">
                  TARGET STRIKE $70.50
                </text>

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

                <rect x="20" y="182" width="106" height="68" rx="10" fill="#10b981" fillOpacity="0.14" stroke="#10b981" strokeOpacity="0.35" />
                <text x="29" y="202" fill="#34d399" fontSize="10" fontWeight="700">
                  1. Pilih YES / NO
                </text>
                <text x="29" y="218" fill="#a1a1aa" fontSize="8.8">
                  USDC masuk Escrow
                </text>
                <text x="29" y="232" fill="#a1a1aa" fontSize="8.8">
                  Wallet pegang token
                </text>

                <rect x="137" y="182" width="106" height="68" rx="10" fill="#38bdf8" fillOpacity="0.14" stroke="#38bdf8" strokeOpacity="0.35" />
                <text x="146" y="202" fill="#38bdf8" fontSize="10" fontWeight="700">
                  2. Oracle Median
                </text>
                <text x="146" y="218" fill="#a1a1aa" fontSize="8.8">
                  4 sumber real-time
                </text>
                <text x="146" y="232" fill="#a1a1aa" fontSize="8.8">
                  Settle otomatis
                </text>

                <rect x="254" y="182" width="106" height="68" rx="10" fill="#f59e0b" fillOpacity="0.14" stroke="#f59e0b" strokeOpacity="0.35" />
                <text x="263" y="202" fill="#fbbf24" fontSize="10" fontWeight="700">
                  3. Menang = Claim
                </text>
                <text x="263" y="218" fill="#a1a1aa" fontSize="8.8">
                  1 Token = 1.00 USDC
                </text>
                <text x="263" y="232" fill="#a1a1aa" fontSize="8.8">
                  Cair ke walletmu!
                </text>
              </svg>

              <p className="mt-3 text-xs leading-relaxed text-zinc-400">
                Semua hasil menang/kalah &amp; klaim escrow otomatis masuk ke tombol{" "}
                <strong className="text-white">History (🔔)</strong> di atas dashboard — jadi
                posisi &amp; status uangmu selalu transparan.
              </p>
            </div>
          </div>
        </div>
      </main>

      {/* Wallet Login Modal when user clicks Login without a browser wallet extension installed */}
      {showWalletLoginModal && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowWalletLoginModal(false);
          }}
          className="pp-animate-backdrop fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div className="pp-animate-modal w-full max-w-md rounded-2xl border border-white/[0.1] bg-[#111218] p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-base font-bold text-white">
                <LogIn className="h-4 w-4 text-amber-400" />
                Login Wallet Solana (Main Real USDC)
              </h3>
              <button
                type="button"
                onClick={() => setShowWalletLoginModal(false)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs leading-relaxed text-zinc-300">
              Untuk keamanan dana asli (Circle USDC Mainnet), PredictPulse tidak menyimpan
              private key-mu. Pilih &amp; install salah satu wallet Solana resmi berikut lalu
              refresh halaman untuk login:
            </p>

            <div className="my-4 space-y-2 text-xs">
              <a
                href="https://phantom.app/"
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-zinc-950/70 px-3.5 py-2.5 font-semibold text-white hover:border-emerald-400/40"
              >
                <span>Install Phantom Wallet</span>
                <ExternalLink className="h-3.5 w-3.5 text-emerald-400" />
              </a>
              <a
                href="https://solflare.com/"
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-zinc-950/70 px-3.5 py-2.5 font-semibold text-white hover:border-cyan-400/40"
              >
                <span>Install Solflare Wallet</span>
                <ExternalLink className="h-3.5 w-3.5 text-cyan-400" />
              </a>
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowWalletLoginModal(false);
                  onEnterDemo(true);
                }}
                className="rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-bold text-zinc-950 hover:bg-emerald-400"
              >
                Coba Demo Gratis Dulu
              </button>
              <button
                type="button"
                onClick={() => setShowWalletLoginModal(false)}
                className="rounded-xl border border-zinc-700 px-3.5 py-2 text-xs font-semibold text-zinc-300 hover:bg-zinc-800"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
