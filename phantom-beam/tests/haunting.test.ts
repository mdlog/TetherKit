/**
 * Tests for the haunting upgrade's pure rules and helpers.
 * Spec: .kiro/specs/phantom-haunting/design.md (written outside Kiro).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createGame, snapshot, startGame, stepGame } from '../src/host/game/session';
import { capturedKinds } from '../src/shared/phantom-protocol';
import { jarSlots, newCaptures } from '../src/controller/jars';
import { capturePoint } from '../src/host/capture-path';
import { waver } from '../src/host/flicker';
import { RELIGHT_AFTER_SEC, SNUFF_DISTANCE, stepCandle, type CandleState } from '../src/host/candles';
import type { Vec3 } from '../src/host/game/types';

const ahead = { x: 0, y: 0, z: -1 };

describe('captured kinds (G1.6)', () => {
  it('banishing appends the kind in order, and a new hunt empties the list', () => {
    const state = createGame();
    startGame(state);
    while (state.ghosts.length === 0) stepGame(state, { dir: ahead, uvHeld: false }, 1 / 60);
    state.ghosts[0]!.banish = 2; // survives one frame of decay, then counts as banished
    stepGame(state, { dir: ahead, uvHeld: false }, 1 / 60);
    expect(state.captured).toEqual(['wraith']);
    expect(snapshot(state).captured).toEqual(['wraith']);
    expect(snapshot(state).captured).not.toBe(state.captured);
    startGame(state);
    expect(state.captured).toEqual([]);
  });

  it('capturedKinds never throws and returns only known kinds, at most max', () => {
    fc.assert(
      fc.property(fc.anything(), (value) => {
        const kinds = capturedKinds(value, 12);
        expect(kinds.length).toBeLessThanOrEqual(12);
        for (const k of kinds) expect(['wraith', 'mimic', 'matron']).toContain(k);
      }),
    );
    expect(capturedKinds(['mimic', 'ghoul', 3, 'matron'])).toEqual(['mimic', 'wraith', 'matron']);
    expect(capturedKinds(Array.from({ length: 20 }, () => 'mimic'))).toHaveLength(12);
  });
});

describe('the phone jar shelf (G1.2, G1.3)', () => {
  it('newCaptures returns what was appended, and nothing when a new hunt shrinks the list', () => {
    expect(newCaptures(['wraith'], ['wraith', 'mimic'])).toEqual(['mimic']);
    expect(newCaptures(['wraith', 'mimic'], [])).toEqual([]);
    expect(newCaptures([], [])).toEqual([]);
  });

  it('jarSlots fills captured kinds first and never shows more than 8 jars', () => {
    expect(jarSlots(['mimic'], 3)).toEqual(['mimic', null, null]);
    expect(jarSlots(['wraith', 'wraith', 'mimic'], 2)).toEqual(['wraith', 'wraith', 'mimic']);
    expect(jarSlots([], 50)).toHaveLength(8);
    expect(jarSlots([], Number.NaN)).toHaveLength(8);
  });
});

describe('the desktop capture stream path (G1.1)', () => {
  const vec = fc.record({
    x: fc.double({ min: -20, max: 20, noNaN: true }),
    y: fc.double({ min: -5, max: 5, noNaN: true }),
    z: fc.double({ min: -64, max: 5, noNaN: true }),
  });

  it('starts exactly at the entity and ends exactly at the hands', () => {
    const start = { x: 1, y: 1.6, z: -12 };
    const target = { x: 0.2, y: 1.1, z: -2 };
    expect(capturePoint(start, target, 0, 7)).toEqual(start);
    expect(capturePoint(start, target, -1, 7)).toEqual(start);
    expect(capturePoint(start, target, Number.NaN, 7)).toEqual(start);
    expect(capturePoint(start, target, 1, 7)).toEqual(target);
    expect(capturePoint(start, target, 3, 7)).toEqual(target);
  });

  it('every point lies within 0.6 m of the straight line from entity to hands', () => {
    fc.assert(
      fc.property(vec, vec, fc.double({ min: 0, max: 1, noNaN: true }), fc.integer({ min: 0, max: 1000 }), (start, target, t, seed) => {
        const p = capturePoint(start, target, t, seed);
        expect(distanceToSegment(p, start, target)).toBeLessThanOrEqual(0.6 + 1e-9);
      }),
    );
  });
});

function distanceToSegment(p: Vec3, a: Vec3, b: Vec3): number {
  const ab = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
  const len2 = ab.x * ab.x + ab.y * ab.y + ab.z * ab.z;
  const u = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y + (p.z - a.z) * ab.z) / len2));
  const dx = p.x - (a.x + ab.x * u);
  const dy = p.y - (a.y + ab.y * u);
  const dz = p.z - (a.z + ab.z * u);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

describe('flicker stays under 3 flashes a second (G2.5)', () => {
  it('waver dips at most 3 times in any second and stays in [1 - depth, 1]', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 1000, noNaN: true }),
        fc.double({ min: 0.05, max: 1, noNaN: true }),
        fc.integer({ min: -1000, max: 1000 }),
        (t0, depth, seed) => {
          const half = 1 - depth / 2;
          let dips = 0;
          let prev = waver(t0, depth, seed);
          for (let i = 0; i <= 1000; i++) {
            const v = waver(t0 + i / 1000, depth, seed);
            expect(v).toBeGreaterThanOrEqual(1 - depth - 1e-12);
            expect(v).toBeLessThanOrEqual(1 + 1e-12);
            if (prev >= half && v < half) dips++;
            prev = v;
          }
          expect(dips).toBeLessThanOrEqual(3);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('waver clamps depth and treats non-finite input as no flicker', () => {
    expect(waver(Number.NaN, 0.5)).toBe(1);
    expect(waver(1, Number.POSITIVE_INFINITY)).toBe(1);
    for (let t = 0; t < 5; t += 0.01) {
      expect(waver(t, 3)).toBeGreaterThanOrEqual(0);
      expect(waver(t, -1)).toBe(1);
    }
  });
});

describe('candles that react to entities (G2.4)', () => {
  const run = (c: CandleState, nearest: number, seconds: number): CandleState => {
    let state = c;
    for (let t = 0; t < seconds - 1e-9; t += 1 / 60) state = stepCandle(state, nearest, 1 / 60);
    return state;
  };

  it('an entity within 2.5 m puts a lit candle out within half a second', () => {
    expect([SNUFF_DISTANCE, RELIGHT_AFTER_SEC]).toEqual([2.5, 3]);
    expect(run({ flame: 1, outFor: 0 }, 1, 0.5).flame).toBe(0);
    expect(run({ flame: 1, outFor: 0 }, 2.6, 0.5).flame).toBe(1);
  });

  it('stays out for 3 s after the entity leaves, then is fully lit within another second', () => {
    const out = run({ flame: 1, outFor: 0 }, 1, 0.5);
    const waited = run(out, 50, 2.9);
    expect(waited.flame).toBe(0);
    expect(run(waited, Number.NaN, 1.1).flame).toBe(1);
  });

  it('the flame stays between 0 and 1 whatever the distances and steps', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.oneof(fc.double({ min: 0, max: 10, noNaN: true }), fc.constant(Number.NaN), fc.constant(Number.POSITIVE_INFINITY)), fc.double({ min: 0, max: 0.1, noNaN: true })), { maxLength: 300 }),
        (steps) => {
          let c: CandleState = { flame: 1, outFor: 0 };
          for (const [nearest, dt] of steps) {
            c = stepCandle(c, nearest, dt);
            expect(c.flame).toBeGreaterThanOrEqual(0);
            expect(c.flame).toBeLessThanOrEqual(1);
          }
        },
      ),
    );
  });
});
