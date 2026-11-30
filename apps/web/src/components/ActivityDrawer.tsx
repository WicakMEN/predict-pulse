import { useEffect, useState } from "react";
import { solscanTxUrl } from "@pm-amm/sdk";
import type { SolanaCluster } from "@predict-pulse/shared";
import {
  Bell,
  CheckCheck,
  CheckCircle2,
  Clock,
  ExternalLink,
  History,
  Trophy,
  X,
  XCircle,
} from "lucide-react";
import type { PulseMarketView, UnclaimedMarketWin } from "../lib/market-client";
import type {
  AccountActivityItem,
  AccountActivitySummary,
  AccountNotification,
} from "../lib/wallet-history";

interface ActivityDrawerProps {
  open: boolean;
  summary: AccountActivitySummary;
  cluster: SolanaCluster;
  collateralSymbol: string;
  activePubkey: string | null;
  claimingPda: string | null;
  onClose: () => void;
  onMarkAllRead: () => void;
  onClaimWin: (win: UnclaimedMarketWin) => Promise<void>;
  onOpenMarket: (market: PulseMarketView) => void;
}

function formatRelTime(tsMs: number): string {
  if (!tsMs) return "—";
  const diffSec = Math.max(0, Math.floor((Date.now() - tsMs) / 1000));
  if (diffSec < 60) return "just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86_400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(tsMs).toLocaleDateString();
}

