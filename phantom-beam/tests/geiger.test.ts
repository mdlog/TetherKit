/**
 * The phone's Geiger counter under the flash rule (haunting G2.5, phantom-beam Req 3.3 changed
 * outside Kiro): an edge pulse per click while clicks are slow, a steady glow once they are fast.
 */
import fc from 'fast-check';
import type { FeedbackDispatcher } from 'tetherkit-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GeigerCounter, geigerRate, glowMode, steadyGlow } from '../src/audio/GeigerCounter';

describe('glow mode', () => {
  it('pulses only while the click rate is at most 3 per second', () => {
    fc.assert(
      fc.property(fc.double({ min: -1, max: 2, noNaN: true }), (emf) => {
        if (glowMode(emf) === 'pulse') expect(geigerRate(emf)).toBeLessThanOrEqual(3);
        else expect(geigerRate(emf)).toBeGreaterThan(3);
      }),
    );
  });

  it('the steady glow is off while pulsing and rises from 0.12 to at most 0.5', () => {
    expect(steadyGlow(0)).toBe(0);
    expect(steadyGlow(1)).toBeLessThanOrEqual(0.5);
    expect(steadyGlow(Number.NaN)).toBe(0);
    let last = 0;
    for (let emf = 0; emf <= 1; emf += 0.01) {
      const glow = steadyGlow(emf);
      if (glowMode(emf) === 'pulse') expect(glow).toBe(0);
      else {
        expect(glow).toBeGreaterThanOrEqual(0.12);
        expect(glow).toBeGreaterThanOrEqual(last);
      }
      last = glow;
    }
  });
});

describe('GeigerCounter pulses', () => {
  let pulses: number[];
  let ticks: number;
  let counter: GeigerCounter;

  beforeEach(() => {
    vi.useFakeTimers();
    pulses = [];
    ticks = 0;
    const feedback = {
      synth: { play: () => ticks++, thump: () => {} },
      pulse: () => pulses.push(Date.now()),
      buzz: () => {},
    } as unknown as FeedbackDispatcher;
    counter = new GeigerCounter(feedback, () => Date.now());
  });

  afterEach(() => {
    counter.stop();
    vi.useRealTimers();
  });

  /** The largest EMF that still pulses. */
  function slowestSteadyBoundary(): number {
    let emf = 0;
    while (glowMode(emf + 0.001) === 'pulse') emf += 0.001;
    return emf;
  }

  it('never flashes more than 3 times in any second, even when clicks bunch up', () => {
    counter.setEmf(slowestSteadyBoundary());
    counter.start();
    vi.advanceTimersByTime(120_000);
    expect(ticks).toBeGreaterThan(200);
    expect(pulses.length).toBeGreaterThan(100);
    for (let i = 3; i < pulses.length; i++) expect(pulses[i]! - pulses[i - 3]!).toBeGreaterThanOrEqual(1000);
  });

  it('stops pulsing once the clicks are fast, but keeps clicking', () => {
    counter.setEmf(0.9);
    counter.start();
    vi.advanceTimersByTime(5_000);
    expect(ticks).toBeGreaterThan(50);
    expect(pulses).toEqual([]);
  });
});
