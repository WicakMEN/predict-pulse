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
          ? "Klik badge MAINNET untuk atur RPC atau kembali ke Devnet Demo."
          : "Kamu di Devnet (1,000 mUSDC gratis). Klik badge DEVNET kapanpun untuk pindah Mainnet.",
        bullet: "Mode Demo tidak butuh modal; Real USDC wajib connect Phantom/Solflare.",
      },
      {
        target: "theme-activity",
        badge: "Point 2 / 5 • Notifikasi, History & Tema",
        title: "Cek Menang/Kalah, Riwayat & Tema",
        description:
          "Tombol History (🔔) berisi notifikasi menang/kalah, tombol Claim Escrow, & histori taruhanmu. Sebelahnya tombol Dark/Light.",
        bullet: "Klik History otomatis menghapus badge merah notifikasi.",
      },
      {
        target: "oracle-strip",
        badge: "Point 3 / 5 • Live Multi-Oracle",
        title: "Harga Gabungan 4 Oracle",
        description:
          "Harga berasal dari median Pyth, Jupiter, DeFiLlama, & CoinGecko. Klik kartu koin untuk filter atau ikon mata untuk audit.",
        bullet: "Melindungi settlement dari manipulasi satu sumber harga.",
      },
      {
        target: "hot-round",
        badge: "Point 4 / 5 • Quick-Bet & Grafik",
        title: "Grafik 1 Jam vs Garis Target",
        description:
          "Garis kuning putus-putus adalah target strike. Pilih nominal lalu tap YES (Above) atau NO (Below) langsung 1 klik!",
        bullet: `Token pemenang bernilai 1.00 ${collateralSymbol} saat selesai.`,
      },
      {
        target: "nav-tabs",
        badge: "Point 5 / 5 • Menu Fitur Utama",
        title: "Markets, Vaults, Launch Studio & Proofs",
        description:
          "Patungan LP di Commitment Vaults, buat market sendiri di Launch Studio, atau cek bukti konsensus di Oracle Proofs.",
        bullet: "Siap bermain — klik Selesai untuk mencoba langsung!",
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

  const bubbleW = Math.min(340, vw - 24);
  let bubbleLeft = (vw - bubbleW) / 2;
  let bubbleTop = vh * 0.3;
  let arrowSide: "top" | "bottom" = "top";

  if (targetRect) {
    const targetCenter = targetRect.left + targetRect.width / 2;
    bubbleLeft = Math.max(12, Math.min(vw - bubbleW - 12, targetCenter - bubbleW / 2));

    const spaceBelow = vh - (targetRect.top + targetRect.height);
    if (spaceBelow >= 215 || targetRect.top < 200) {
      bubbleTop = Math.min(vh - 215, targetRect.top + targetRect.height + 14);
      arrowSide = "top";
    } else {
      bubbleTop = Math.max(14, targetRect.top - 208);
      arrowSide = "bottom";
    }
  }

  return (
    <div className="fixed inset-0 z-50">
      {/* Transparent click-away overlay (NO blur inside highlighted cutout!) */}
      <div onClick={onClose} className="fixed inset-0 z-40 bg-transparent" />

      {/* True Cutout Spotlight: boxShadow dims ONLY outside area, keeping target razor sharp */}
      {targetRect ? (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed z-50 rounded-xl border-2 border-emerald-400 transition-all duration-300"
          style={{
            top: Math.max(4, targetRect.top - 4),
            left: Math.max(4, targetRect.left - 4),
            width: Math.min(vw - 8, targetRect.width + 8),
            height: targetRect.height + 8,
            boxShadow:
              "0 0 0 9999px rgba(4, 7, 15, 0.72), 0 0 22px rgba(52, 211, 153, 0.38)",
          }}
        />
      ) : (
        <div className="pointer-events-none fixed inset-0 z-40 bg-black/70" />
      )}

      {/* Compact Pointing Bubble Tooltip */}
      <div
        className="pp-animate-modal fixed z-[60] rounded-2xl border border-emerald-400/45 bg-[#111218] p-4 shadow-2xl transition-all duration-200"
        style={{
          width: bubbleW,
          left: bubbleLeft,
          top: bubbleTop,
        }}
      >
        {targetRect && (
          <div
            aria-hidden="true"
            className={`absolute h-3 w-3 rotate-45 border-emerald-400/45 bg-[#111218] ${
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

        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300 ring-1 ring-emerald-400/30">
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
