import { useEffect, useRef } from "react";
import type { UiTheme } from "../lib/ux-helpers";

interface CursorEffectsLayerProps {
  theme: UiTheme;
  enabled: boolean;
}

interface TrailParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
}

const DARK_PALETTE = [
  "52, 211, 153",  // emerald
  "56, 189, 248",  // cyan
  "167, 139, 250", // violet
  "251, 191, 36",  // amber accent
];

const LIGHT_PALETTE = [
  "5, 150, 105",  // deep emerald
  "2, 132, 199",  // ocean cyan
  "124, 58, 237", // violet
  "217, 119, 6",  // warm gold
];

/**
 * Demand-driven GPU cursor layer:
 * 1. Smoothly lerps ambient halo and draws lightweight stardust particles ONLY while moving/fading.
 * 2. Sleeps completely (`0` rAF frames, `0` canvas clears) once pointer settles and particles fade.
 * 3. Updates `.pp-spotlight` CSS vars inside rAF (never forcing sync layout on raw pointermove).
 */
export function CursorEffectsLayer({ theme, enabled }: CursorEffectsLayerProps) {
  const haloRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (window.matchMedia("(pointer: coarse)").matches) return;

    const canvas = canvasRef.current;
    const halo = haloRef.current;
    if (!canvas || !halo) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    let viewW = window.innerWidth;
    let viewH = window.innerHeight;

    const resize = () => {
      viewW = window.innerWidth;
      viewH = window.innerHeight;
      canvas.width = Math.floor(viewW * dpr);
      canvas.height = Math.floor(viewH * dpr);
      canvas.style.width = `${viewW}px`;
      canvas.style.height = `${viewH}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    let targetX = viewW * 0.5;
    let targetY = viewH * 0.25;
    let currentX = targetX;
    let currentY = targetY;
    let lastSpawnX = targetX;
    let lastSpawnY = targetY;
    let visible = false;
    let canvasDirty = false;
    let pendingSpotCard: HTMLElement | null = null;
    let spotDirty = false;
    let rafId = 0;

    const palette = theme === "light" ? LIGHT_PALETTE : DARK_PALETTE;
    const particles: TrailParticle[] = [];

    const wake = () => {
      if (!rafId && !document.hidden) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const spawnBurst = (x: number, y: number, dx: number, dy: number) => {
      const dist = Math.hypot(dx, dy);
      if (dist < 14) return;
      const count = dist > 48 ? 2 : 1;
      for (let i = 0; i < count; i++) {
        if (particles.length >= 26) particles.shift();
        const angle = Math.atan2(dy, dx) + (Math.random() - 0.5) * 1.3;
        const speed = 0.22 + Math.random() * 0.55;
        particles.push({
          x: x + (Math.random() - 0.5) * 5,
          y: y + (Math.random() - 0.5) * 5,
          vx: Math.cos(angle) * speed * 0.32 + (Math.random() - 0.5) * 0.25,
          vy: -0.3 - Math.random() * 0.4,
          life: 1,
          maxLife: 24 + Math.random() * 12,
          size: 1.5 + Math.random() * 1.9,
          color: palette[Math.floor(Math.random() * palette.length)],
        });
      }
      lastSpawnX = x;
      lastSpawnY = y;
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType && e.pointerType !== "mouse" && e.pointerType !== "pen") {
        return;
      }
      targetX = e.clientX;
      targetY = e.clientY;
      visible = true;

      spawnBurst(targetX, targetY, targetX - lastSpawnX, targetY - lastSpawnY);

      if (e.target instanceof Element) {
        const card = e.target.closest(".pp-spotlight");
        pendingSpotCard = card instanceof HTMLElement ? card : null;
        spotDirty = pendingSpotCard !== null;
      } else {
        pendingSpotCard = null;
        spotDirty = false;
      }
      wake();
    };

    const onPointerLeave = () => {
      visible = false;
      pendingSpotCard = null;
      spotDirty = false;
      halo.style.opacity = "0";
    };

    const tick = () => {
      rafId = 0;
      const dx = targetX - currentX;
      const dy = targetY - currentY;
      const moving = Math.hypot(dx, dy) > 0.35;

      if (moving) {
        currentX += dx * 0.16;
        currentY += dy * 0.16;
      } else {
        currentX = targetX;
        currentY = targetY;
      }

      if (visible) {
        halo.style.opacity = theme === "light" ? "0.65" : "0.9";
        halo.style.transform = `translate3d(${(currentX - 270).toFixed(1)}px, ${(currentY - 270).toFixed(1)}px, 0)`;
      }

      if (spotDirty && pendingSpotCard) {
        const rect = pendingSpotCard.getBoundingClientRect();
        pendingSpotCard.style.setProperty("--spot-x", `${(targetX - rect.left).toFixed(1)}px`);
        pendingSpotCard.style.setProperty("--spot-y", `${(targetY - rect.top).toFixed(1)}px`);
        spotDirty = false;
      }

      if (particles.length > 0 || canvasDirty) {
        ctx.clearRect(0, 0, viewW, viewH);
        canvasDirty = particles.length > 0;
        for (let i = particles.length - 1; i >= 0; i--) {
          const p = particles[i];
          p.x += p.vx;
          p.y += p.vy;
          p.life -= 1 / p.maxLife;
          if (p.life <= 0) {
            particles.splice(i, 1);
            continue;
          }
          const alpha = p.life * (theme === "light" ? 0.5 : 0.68);
          const radius = p.size * (0.4 + p.life * 0.6);

          ctx.beginPath();
          ctx.arc(p.x, p.y, radius * 2, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${p.color}, ${(alpha * 0.2).toFixed(3)})`;
          ctx.fill();

          ctx.beginPath();
          ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${p.color}, ${alpha.toFixed(3)})`;
          ctx.fill();
        }
      }

      // Only continue scheduling frames while motion or particle fade is active
      if (!document.hidden && (moving || particles.length > 0 || canvasDirty)) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden && rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      } else if (!document.hidden && particles.length > 0) {
        wake();
      }
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("mouseleave", onPointerLeave);
    window.addEventListener("resize", resize, { passive: true });
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("mouseleave", onPointerLeave);
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (rafId) window.cancelAnimationFrame(rafId);
      ctx.clearRect(0, 0, viewW, viewH);
    };
  }, [enabled, theme]);

  if (!enabled) return null;

  const haloBackground =
    theme === "light"
      ? "radial-gradient(circle, rgba(16,185,129,0.15) 0%, rgba(14,165,233,0.11) 38%, rgba(139,92,246,0.05) 62%, transparent 74%)"
      : "radial-gradient(circle, rgba(16,185,129,0.13) 0%, rgba(56,189,248,0.1) 36%, rgba(139,92,246,0.07) 60%, transparent 74%)";

  return (
    <>
      <div
        ref={haloRef}
        aria-hidden="true"
        className="pointer-events-none fixed left-0 top-0 z-10 h-[540px] w-[540px] rounded-full opacity-0 transition-opacity duration-300"
        style={{
          background: haloBackground,
          willChange: "transform",
        }}
      />
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-40"
      />
    </>
  );
}
