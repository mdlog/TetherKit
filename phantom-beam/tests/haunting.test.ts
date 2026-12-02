/**
 * Tests for the haunting upgrade's pure rules and helpers.
 * Spec: .kiro/specs/phantom-haunting/design.md (written outside Kiro).
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MATRON_BANISH_SEC, SESSION_SEC, WAVE_LULL_SEC, WAVES, createGame, eyeOf, snapshot, startGame, stepGame } from '../src/host/game/session';
import type { GameEvent, GameState, Ghost } from '../src/host/game/types';
import type { Phase } from '../src/shared/phantom-protocol';
import { capturedKinds, parseHandVoice } from '../src/shared/phantom-protocol';
import { ghostVoices, handVoiceOf } from '../src/host/game/voices';
import { handVoiceGain } from '../src/audio/HandVoice';
import { voiceShape, whisperHz } from '../src/audio/timbre';
import { MAX_JARS, caughtKinds, jarSlots, newCaptures } from '../src/controller/jars';
import { waveCardFor } from '../src/controller/waves';
import { capturePoint } from '../src/host/capture-path';
import { banishPulse, waver } from '../src/host/flicker';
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

describe('three waves and the Matron (G3)', () => {
  const DT = 1 / 60;
  const up = { x: 0, y: 1, z: 0 };

  /** One step aimed at the ceiling, with every entity held 20 m away so nothing touches or locks. */
  function quietStep(state: GameState): GameEvent[] {
    const events = stepGame(state, { dir: up, uvHeld: false }, DT);
    for (const g of state.ghosts) if (g.kind !== 'matron') g.pos.z = state.playerZ - 20;
    return events;
  }

  function waveTimes(state: GameState, until: number): [number, number][] {
    const seen: [number, number][] = [];
    for (let i = 0; i < 60 * 120 && state.elapsed < until && state.phase === 'playing'; i++) {
      for (const e of quietStep(state)) if (e.type === 'wave') seen.push([e.wave, state.elapsed]);
    }
    return seen;
  }

  function aimAt(state: GameState, ghost: Ghost) {
    const eye = eyeOf(state);
    const d = { x: ghost.pos.x - eye.x, y: ghost.pos.y - eye.y, z: ghost.pos.z - eye.z };
    const len = Math.hypot(d.x, d.y, d.z);
    return { x: d.x / len, y: d.y / len, z: d.z / len };
  }

  it('a 90 s hunt with nothing banished starts waves 1, 2 and 3 on their deadlines', () => {
    expect([SESSION_SEC, WAVE_LULL_SEC, MATRON_BANISH_SEC]).toEqual([90, 2.5, 4]);
    expect(WAVES.reduce((n, w) => n + w.slots.length, 0)).toBe(6);
    const state = createGame();
    startGame(state);
    expect(state.total).toBe(6);
    const seen = waveTimes(state, 89);
    expect(seen.map(([w]) => w)).toEqual([1, 2, 3]);
    expect(seen[1]![1]).toBeGreaterThanOrEqual(30);
    expect(seen[1]![1]).toBeLessThanOrEqual(30 + DT + 1e-9);
    expect(seen[2]![1]).toBeGreaterThanOrEqual(60);
    expect(seen[2]![1]).toBeLessThanOrEqual(60 + DT + 1e-9);
    expect(snapshot(state).wave).toBe(3);
  });

  it('clearing a wave early starts the next one 2.5 s later', () => {
    const state = createGame();
    startGame(state);
    waveTimes(state, 12);
    expect(state.ghosts.filter((g) => g.state !== 'banished')).toHaveLength(2);
    for (const g of state.ghosts) g.banish = 2;
    quietStep(state);
    expect(state.banished).toBe(2);
    const clearedAt = state.elapsed;
    const next = waveTimes(state, 25).find(([w]) => w === 2)!;
    expect(next[1] - clearedAt).toBeGreaterThanOrEqual(WAVE_LULL_SEC - 1e-9);
    expect(next[1] - clearedAt).toBeLessThanOrEqual(WAVE_LULL_SEC + DT + 1e-9);
  });

  it('the Matron spawns when wave 3 starts even with 2 entities already active', () => {
    const state = createGame();
    startGame(state);
    waveTimes(state, 61.6);
    const others = state.ghosts.filter((g) => g.kind !== 'matron' && g.state !== 'banished');
    expect(others.length).toBe(2);
    expect(state.ghosts.some((g) => g.kind === 'matron')).toBe(true);
  });

  it('one step after a jump from 29.9 s to 61 s starts wave 2 and then wave 3', () => {
    const state = createGame();
    startGame(state);
    waveTimes(state, 29.9);
    state.elapsed = 61;
    const waves = quietStep(state).flatMap((e) => (e.type === 'wave' ? [e.wave] : []));
    expect(waves).toEqual([2, 3]);
  });

  /** Jumps to the final wave with only the Matron in play, 8 m ahead at x = 0.4. */
  function matronAlone(): { state: GameState; matron: Ghost } {
    const state = createGame();
    startGame(state);
    quietStep(state);
    state.elapsed = 60;
    for (let i = 0; i < 600 && !state.ghosts.some((g) => g.kind === 'matron'); i++) quietStep(state);
    if (!state.ghosts.some((g) => g.kind === 'matron')) throw new Error('no Matron 10 s into the final wave');
    state.ghosts = state.ghosts.filter((g) => g.kind === 'matron');
    state.queue = [];
    const matron = state.ghosts[0]!;
    matron.pos.z = state.playerZ - 8;
    matron.pos.x = matron.laneX = 0.4;
    return { state, matron };
  }

  it('the Matron needs 4 s of UV on a lock and blinks once, at half progress, breaking the lock', () => {
    const { state, matron } = matronAlone();
    let lockedUv = 0;
    let blinks = 0;
    let blinkChecked = false;
    const banished = (g: Ghost) => g.state === 'banished';
    for (let i = 0; i < 60 * 12 && !banished(matron); i++) {
      const xBefore = matron.pos.x;
      const wasLocked = state.lockedId === matron.id;
      const events = stepGame(state, { dir: aimAt(state, matron), uvHeld: true }, DT);
      if (wasLocked && (state.lockedId === matron.id || banished(matron))) lockedUv += DT;
      for (const e of events) {
        if (e.type !== 'blink') continue;
        blinks++;
        expect(e.id).toBe(matron.id);
        expect(matron.blinked).toBe(true);
        expect(state.lockedId).toBeNull();
        expect(Math.sign(matron.pos.x)).toBe(-Math.sign(xBefore));
        expect(Math.abs(matron.pos.x)).toBeGreaterThanOrEqual(Math.abs(xBefore));
        blinkChecked = true;
      }
    }
    expect(matron.state).toBe('banished');
    expect(blinkChecked).toBe(true);
    expect(blinks).toBe(1);
    expect(lockedUv).toBeGreaterThanOrEqual(MATRON_BANISH_SEC - 2 * DT);
    expect(state.captured).toEqual(['matron']);
  });

  it('banishing the Matron while another entity is loose does not win', () => {
    const state = createGame();
    startGame(state);
    waveTimes(state, 61.6);
    state.banished = 4; // as if four of the five were already caught
    const matron = state.ghosts.find((g) => g.kind === 'matron')!;
    const other = state.ghosts.find((g) => g.kind !== 'matron' && g.state !== 'banished')!;
    state.ghosts = [matron, other];
    state.queue = [];
    matron.banish = 2;
    quietStep(state);
    expect(state.banished).toBe(5);
    expect(state.phase).toBe('playing');
    other.banish = 2;
    quietStep(state);
    expect(state.phase).toBe('won');
  });
});

