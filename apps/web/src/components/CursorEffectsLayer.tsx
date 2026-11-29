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
 * Interactive cursor-reactive layer:
 * 1. Smooth GPU-lerped ambient halo following the pointer.
 * 2. Lightweight canvas stardust particles spawned along cursor motion.
 * 3. Updates `--spot-x` / `--spot-y` on hovered `.pp-spotlight` cards with zero React re-renders.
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
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const resize = () => {
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      canvas.style.width = `${window.innerWidth}px`;
      canvas.style.height = `${window.innerHeight}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    let targetX = window.innerWidth * 0.5;
    let targetY = window.innerHeight * 0.25;
    let currentX = targetX;
    let currentY = targetY;
    let lastSpawnX = targetX;
    let lastSpawnY = targetY;
    let visible = false;
    let rafId = 0;

    const palette = theme === "light" ? LIGHT_PALETTE : DARK_PALETTE;
    const particles: TrailParticle[] = [];

    const spawnBurst = (x: number, y: number, dx: number, dy: number) => {
      const dist = Math.hypot(dx, dy);
      if (dist < 10) return;
      const count = dist > 42 ? 2 : 1;
      for (let i = 0; i < count; i++) {
        if (particles.length >= 38) particles.shift();
        const angle = Math.atan2(dy, dx) + (Math.random() - 0.5) * 1.4;
        const speed = 0.25 + Math.random() * 0.65;
        particles.push({
          x: x + (Math.random() - 0.5) * 6,
          y: y + (Math.random() - 0.5) * 6,
          vx: Math.cos(angle) * speed * 0.35 + (Math.random() - 0.5) * 0.3,
          vy: -0.35 - Math.random() * 0.45,
          life: 1,
          maxLife: 28 + Math.random() * 14,
          size: 1.7 + Math.random() * 2.1,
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

      spawnBurst(e.clientX, e.clientY, e.clientX - lastSpawnX, e.clientY - lastSpawnY);

      if (e.target instanceof Element) {
        const card = e.target.closest(".pp-spotlight");
        if (card instanceof HTMLElement) {
          const rect = card.getBoundingClientRect();
          card.style.setProperty("--spot-x", `${e.clientX - rect.left}px`);
          card.style.setProperty("--spot-y", `${e.clientY - rect.top}px`);
        }
      }
    };

    const onPointerLeave = () => {
      visible = false;
      halo.style.opacity = "0";
    };

    const tick = () => {
      currentX += (targetX - currentX) * 0.14;
      currentY += (targetY - currentY) * 0.14;

      if (visible) {
        halo.style.opacity = theme === "light" ? "0.7" : "0.95";
        halo.style.transform = `translate3d(${currentX - 270}px, ${currentY - 270}px, 0)`;
      }

      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.x += p.vx;
        p.y += p.vy;
        p.life -= 1 / p.maxLife;
        if (p.life <= 0) {
          particles.splice(i, 1);
          continue;
        }
        const alpha = p.life * (theme === "light" ? 0.55 : 0.72);
        const radius = p.size * (0.4 + p.life * 0.6);

        ctx.beginPath();
        ctx.arc(p.x, p.y, radius * 2.1, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${p.color}, ${alpha * 0.22})`;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${p.color}, ${alpha})`;
        ctx.fill();
      }

      if (!document.hidden) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const onVisibilityChange = () => {
      if (!document.hidden) {
        rafId = window.requestAnimationFrame(tick);
      } else if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("mouseleave", onPointerLeave);
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", onVisibilityChange);
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("mouseleave", onPointerLeave);
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (rafId) window.cancelAnimationFrame(rafId);
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    };
  }, [enabled, theme]);

  if (!enabled) return null;

  const haloBackground =
    theme === "light"
      ? "radial-gradient(circle, rgba(16,185,129,0.16) 0%, rgba(14,165,233,0.12) 38%, rgba(139,92,246,0.06) 62%, transparent 74%)"
      : theme === "aurora"
        ? "radial-gradient(circle, rgba(16,185,129,0.14) 0%, rgba(56,189,248,0.11) 36%, rgba(139,92,246,0.08) 60%, transparent 74%)"
        : "radial-gradient(circle, rgba(16,185,129,0.11) 0%, rgba(56,189,248,0.07) 42%, transparent 72%)";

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
