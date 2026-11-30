import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, CheckCircle2, Compass, X } from "lucide-react";

export interface CoachmarkStep {
  target: string;
  badge: string;
  title: string;
  description: string;
  bullet: string;
}

interface CoachmarkTourProps {
  open: boolean;
  isMainnet: boolean;
  collateralSymbol: string;
  onClose: () => void;
}

interface RectBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

export function CoachmarkTour({
  open,
  isMainnet,
  collateralSymbol,
  onClose,
}: CoachmarkTourProps) {
  const [stepIdx, setStepIdx] = useState(0);
  const [targetRect, setTargetRect] = useState<RectBox | null>(null);

  const steps: CoachmarkStep[] = useMemo(
    () => [
      {
        target: "network-wallet",
        badge: "Point 1 / 5 • Jaringan & Wallet",
        title: isMainnet ? "Wallet Mainnet & Real USDC" : "Demo mUSDC & Switch Mainnet",
        description: isMainnet
          ? "Klik badge MAINNET untuk atur RPC OrbitFlare/Helius atau kembali ke Devnet Demo. Saldo USDC & SOL walletmu tampil realtime di kanan."
          : "Kamu lagi di Devnet (1,000 mUSDC gratis di 1-Tap Burner). Kapanpun mau main uang asli, klik badge DEVNET di sini untuk pindah ke Mainnet + connect Phantom.",
        bullet: "Tip: Pakai 1-Tap Burner buat tes bet cepat tanpa biaya gas dari wallet utama.",
      },
      {
        target: "theme-activity",
        badge: "Point 2 / 5 • Notifikasi, History & Tema",
        title: "Cek Menang/Kalah, Riwayat & Tema Terang/Gelap",
        description:
          "Tombol lonceng (🔔) menampilkan notifikasi menang/kalah, tombol Claim Escrow, & histori lengkap akunmu. Di sebelahnya ada saklar 1-klik Light/Dark mode.",
        bullet: "Kemenangan tidak hilang: setelah round selesai, klaim USDC balik ke wallet lewat Lonceng 🔔 atau banner Claim.",
      },
      {
        target: "oracle-strip",
        badge: "Point 3 / 5 • Live Multi-Oracle Strip",
        title: "Harga Acuan 4-Sumber Real-Time",
        description:
          "Setiap harga berasal dari median Pyth, Jupiter v3, DeFiLlama, dan CoinGecko. Klik kartu koin buat filter market, atau ikon mata (👁️) untuk audit deviasi feed.",
        bullet: "Menjaga hasil settlement adil dan anti-manipulasi satu exchange.",
      },
      {
        target: "hot-round",
        badge: "Point 4 / 5 • Quick-Bet & Sparkline",
        title: "Grafik Harga 1 Jam vs Garis Target",
        description:
          "Garis putus-putus kuning adalah harga Target Strike. Pilih nominal ($1/$5/$10/$25), lalu klik YES (Above) atau NO (Below) langsung 1 tap!",
        bullet: "Setiap token pemenang bernilai tepat 1.00 " + collateralSymbol + " saat round selesai.",
      },
      {
        target: "nav-tabs",
        badge: "Point 5 / 5 • Navigasi Terminal",
        title: "Markets, Crowd Vaults, Launch Studio & Bukti",
        description:
          "Mau patungan modal LP bareng user lain? Buka Commitment Vaults. Mau bikin market sendiri? Pakai Launch Studio. Cek keaslian on-chain? Klik Oracle Proofs & Math.",
        bullet: "Sekarang kamu siap main! Klik Selesai untuk mulai memprediksi.",
      },
    ],
    [isMainnet, collateralSymbol],
  );

  useEffect(() => {
    if (open) setStepIdx(0);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const step = steps[stepIdx];
    const el = document.querySelector(`[data-tour="${step.target}"]`);
    if (el instanceof HTMLElement) {
      el.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
    }

    const updateRect = () => {
      const node = document.querySelector(`[data-tour="${step.target}"]`);
      if (!(node instanceof HTMLElement)) {
        setTargetRect(null);
        return;
      }
      const r = node.getBoundingClientRect();
      setTargetRect({
        top: r.top,
        left: r.left,
        width: r.width,
        height: r.height,
      });
    };

    const initialTimer = setTimeout(updateRect, 180);
    window.addEventListener("resize", updateRect);
    window.addEventListener("scroll", updateRect, true);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") {
        setStepIdx((prev) => (prev < steps.length - 1 ? prev + 1 : prev));
      }
      if (e.key === "ArrowLeft") {
        setStepIdx((prev) => (prev > 0 ? prev - 1 : prev));
      }
    };
    window.addEventListener("keydown", onKey);

    return () => {
      clearTimeout(initialTimer);
      window.removeEventListener("resize", updateRect);
      window.removeEventListener("scroll", updateRect, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, stepIdx, steps, onClose]);

  if (!open) return null;

  const step = steps[stepIdx];
  const isLast = stepIdx === steps.length - 1;
  const vw = typeof window !== "undefined" ? window.innerWidth : 1200;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;

  // Compute safe clamped bubble position relative to spotlight target
  const bubbleW = Math.min(370, vw - 24);
  let bubbleLeft = (vw - bubbleW) / 2;
  let bubbleTop = vh * 0.3;
  let arrowSide: "top" | "bottom" = "top";

  if (targetRect) {
    const targetCenter = targetRect.left + targetRect.width / 2;
    bubbleLeft = Math.max(12, Math.min(vw - bubbleW - 12, targetCenter - bubbleW / 2));

    const spaceBelow = vh - (targetRect.top + targetRect.height);
    if (spaceBelow >= 230 || targetRect.top < 210) {
      bubbleTop = Math.min(vh - 235, targetRect.top + targetRect.height + 14);
      arrowSide = "top";
    } else {
      bubbleTop = Math.max(14, targetRect.top - 224);
      arrowSide = "bottom";
    }
  }

  return (
    <div className="fixed inset-0 z-50">
      {/* Clickable dimmer backdrop */}
      <div
        onClick={onClose}
        className="pp-animate-backdrop fixed inset-0 bg-black/65 backdrop-blur-[1.5px]"
      />

      {/* Glowing Spotlight Cutout Box around target element */}
      {targetRect && (
        <div
          aria-hidden="true"
          className="pp-tour-ring pointer-events-none fixed z-50 rounded-xl border-2 border-emerald-400 transition-all duration-300"
          style={{
            top: Math.max(4, targetRect.top - 5),
            left: Math.max(4, targetRect.left - 5),
            width: Math.min(vw - 8, targetRect.width + 10),
            height: targetRect.height + 10,
          }}
        />
      )}

      {/* Pointing Bubble Tooltip */}
      <div
        className="pp-animate-modal fixed z-[60] rounded-2xl border border-emerald-400/40 bg-[#111218] p-4 shadow-2xl transition-all duration-200"
        style={{
          width: bubbleW,
          left: bubbleLeft,
          top: bubbleTop,
        }}
      >
        {/* Pointer triangle indicator */}
        {targetRect && (
          <div
            aria-hidden="true"
            className={`absolute h-3 w-3 rotate-45 border-emerald-400/40 bg-[#111218] ${
              arrowSide === "top"
                ? "-top-1.5 border-l border-t"
                : "-bottom-1.5 border-b border-r"
            }`}
            style={{
              left: Math.max(
                18,
                Math.min(
                  bubbleW - 28,
                  targetRect.left + targetRect.width / 2 - bubbleLeft - 6,
                ),
              ),
            }}
          />
        )}

        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-bold text-emerald-300 ring-1 ring-emerald-400/30">
            <Compass className="h-3 w-3" />
            {step.badge}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white"
            aria-label="Close guide"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <h3 className="text-sm font-bold text-white">{step.title}</h3>
        <p className="mt-1 text-xs leading-relaxed text-zinc-300">{step.description}</p>
        <div className="mt-2 rounded-lg border border-white/[0.08] bg-zinc-950/75 px-2.5 py-1.5 text-[11px] text-cyan-300">
          {step.bullet}
        </div>

        <div className="mt-3 flex items-center justify-between">
          <div className="flex gap-1">
            {steps.map((s, idx) => (
              <button
                key={s.target}
                type="button"
                onClick={() => setStepIdx(idx)}
                className={`h-1.5 rounded-full transition-all ${
                  idx === stepIdx ? "w-5 bg-emerald-400" : "w-1.5 bg-zinc-700"
                }`}
                aria-label={`Step ${idx + 1}`}
              />
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            {stepIdx > 0 && (
              <button
                type="button"
                onClick={() => setStepIdx((p) => p - 1)}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 px-2.5 py-1.5 text-[11px] font-semibold text-zinc-300 hover:bg-zinc-800"
              >
                <ArrowLeft className="h-3 w-3" /> Back
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (isLast) onClose();
                else setStepIdx((p) => p + 1);
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-3 py-1.5 text-[11px] font-bold text-zinc-950 hover:bg-emerald-400"
            >
              {isLast ? (
                <>
                  Selesai <CheckCircle2 className="h-3.5 w-3.5" />
                </>
              ) : (
                <>
                  Lanjut <ArrowRight className="h-3.5 w-3.5" />
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
