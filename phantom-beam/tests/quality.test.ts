/**
 * Adaptive quality (haunting G5, written outside Kiro): the desktop steps down by itself on slow
 * machines and never back up during a hunt; `?quality=` overrides it.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { LOW_FPS, LOW_FPS_MS, QualityGovernor, qualityFromQuery, qualityLabel } from '../src/host/quality';

const auto = () => new QualityGovernor({ level: 3, auto: true });

describe('QualityGovernor', () => {
  it('steps down one level after 2 s of continuous readings below 30 fps', () => {
    expect([LOW_FPS, LOW_FPS_MS]).toEqual([30, 2000]);
    const governor = auto();
    for (let t = 0; t <= 1900; t += 100) expect(governor.observe(20, t)).toBe(3);
    expect(governor.observe(20, 2000)).toBe(2);
  });

  it('a reading at or above 30 fps restarts the 2 s', () => {
    const governor = auto();
    for (let t = 0; t < 1500; t += 100) governor.observe(20, t);
    governor.observe(45, 1500);
    for (let t = 1600; t <= 3400; t += 100) expect(governor.observe(20, t)).toBe(3);
    expect(governor.observe(20, 3500)).toBe(2);
  });

  it('never goes below 0 and never steps back up', () => {
    const governor = auto();
    for (let t = 0; t <= 20_000; t += 100) governor.observe(5, t);
    expect(governor.level).toBe(0);
    for (let t = 20_100; t <= 30_000; t += 100) expect(governor.observe(120, t)).toBe(0);
  });

  it('a long gap between readings (a hidden tab, a compile stall) does not step down a fast machine', () => {
    const governor = auto();
    let t = 0;
    for (let round = 0; round < 4; round++) {
      for (let i = 0; i < 10; i++, t += 500) expect(governor.observe(60, t)).toBe(3);
      // The tab is hidden for 4 s: no frames, so the next window reads about 1 fps.
      t += 4000;
      expect(governor.observe(1, t)).toBe(3);
    }
    // Real slowness after the gap still steps down 2 s later.
    for (let i = 1; i <= 3; i++) governor.observe(20, t + i * 500);
    expect(governor.observe(20, t + 2000)).toBe(2);
  });

  it('a level chosen by hand turns the automatic choice off', () => {
    const governor = auto();
    governor.choose(2);
    expect(governor.auto).toBe(false);
    for (let t = 0; t <= 10_000; t += 100) expect(governor.observe(5, t)).toBe(2);
  });

  it('ignores readings that are not numbers', () => {
    fc.assert(
      fc.property(fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY), (bad) => {
        const governor = auto();
        for (let t = 0; t <= 10_000; t += 100) governor.observe(bad, t);
        expect(governor.level).toBe(3);
      }),
    );
  });
});

describe('?quality=', () => {
  it('high and low override the automatic choice; anything else is automatic, starting high', () => {
    expect(qualityFromQuery('?quality=high')).toEqual({ level: 3, auto: false });
    expect(qualityFromQuery('?quality=low')).toEqual({ level: 0, auto: false });
    expect(qualityFromQuery('?quality=banana')).toEqual({ level: 3, auto: true });
    expect(qualityFromQuery('')).toEqual({ level: 3, auto: true });
    expect(qualityFromQuery('?room=ABC&quality=low')).toEqual({ level: 0, auto: false });
  });

  it('labels each level', () => {
    expect([0, 1, 2, 3].map((l) => qualityLabel(l as 0 | 1 | 2 | 3))).toEqual(['MIN', 'LOW', 'MED', 'HIGH']);
  });
});
