/**
 * The path one particle of a banished entity takes into the player's hands (haunting G1.1):
 * an eased flight along the line from the entity to the hands, swirling around that line.
 * The swirl's radius is at most `SWIRL_RADIUS` and shrinks to 0 at both ends.
 * Spec: .kiro/specs/phantom-haunting/design.md (written outside Kiro).
 */
import type { Vec3 } from './game/types';

/** Largest distance, in metres, a particle strays from the straight line. */
export const SWIRL_RADIUS = 0.6;
/** Turns of the swirl over the whole flight. */
const TURNS = 2.25;

function ease(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

/** A stable phase in [0, 2π) per particle. */
function phaseOf(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return (x - Math.floor(x)) * Math.PI * 2;
}

export function capturePoint(start: Vec3, target: Vec3, t: number, seed: number): Vec3 {
  const time = Number.isFinite(t) ? t : 0;
  if (time <= 0) return { x: start.x, y: start.y, z: start.z };
  if (time >= 1) return { x: target.x, y: target.y, z: target.z };

  const e = ease(time);
  const dx = target.x - start.x;
  const dy = target.y - start.y;
  const dz = target.z - start.z;
  const base = { x: start.x + dx * e, y: start.y + dy * e, z: start.z + dz * e };

  // Two unit vectors at right angles to the line (any pair when the line has no length).
  const len = Math.hypot(dx, dy, dz);
  const d = len > 1e-9 ? { x: dx / len, y: dy / len, z: dz / len } : { x: 0, y: 0, z: -1 };
  const ref = Math.abs(d.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  let u = { x: d.y * ref.z - d.z * ref.y, y: d.z * ref.x - d.x * ref.z, z: d.x * ref.y - d.y * ref.x };
  const ul = Math.hypot(u.x, u.y, u.z);
  u = { x: u.x / ul, y: u.y / ul, z: u.z / ul };
  const v = { x: d.y * u.z - d.z * u.y, y: d.z * u.x - d.x * u.z, z: d.x * u.y - d.y * u.x };

  // 0.98: keep rounding from ever pushing a point past the limit.
  const r = SWIRL_RADIUS * 0.98 * Math.sin(Math.PI * time);
  const a = phaseOf(seed) + time * TURNS * Math.PI * 2;
  const c = Math.cos(a) * r;
  const s = Math.sin(a) * r;
  return { x: base.x + u.x * c + v.x * s, y: base.y + u.y * c + v.y * s, z: base.z + u.z * c + v.z * s };
}
