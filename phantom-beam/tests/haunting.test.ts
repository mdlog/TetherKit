/**
 * Tests for the haunting upgrade's pure rules and helpers.
 * Spec: .kiro/specs/phantom-haunting/design.md (written outside Kiro).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createGame, snapshot, startGame, stepGame } from '../src/host/game/session';
import { capturedKinds } from '../src/shared/phantom-protocol';
import { jarSlots, newCaptures } from '../src/controller/jars';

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