describe('the locked entity speaks from the phone (G4)', () => {
  /** A hunt with one entity 6 m ahead, and the beam locked on it. */
  function lockedHunt(): { state: GameState; ghost: Ghost } {
    const state = createGame();
    startGame(state);
    for (let i = 0; i < 600 && state.ghosts.length === 0; i++) stepGame(state, { dir: { x: 0, y: 1, z: 0 }, uvHeld: false }, 1 / 60);
    const ghost = state.ghosts[0]!;
    ghost.pos = { x: 0.3, y: 1.7, z: state.playerZ - 6 };
    state.lockedId = ghost.id;
    return { state, ghost };
  }

  it('is silent without a lock, and outside a hunt', () => {
    const lobby = createGame();
    expect(handVoiceOf(lobby)).toBeNull();
    const { state } = lockedHunt();
    state.lockedId = null;
    expect(handVoiceOf(state)).toBeNull();
    const locked = lockedHunt().state;
    locked.phase = 'won';
    expect(handVoiceOf(locked)).toBeNull();
  });

  it('follows the locked entity, with the desktop voice’s loudness, quantized to 0.05', () => {
    const { state, ghost } = lockedHunt();
    ghost.banish = 0.437;
    const voice = handVoiceOf(state)!;
    const desktop = ghostVoices(state, 0).find((v) => v.id === ghost.id)!;
    expect(voice.kind).toBe(ghost.kind);
    expect(voice.level).toBe(Math.round(desktop.proximity ** 1.6 * 20) / 20);
    expect(voice.level).toBeGreaterThan(0);
    expect(voice.banish).toBe(0.45);
    for (const x of [voice.level, voice.banish]) expect(Math.round(x * 20) / 20).toBeCloseTo(x, 12);
    // A second entity takes the lock: the voice moves to it.
    const other: Ghost = { ...ghost, id: 99, kind: 'matron', pos: { ...ghost.pos, z: ghost.pos.z - 4 }, banish: 0 };
    state.ghosts.push(other);
    state.lockedId = 99;
    expect(handVoiceOf(state)!.kind).toBe('matron');
    expect(handVoiceOf(state)!.level).toBeLessThan(voice.level);
  });

  it('parseHandVoice never throws and only lets through a known kind with level and banish in [0, 1]', () => {
    fc.assert(
      fc.property(fc.anything(), (value) => {
        const parsed = parseHandVoice(value);
        if (parsed === null) return;
        expect(['wraith', 'mimic', 'matron']).toContain(parsed.kind);
        for (const x of [parsed.level, parsed.banish]) {
          expect(Number.isFinite(x)).toBe(true);
          expect(x).toBeGreaterThanOrEqual(0);
          expect(x).toBeLessThanOrEqual(1);
        }
      }),
    );
    expect(parseHandVoice({ kind: 'mimic', level: 0.5, banish: 0.25 })).toEqual({ kind: 'mimic', level: 0.5, banish: 0.25 });
    expect(parseHandVoice({ kind: 'wraith', level: 7, banish: -2 })).toEqual({ kind: 'wraith', level: 1, banish: 0 });
    expect(parseHandVoice({ kind: 'banshee', level: 0.5, banish: 0 })).toBeNull();
    expect(parseHandVoice(null)).toBeNull();
  });

  it('handVoiceGain: silent when muted, at least half the volume while locked, never above the volume', () => {
    // A phone speaker beside the Geiger clicks: a far lock must still be heard (it was ~-46 dBFS).
    expect(handVoiceGain(1, true, 1)).toBe(0);
    expect(handVoiceGain(1, false, 0.8)).toBeCloseTo(0.8, 12);
    expect(handVoiceGain(0, false, 0.8)).toBeCloseTo(0.4, 12);
    expect(handVoiceGain(0.2, false, 1)).toBeCloseTo(0.6, 12);
    expect(handVoiceGain(0.5, false, 1)).toBeGreaterThan(handVoiceGain(0.2, false, 1));
    // A volume outside 0–1 clamps (found by CI with fast-check seed -1179608352: +Infinity).
    expect(handVoiceGain(0, false, Infinity)).toBeCloseTo(0.5, 12);
    expect(handVoiceGain(1, false, -Infinity)).toBe(0);
    expect(handVoiceGain(1, false, NaN)).toBe(0);
    fc.assert(
      fc.property(fc.double(), fc.boolean(), fc.double(), (level, muted, volume) => {
        const gain = handVoiceGain(level, muted, volume);
        expect(Number.isFinite(gain)).toBe(true);
        expect(gain).toBeGreaterThanOrEqual(0);
        expect(gain).toBeLessThanOrEqual(1);
        if (muted) expect(gain).toBe(0);
        // As the core's clamp: NaN counts as 0, and ±Infinity clamps to the nearer bound.
        const v = Number.isNaN(volume) ? 0 : Math.max(0, Math.min(1, volume));
        if (!muted) {
          expect(gain).toBeGreaterThanOrEqual(v * 0.5 - 1e-12);
          expect(gain).toBeLessThanOrEqual(v + 1e-12);
        }
      }),
    );
  });
});

