/**
 * Candles that gutter and go out as an entity passes, then relight a few seconds later
 * (haunting G2.4). Pure, so the rule is tested without a renderer.
 * Spec: .kiro/specs/phantom-haunting/design.md (written outside Kiro).
 */

export interface CandleState {
  /** 1 lit, 0 out. */
  flame: number;
  /** Seconds the flame has been out with nothing near. */
  outFor: number;
}

/** An entity closer than this (metres) snuffs the candle. */
export const SNUFF_DISTANCE = 2.5;
/** How long a snuffed candle stays out once nothing is near. */
export const RELIGHT_AFTER_SEC = 3;
const FALL_PER_SEC = 2.5;
const RISE_PER_SEC = 1.25;

/** `nearest`: distance to the closest entity still in play (non-finite counts as far). */
export function stepCandle(c: CandleState, nearest: number, dt: number): CandleState {
  const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const flame = Math.max(0, Math.min(1, Number.isFinite(c.flame) ? c.flame : 1));
  const near = Number.isFinite(nearest) && nearest < SNUFF_DISTANCE;
  if (near) return { flame: Math.max(0, flame - FALL_PER_SEC * step), outFor: 0 };

  const outFor = (Number.isFinite(c.outFor) ? c.outFor : 0) + step;
  if (flame > 0) return { flame: Math.min(1, flame + RISE_PER_SEC * step), outFor: 0 };
  // Out: wait, then relight with whatever is left of this step.
  const rising = Math.max(0, outFor - RELIGHT_AFTER_SEC);
  return { flame: Math.min(1, RISE_PER_SEC * Math.min(step, rising)), outFor };
}
