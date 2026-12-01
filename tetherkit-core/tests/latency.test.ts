/** Latency statistics for the HUD (controller-reliability Req 6.3). */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { latencyStats } from '../src/link/latency';

describe('latencyStats', () => {
  it('is null without samples', () => {
    expect(latencyStats([])).toBeNull();
  });

  it('uses nearest-rank percentiles', () => {
    expect(latencyStats([10])).toEqual({ p50: 10, p95: 10, min: 10, n: 1 });
    const hundred = Array.from({ length: 100 }, (_, i) => 100 - i);
    expect(latencyStats(hundred)).toEqual({ p50: 50, p95: 95, min: 1, n: 100 });
    expect(latencyStats([3.14, 2.71, 9.99])).toEqual({ p50: 3.1, p95: 10, min: 2.7, n: 3 });
  });

  it('min ≤ p50 ≤ p95 ≤ max, and n is the sample count', () => {
    fc.assert(
      fc.property(fc.array(fc.double({ min: 0, max: 10_000, noNaN: true }), { minLength: 1, maxLength: 80 }), (samples) => {
        const stats = latencyStats(samples)!;
        const max = Math.max(...samples);
        expect(stats.n).toBe(samples.length);
        expect(stats.min).toBeLessThanOrEqual(stats.p50);
        expect(stats.p50).toBeLessThanOrEqual(stats.p95);
        expect(stats.p95).toBeLessThanOrEqual(Math.round(max * 10) / 10);
      }),
    );
  });
});
