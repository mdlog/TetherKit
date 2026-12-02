/**
 * How an entity's body moves on top of its path through the corridor (realism R3, 2026-12-02,
 * written in Claude Code outside Kiro): it holds perfectly still, then the head and shoulders
 * snap to a new tilt in a single frame, and hold again. The Mimic also stutters for stretches:
 * its body is redrawn only 7–10 times a second, like footage with frames missing.
 *
 * Visual only. The game rules (and the lock) use the entity's real position.
 */
import type { GhostKind } from './game/types';

/** The largest tilt of each kind, in degrees. */
export const TWITCH_MAX_DEG: Record<GhostKind, number> = { wraith: 10, mimic: 14, matron: 7 };
/** Seconds between snaps. */
const GAP_SEC: Record<GhostKind, [number, number]> = { wraith: [1.2, 3.5], mimic: [0.5, 1.6], matron: [2.5, 5] };
const MAX_DX = 0.15;
const MAX_DY = 0.08;

export interface Twitch {
  /** Roll of the body, in radians. */
  angle: number;
  /** Offset in metres, sideways and up. */
  dx: number;
  dy: number;
  /** Seconds until the next snap. */
  wait: number;
  /** While > 0, the body's position is redrawn only this many times a second. */
  stutterHz: number;
  /** Seconds left of the current stutter (or smooth) stretch. */
  stutterLeft: number;
}

export function createTwitch(rand: () => number): Twitch {
  return { angle: 0, dx: 0, dy: 0, wait: 0.4 + rand() * 1.6, stutterHz: 0, stutterLeft: 0.5 + rand() };
}

const between = ([lo, hi]: [number, number], rand: () => number) => lo + (hi - lo) * rand();

/** Advances the body's pose by `dt` seconds. */
export function stepTwitch(twitch: Twitch, kind: GhostKind, dt: number, rand: () => number): void {
  const max = (TWITCH_MAX_DEG[kind] * Math.PI) / 180;
  twitch.wait -= dt;
  if (twitch.wait <= 0) {
    twitch.wait = between(GAP_SEC[kind], rand);
    const tilted = Math.abs(twitch.angle) > 0.3 * max;
    if (tilted && rand() < 0.6) {
      // Back to (nearly) upright.
      twitch.angle = (rand() * 2 - 1) * 0.15 * max;
      twitch.dx = (rand() * 2 - 1) * 0.3 * MAX_DX;
      twitch.dy = (rand() * 2 - 1) * 0.3 * MAX_DY;
    } else {
      // A hard tilt, to the other side if it is already leaning.
      const side = tilted ? -Math.sign(twitch.angle) : rand() < 0.5 ? -1 : 1;
      twitch.angle = side * max * (0.6 + 0.4 * rand());
      // The body leans the way the head drops (a negative roll leans right).
      twitch.dx = -side * MAX_DX * (0.4 + 0.6 * rand());
      twitch.dy = -MAX_DY * rand();
    }
  }
  if (kind === 'mimic') {
    twitch.stutterLeft -= dt;
    if (twitch.stutterLeft <= 0) {
      twitch.stutterHz = twitch.stutterHz > 0 ? 0 : rand() < 0.5 ? 7 : 10;
      twitch.stutterLeft = 0.8 + rand() * 1.6;
    }
  }
}
