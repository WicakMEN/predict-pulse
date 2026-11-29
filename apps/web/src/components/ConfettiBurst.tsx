import type { CSSProperties } from "react";

interface ConfettiBurstProps {
  burstKey: number;
}

const PARTICLES = [
  { tx: "-48px", ty: "-34px", rot: "-140deg", color: "#34d399" },
  { tx: "-28px", ty: "-52px", rot: "120deg", color: "#38bdf8" },
  { tx: "0px", ty: "-58px", rot: "180deg", color: "#fbbf24" },
  { tx: "26px", ty: "-50px", rot: "-110deg", color: "#34d399" },
  { tx: "52px", ty: "-32px", rot: "150deg", color: "#a78bfa" },
  { tx: "-62px", ty: "-10px", rot: "90deg", color: "#fb7185" },
  { tx: "62px", ty: "-8px", rot: "-95deg", color: "#38bdf8" },
  { tx: "-38px", ty: "16px", rot: "110deg", color: "#fbbf24" },
  { tx: "38px", ty: "18px", rot: "-140deg", color: "#34d399" },
  { tx: "12px", ty: "-36px", rot: "200deg", color: "#f472b6" },
  { tx: "-14px", ty: "-40px", rot: "-170deg", color: "#22d3ee" },
];

export function ConfettiBurst({ burstKey }: ConfettiBurstProps) {
  if (burstKey <= 0) return null;

  return (
    <div
      key={burstKey}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      <div className="relative flex h-full w-full items-center justify-center">
        {PARTICLES.map((p, idx) => {
          const style: CSSProperties = {
            backgroundColor: p.color,
            ["--tx" as string]: p.tx,
            ["--ty" as string]: p.ty,
            ["--rot" as string]: p.rot,
          };
          return (
            <span
              key={idx}
              style={style}
              className="pp-confetti-dot absolute h-2 w-2 rounded-xs"
            />
          );
        })}
      </div>
    </div>
  );
}
