/**
 * The flashlight's cone, derived from the game rules so the light on screen and the rules agree
 * (realism R1, written in Claude Code outside Kiro): full light over the lock cone, fading to
 * nothing at the reveal edge.
 */
import { EDGE_DEG, LOCK_ACQUIRE_DEG } from './game/session';

/** `angle` and `penumbra` as three.js `SpotLight` takes them. */
export function beamCone(): { angle: number; penumbra: number } {
  return { angle: (EDGE_DEG * Math.PI) / 180, penumbra: 1 - LOCK_ACQUIRE_DEG / EDGE_DEG };
}