export function ActivityDrawer({
  open,
  summary,
  cluster,
  collateralSymbol,
  activePubkey,
  claimingPda,
  onClose,
  onMarkAllRead,
  onClaimWin,
  onOpenMarket,
}: ActivityDrawerProps) {
  const [tab, setTab] = useState<"notifications" | "history">("notifications");

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const renderBadge = (item: AccountActivityItem) => {
    switch (item.status) {
      case "WON_UNCLAIMED":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300 ring-1 ring-emerald-400/35">
            <Trophy className="h-3 w-3 text-amber-300" />
            MENANG • CLAIM +{item.tokensHeldOrWon.toFixed(2)} {collateralSymbol}
          </span>
        );
      case "WON_CLAIMED":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
            <CheckCircle2 className="h-3 w-3" />
            MENANG &amp; CAIR (+{item.tokensHeldOrWon.toFixed(2)} {collateralSymbol})
          </span>
        );
      case "LOST":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-300">
            <XCircle className="h-3 w-3" />
            KALAH {item.stakeUsdc > 0 ? `(-${item.stakeUsdc.toFixed(2)} ${collateralSymbol})` : ""}
          </span>
        );
      case "AWAITING_AUTHORITY":
        return (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
            <Clock className="h-3 w-3" />
            EXPIRED • TUNGGU RESOLVE
          </span>
        );
      case "LIVE":
        return (
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
              item.leadingNow === true
                ? "bg-emerald-500/15 text-emerald-300"
                : item.leadingNow === false
                  ? "bg-amber-500/15 text-amber-300"
                  : "bg-cyan-500/15 text-cyan-300"
            }`}
          >
            <Clock className="h-3 w-3" />
            {item.leadingNow === true
              ? "LIVE • UNGGUL"
              : item.leadingNow === false
                ? "LIVE • TERTINGGAL"
                : "LIVE"}
          </span>
        );
    }
  };

  const renderNotificationCard = (n: AccountNotification) => {
    const borderTint =
      n.kind === "won_unclaimed"
        ? "border-emerald-400/40 bg-emerald-500/10"
        : n.kind === "won_claimed"
          ? "border-emerald-400/25 bg-zinc-950/75"
          : n.kind === "lost"
            ? "border-rose-400/25 bg-rose-500/10"
            : "border-white/[0.08] bg-zinc-950/75";

    return (
      <div
        key={n.id}
        className={`rounded-xl border p-3 text-xs transition-colors ${borderTint}`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="font-bold text-white">{n.title}</div>
          <span className="shrink-0 text-[10px] text-zinc-400">
            {formatRelTime(n.timestampMs)}
          </span>
        </div>
        <p className="mt-1 text-[11px] leading-relaxed text-zinc-300">{n.body}</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {n.actionableClaim && n.market && n.claimAmountUsdc ? (
            <button
              type="button"
              disabled={claimingPda === n.marketPda}
              onClick={() =>
                void onClaimWin({
                  market: n.market!,
                  side: n.market!.state.winner ?? "yes",
                  winningTokens: n.claimAmountUsdc!,
                })
              }
              className="rounded-lg bg-emerald-500 px-3 py-1.5 text-[11px] font-bold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              {claimingPda === n.marketPda
                ? "Claiming..."
                : `Claim +${n.claimAmountUsdc.toFixed(2)} ${collateralSymbol} ke Wallet`}
            </button>
          ) : null}
          {n.market && (
            <button
              type="button"
              onClick={() => {
                onOpenMarket(n.market!);
                onClose();
              }}
              className="rounded-lg border border-white/[0.1] bg-zinc-900 px-2.5 py-1 text-[11px] font-semibold text-zinc-200 hover:bg-zinc-800"
            >
              Lihat Market →
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="pp-animate-backdrop fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-sm"
    >
      <div className="pp-animate-modal flex h-full w-full max-w-md flex-col border-l border-white/[0.1] bg-[#111218] p-5 shadow-2xl">
        {/* Header */}
        <div className="mb-4 flex items-center justify-between border-b border-white/[0.08] pb-3.5">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-white">
              <Bell className="h-4 w-4 text-emerald-400" />
              Notifikasi &amp; Riwayat Akun
            </h2>
            <p className="font-mono text-[10px] text-zinc-400">
              {activePubkey
                ? `Wallet ${activePubkey.slice(0, 6)}...${activePubkey.slice(-6)} • ${cluster}`
                : "Connect wallet untuk melihat histori"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
            aria-label="Close activity drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Account Summary KPI */}
        <div className="mb-4 grid grid-cols-4 gap-2 text-center">
          <div className="rounded-xl border border-white/[0.07] bg-zinc-950/75 p-2">
            <div className="text-[9px] uppercase text-zinc-500">Live</div>
            <div className="font-mono text-sm font-bold text-cyan-300 tabular-nums">
              {summary.liveCount}
            </div>
          </div>
          <div className="rounded-xl border border-white/[0.07] bg-zinc-950/75 p-2">
            <div className="text-[9px] uppercase text-zinc-500">Menang</div>
            <div className="font-mono text-sm font-bold text-emerald-300 tabular-nums">
              {summary.winsCount}
            </div>
          </div>
          <div className="rounded-xl border border-white/[0.07] bg-zinc-950/75 p-2">
            <div className="text-[9px] uppercase text-zinc-500">Kalah</div>
            <div className="font-mono text-sm font-bold text-rose-300 tabular-nums">
              {summary.lossesCount}
            </div>
          </div>
          <div className="rounded-xl border border-white/[0.07] bg-zinc-950/75 p-2">
            <div className="text-[9px] uppercase text-zinc-500">Claimable</div>
            <div className="font-mono text-sm font-bold text-amber-300 tabular-nums">
              ${summary.totalClaimableUsdc.toFixed(1)}
            </div>
          </div>
        </div>

        {/* Sub-Tabs */}
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex gap-1 rounded-xl bg-zinc-900/90 p-1 ring-1 ring-white/[0.08]">
            <button
              type="button"
              onClick={() => setTab("notifications")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all ${
                tab === "notifications"
                  ? "bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/30"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              <Bell className="h-3.5 w-3.5" />
              Notifikasi ({summary.notifications.length})
            </button>
            <button
              type="button"
              onClick={() => setTab("history")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all ${
                tab === "history"
                  ? "bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-400/30"
                  : "text-zinc-400 hover:text-white"
              }`}
            >
              <History className="h-3.5 w-3.5" />
              Riwayat ({summary.items.length})
            </button>
          </div>

          {tab === "notifications" && summary.unreadCount > 0 && (
            <button
              type="button"
              onClick={onMarkAllRead}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-cyan-300 hover:underline"
            >
              <CheckCheck className="h-3.5 w-3.5" /> Tandai dibaca
            </button>
          )}
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-2.5 overflow-y-auto pr-1">
          {tab === "notifications" ? (
            summary.notifications.length === 0 ? (
              <div className="rounded-xl border border-white/[0.08] bg-zinc-950/70 p-6 text-center text-xs text-zinc-400">
                Belum ada notifikasi menang/kalah. Setelah kamu pasang taruhan di market,
                hasil &amp; tombol Claim otomatis muncul di sini!
              </div>
            ) : (
              summary.notifications.map(renderNotificationCard)
            )
          ) : summary.items.length === 0 ? (
            <div className="rounded-xl border border-white/[0.08] bg-zinc-950/70 p-6 text-center text-xs text-zinc-400">
              Belum ada riwayat taruhan untuk wallet ini di jaringan {cluster}.
            </div>
          ) : (
            summary.items.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-white/[0.08] bg-zinc-950/75 p-3 text-xs"
              >
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  {renderBadge(item)}
                  <span className="text-[10px] text-zinc-500">
                    {formatRelTime(item.timestampMs)}
                  </span>
                </div>
                <div className="font-semibold text-white">{item.question}</div>
                <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400 tabular-nums">
                  <span>
                    Pilih: <strong className="text-white">{item.side.toUpperCase()}</strong>
                    {item.stakeUsdc > 0
                      ? ` • Modal ${item.stakeUsdc.toFixed(2)} ${collateralSymbol}`
                      : ` • Holding ${item.tokensHeldOrWon.toFixed(2)} ${item.side.toUpperCase()}`}
                  </span>
                  <div className="flex items-center gap-2">
                    {item.txSig && (
                      <a
                        href={solscanTxUrl(item.txSig, cluster)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-0.5 text-cyan-300 hover:underline"
                      >
                        Tx <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    {item.market && (
                      <button
                        type="button"
                        onClick={() => {
                          onOpenMarket(item.market!);
                          onClose();
                        }}
                        className="font-semibold text-emerald-300 hover:underline"
                      >
                        Detail →
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
