/**
 * Smooth light flicker that never flashes more than 3 times a second (haunting G2.5).
 * Two slow sines (0.9 Hz and 1.5 Hz) instead of random noise: dark dips are soft and rare.
 * Spec: .kiro/specs/phantom-haunting/design.md (written outside Kiro).
 */

function phase(seed: number): number {
  const x = Math.sin(seed * 91.345 + 47.853) * 43758.5453;
  return (x - Math.floor(x)) * Math.PI * 2;
}

/**
 * A brightness factor in [1 - depth, 1] at time `t` (seconds). `depth` is clamped to [0, 1];
 * non-finite input gives 1 (no flicker). Different seeds wander out of step with each other.
 */
export function waver(t: number, depth: number, seed = 0): number {
  if (!Number.isFinite(t) || !Number.isFinite(depth) || !Number.isFinite(seed)) return 1;
  const d = Math.max(0, Math.min(1, depth));
  if (d === 0) return 1;
  const s = 0.6 * Math.sin(2 * Math.PI * 0.9 * t + phase(seed)) + 0.4 * Math.sin(2 * Math.PI * 1.5 * t + phase(seed + 1));
  const dim = 0.5 + 0.5 * s; // 0..1
  return 1 - d * dim;
}

/**
 * How much a banished entity's body swells and shrinks while UV Surge burns it: a size factor
 * around 1, up to ±8% at full banish progress. 2.5 swells a second: the body carries the bright
 * burn band under bloom, so a faster pulse would flash.
 */
export function banishPulse(t: number, banish: number): number {
  if (!Number.isFinite(t) || !Number.isFinite(banish)) return 1;
  return 1 + Math.max(0, Math.min(1, banish)) * 0.08 * Math.sin(2 * Math.PI * 2.5 * t);
}