describe('the phone’s wave cards (G3)', () => {
  /** Feeds a run of syncs through the rule and lists the cards shown. */
  function cards(syncs: [Phase, number][], start = 0): number[] {
    let last = start;
    const shown: number[] = [];
    for (const [phase, wave] of syncs) {
      const next = waveCardFor(last, phase, wave);
      last = next.last;
      if (next.show !== null) shown.push(next.show);
    }
    return shown;
  }

  it('announces each wave once, in order', () => {
    expect(cards([['lobby', 0], ['playing', 1], ['playing', 1], ['playing', 2], ['playing', 3], ['playing', 3]])).toEqual([1, 2, 3]);
  });

  it('announces wave 1 again after PLAY AGAIN, even when the first sync of the new hunt is already wave 1', () => {
    expect(cards([['playing', 1], ['playing', 2], ['playing', 3], ['won', 3], ['playing', 1], ['playing', 2]])).toEqual([1, 2, 3, 1, 2]);
    expect(cards([['playing', 1], ['lost', 1], ['playing', 1]])).toEqual([1, 1]);
  });

  it('a phone that joins mid-hunt shows the current wave once', () => {
    expect(cards([['playing', 2], ['playing', 2], ['playing', 3]])).toEqual([2, 3]);
  });
});

describe('a new phone with a desktop from the previous deploy (G1)', () => {
  it('an older desktop sends no kinds, only the count: the shelf still fills one jar per banish', () => {
    expect(caughtKinds([], 2)).toEqual(['wraith', 'wraith']);
    expect(caughtKinds(['mimic'], 3)).toEqual(['mimic', 'wraith', 'wraith']);
  });

  it('a current desktop’s list is kept as it is', () => {
    expect(caughtKinds(['wraith', 'matron'], 2)).toEqual(['wraith', 'matron']);
    expect(caughtKinds([], 0)).toEqual([]);
  });

  it('never throws, keeps the caught kinds first and never pads past the shelf', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom('wraith', 'mimic', 'matron') as fc.Arbitrary<'wraith' | 'mimic' | 'matron'>, { maxLength: 12 }), fc.anything(), (captured, banished) => {
        const out = caughtKinds(captured, banished);
        expect(out.slice(0, captured.length)).toEqual(captured);
        expect(out.length).toBeGreaterThanOrEqual(captured.length);
        expect(out.length).toBeLessThanOrEqual(Math.max(captured.length, MAX_JARS));
      }),
    );
    expect(caughtKinds([], 1e9)).toHaveLength(MAX_JARS);
    expect(caughtKinds([], Number.NaN)).toEqual([]);
    expect(caughtKinds([], '3')).toEqual([]);
  });
});

