/** Latency statistics over the last RTT/2 samples of one link (controller-reliability Req 6.3). */
export interface LatencyStats {
  p50: number;
  p95: number;
  min: number;
  n: number;
}

export const MAX_LATENCY_SAMPLES = 60;

const round1 = (x: number) => Math.round(x * 10) / 10;

/** Nearest-rank p50 and p95, the minimum and the count, in ms to one decimal; null when empty. */
export function latencyStats(samples: readonly number[]): LatencyStats | null {
  if (samples.length === 0) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = (p: number) => sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)]!;
  return { p50: round1(rank(50)), p95: round1(rank(95)), min: round1(sorted[0]!), n: sorted.length };
}
