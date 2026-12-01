import { useSyncExternalStore } from "react";

let currentEpochSecs = Math.floor(Date.now() / 1000);
let tickTimer: ReturnType<typeof setInterval> | null = null;
const clockListeners = new Set<() => void>();

function startClockIfNeeded(): void {
  if (tickTimer || typeof window === "undefined") return;
  tickTimer = setInterval(() => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") {
      return;
    }
    const next = Math.floor(Date.now() / 1000);
    if (next !== currentEpochSecs) {
      currentEpochSecs = next;
      for (const listener of clockListeners) {
        listener();
      }
    }
  }, 1000);
}

function stopClockIfIdle(): void {
  if (clockListeners.size === 0 && tickTimer) {
    clearInterval(tickTimer);
    tickTimer = null;
  }
}

function subscribeToClock(listener: () => void): () => void {
  clockListeners.add(listener);
  startClockIfNeeded();
  return () => {
    clockListeners.delete(listener);
    stopClockIfIdle();
  };
}

function getClockSnapshot(): number {
  return currentEpochSecs;
}

const noopSubscribe = () => () => {};

/**
 * Shared 1-second clock subscription powered by `useSyncExternalStore`.
 * Components pass `enabled = false` when resolved/static so they receive zero
 * per-second re-renders.
 */
export function useLiveClockSecs(enabled = true): number {
  return useSyncExternalStore(
    enabled ? subscribeToClock : noopSubscribe,
    getClockSnapshot,
    getClockSnapshot,
  );
}

/**
 * Coarse quantized clock (e.g. every 10s) for root list filters, counts,
 * and long-dated cards so non-urgent UI avoids unnecessary 1s React diffs.
 */
export function useCoarseClockSecs(stepSecs = 10): number {
  const safeStep = Math.max(2, Math.floor(stepSecs));
  return useSyncExternalStore(
    subscribeToClock,
    () => Math.floor(currentEpochSecs / safeStep) * safeStep,
    () => Math.floor(currentEpochSecs / safeStep) * safeStep,
  );
}