describe('each entity sounds the same on both screens (G4.2)', () => {
  it('a Wraith and the Matron whisper, a Mimic growls', () => {
    expect(voiceShape('wraith')).toBe('whisper');
    expect(voiceShape('matron')).toBe('whisper');
    expect(voiceShape('mimic')).toBe('growl');
  });

  it('the Matron whispers lower than a Wraith, and both rise as they are banished', () => {
    expect(whisperHz('wraith', 0)).toBe(1500);
    expect(whisperHz('matron', 0)).toBe(700);
    expect(whisperHz('wraith', 1)).toBe(4000);
    expect(whisperHz('matron', 1)).toBe(3200);
  });
});

describe('a burning entity pulses at most 3 times a second (G2.5)', () => {
  it('the banish pulse swells at most 3 times in any second, within ±8%', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1000, noNaN: true }), fc.double({ min: 0.05, max: 1, noNaN: true }), (t0, banish) => {
        let pulses = 0;
        let prev = banishPulse(t0, banish);
        for (let i = 1; i <= 1000; i++) {
          const v = banishPulse(t0 + i / 1000, banish);
          if (prev < 1 && v >= 1) pulses++;
          expect(Math.abs(v - 1)).toBeLessThanOrEqual(0.08 + 1e-12);
          prev = v;
        }
        expect(pulses).toBeLessThanOrEqual(3);
      }),
    );
    expect(banishPulse(1, 0)).toBe(1);
    expect(banishPulse(Number.NaN, 1)).toBe(1);
  });
});
