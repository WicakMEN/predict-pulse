import { useId } from "react";

interface PredictPulseLogoProps {
  size?: number;
  className?: string;
}

/**
 * Unboxed brand mark combining a live market pulse wave transitioning into an
 * upward breakout trajectory with a glowing apex node.
 */
export function PredictPulseLogo({ size = 34, className = "" }: PredictPulseLogoProps) {
  const gradId = useId();
  const arcGradId = useId();

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`shrink-0 ${className}`}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="4" y1="29" x2="36" y2="7" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#10b981" />
          <stop offset="55%" stopColor="#2dd4bf" />
          <stop offset="100%" stopColor="#38bdf8" />
        </linearGradient>
        <linearGradient id={arcGradId} x1="7" y1="33" x2="34" y2="23" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#10b981" stopOpacity="0.2" />
          <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.7" />
        </linearGradient>
      </defs>

      {/* Subtle momentum orbit arc */}
      <path
        d="M7 31.5C15.5 35.5 26 32.5 34.5 23.5"
        stroke={`url(#${arcGradId})`}
        strokeWidth="2.1"
        strokeLinecap="round"
      />

      {/* Rising pulse trajectory into breakout arrow */}
      <path
        d="M3.5 23H10.5L14.5 11.5L20.5 28.5L26 14.5L34.5 7.5"
        stroke={`url(#${gradId})`}
        strokeWidth="3.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Crisp directional apex chevron */}
      <path
        d="M28.5 7.2H34.8V13.5"
        stroke="#38bdf8"
        strokeWidth="3.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Live breakout pulse beacon */}
      <circle cx="34.8" cy="7.2" r="4.5" fill="#38bdf8" fillOpacity="0.24" />
      <circle cx="34.8" cy="7.2" r="2.1" fill="#34d399" />
    </svg>
  );
}
