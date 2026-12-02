/**
 * The realism pass (2026-12-02, written in Claude Code, outside Kiro): a narrow flashlight that
 * only reveals what it actually lights, and entities that move like something wrong.
 */
import { describe, expect, it } from 'vitest';
import { beamCone } from '../src/host/beam';
import { EDGE_DEG, LOCK_ACQUIRE_DEG, LOCK_HOLD_DEG, REVEAL_DEG, createGame, eyeOf, startGame, stepGame } from '../src/host/game/session';
import type { GameState, Ghost, GhostKind, Vec3 } from '../src/host/game/types';
import { TWITCH_MAX_DEG, createTwitch, stepTwitch, type Twitch } from '../src/host/twitch';

const DT = 1 / 60;
const rad = (deg: number) => (deg * Math.PI) / 180;

/** A hunt with one wraith held 6 m ahead (inside the fog-free range). */
function huntWithGhost(): { state: GameState; ghost: Ghost } {
  const state = createGame();
  startGame(state);
  for (let i = 0; i < 600 && state.ghosts.length === 0; i++) stepGame(state, { dir: { x: 0, y: 1, z: 0 }, uvHeld: false }, DT);
  const ghost = state.ghosts[0]!;
  return { state, ghost };
}

/** The beam pointed `deg` degrees to the side of the ghost. */
function aimBeside(state: GameState, ghost: Ghost, deg: number): Vec3 {
  const eye = eyeOf(state);
  const d = { x: ghost.pos.x - eye.x, y: ghost.pos.y - eye.y, z: ghost.pos.z - eye.z };
  const len = Math.hypot(d.x, d.y, d.z);
  const [x, z] = [d.x / len, d.z / len];
  const c = Math.cos(rad(deg));
  const s = Math.sin(rad(deg));
  return { x: x * c - z * s, y: d.y / len, z: x * s + z * c };
}

/** Holds the ghost still at (0.4, 1.7, 6 m ahead) and aims `deg` beside it for `sec` seconds. */
function hold(state: GameState, ghost: Ghost, deg: number, sec: number): void {
  for (let i = 0; i < Math.round(sec / DT); i++) {
    ghost.pos = { x: 0.4, y: 1.7, z: state.playerZ - 6 };
    stepGame(state, { dir: aimBeside(state, ghost, deg), uvHeld: false }, DT);
  }
}

describe('a narrow flashlight (realism R1)', () => {
  it('reveals an entity only inside the beam: clear at 8°, a glimpse at the edge, nothing outside', () => {
    const lit = huntWithGhost();
    hold(lit.state, lit.ghost, 8, 1.5);
    expect(lit.ghost.reveal).toBeGreaterThan(0.95);

    const edge = huntWithGhost();
    hold(edge.state, edge.ghost, (REVEAL_DEG + EDGE_DEG) / 2, 1.5);
    expect(edge.ghost.reveal).toBeGreaterThan(0.2);
    expect(edge.ghost.reveal).toBeLessThan(0.4);

    const dark = huntWithGhost();
    hold(dark.state, dark.ghost, EDGE_DEG + 2, 1.5);
    expect(dark.ghost.reveal).toBeLessThan(0.02);
  });

  it('is narrow: nothing is revealed further than 18° from the beam centre', () => {
    expect(EDGE_DEG).toBeLessThanOrEqual(18);
    const { state, ghost } = huntWithGhost();
    hold(state, ghost, 19, 1.5);
    expect(ghost.reveal).toBeLessThan(0.02);
  });

  it('keeps a lock anywhere inside the hold cone: the reveal cone never drops it first', () => {
    expect(REVEAL_DEG).toBeGreaterThanOrEqual(LOCK_HOLD_DEG);
    const { state, ghost } = huntWithGhost();
    hold(state, ghost, 3, 1);
    expect(state.lockedId).toBe(ghost.id);
    hold(state, ghost, LOCK_HOLD_DEG - 0.5, 2);
    expect(state.lockedId).toBe(ghost.id);
  });

  it('draws the same cone the rules use: full light over the lock cone, dark past the reveal edge', () => {
    const cone = beamCone();
    expect(cone.angle).toBeCloseTo(rad(EDGE_DEG), 6);
    // three.js SpotLight: full intensity inside angle × (1 − penumbra), none outside angle.
    expect((cone.angle * (1 - cone.penumbra) * 180) / Math.PI).toBeCloseTo(LOCK_ACQUIRE_DEG, 4);
  });
});

describe('entities move like something wrong (realism R3)', () => {
  /** A seeded generator, so a failure replays. */
  function seeded(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
      a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
      return a / 4294967296;
    };
  }

  /** `sec` seconds at 60 fps; the pose after every frame. */
  function run(kind: GhostKind, seed: number, sec: number): Twitch[] {
    const rand = seeded(seed);
    const twitch = createTwitch(rand);
    const out: Twitch[] = [];
    for (let i = 0; i < sec * 60; i++) {
      stepTwitch(twitch, kind, DT, rand);
      out.push({ ...twitch });
    }
    return out;
  }

  const KINDS: GhostKind[] = ['wraith', 'mimic', 'matron'];

  it('stays within a small offset: never more than its kind’s tilt, 0.15 m aside or 0.08 m up or down', () => {
    for (const kind of KINDS) {
      for (let seed = 1; seed <= 20; seed++) {
        for (const pose of run(kind, seed, 20)) {
          expect(Math.abs(pose.angle)).toBeLessThanOrEqual(rad(TWITCH_MAX_DEG[kind]) + 1e-9);
          expect(Math.abs(pose.dx)).toBeLessThanOrEqual(0.15);
          expect(Math.abs(pose.dy)).toBeLessThanOrEqual(0.08);
        }
      }
    }
  });

  it('jerks: the head snaps at least 2.5° in a single frame, several times in 20 s, the mimic most', () => {
    const snaps = (kind: GhostKind) =>
      run(kind, 7, 20).filter((pose, i, all) => i > 0 && Math.abs(pose.angle - all[i - 1]!.angle) > rad(2.5)).length;
    expect(snaps('matron')).toBeGreaterThanOrEqual(3);
    expect(snaps('wraith')).toBeGreaterThanOrEqual(5);
    expect(snaps('mimic')).toBeGreaterThan(snaps('wraith'));
  });

  it('holds still between jerks: in every 20 s there is a full second that moves less than 1°', () => {
    for (const kind of KINDS) {
      const poses = run(kind, 3, 20);
      let stillSecond = false;
      for (let i = 60; i < poses.length && !stillSecond; i++) {
        let moved = 0;
        for (let j = i - 59; j <= i; j++) moved += Math.abs(poses[j]!.angle - poses[j - 1]!.angle);
        stillSecond = moved < rad(1);
      }
      expect(stillSecond, kind).toBe(true);
    }
  });

  it('only the mimic stutters, and not all the time', () => {
    const mimic = run('mimic', 11, 30);
    const stuttering = mimic.filter((pose) => pose.stutterHz > 0).length / mimic.length;
    expect(stuttering).toBeGreaterThan(0.15);
    expect(stuttering).toBeLessThan(0.75);
    for (const kind of ['wraith', 'matron'] as const) expect(run(kind, 11, 30).every((pose) => pose.stutterHz === 0)).toBe(true);
  });
});
