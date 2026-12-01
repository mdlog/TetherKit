import { describe, expect, it } from 'vitest';
import { SlidingWindowLimiter, TokenBucket } from '../src/rate-limiter';

function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe('SlidingWindowLimiter', () => {
  it('allows `limit` hits per window for each key, then refuses', () => {
    const c = clock();
    const limiter = new SlidingWindowLimiter(3, 60_000, c.now);
    expect([1, 2, 3, 4].map(() => limiter.hit('a'))).toEqual([true, true, true, false]);
    expect(limiter.hit('b')).toBe(true);
  });

  it('frees a slot once the oldest hit leaves the window', () => {
    const c = clock();
    const limiter = new SlidingWindowLimiter(2, 60_000, c.now);
    limiter.hit('a');
    c.advance(30_000);
    limiter.hit('a');
    expect(limiter.hit('a')).toBe(false);
    c.advance(30_000); // the first hit is now exactly one window old
    expect(limiter.hit('a')).toBe(true);
    expect(limiter.hit('a')).toBe(false);
  });

  it('does not record refused hits, so hammering does not extend the block', () => {
    const c = clock();
    const limiter = new SlidingWindowLimiter(1, 60_000, c.now);
    limiter.hit('a');
    for (let i = 0; i < 50; i++) {
      c.advance(1_000);
      expect(limiter.hit('a')).toBe(false);
    }
    c.advance(10_000); // 60 s after the only recorded hit
    expect(limiter.hit('a')).toBe(true);
  });

  it('prune drops keys with no hit inside the window and keeps the rest', () => {
    const c = clock();
    const limiter = new SlidingWindowLimiter(1, 60_000, c.now);
    limiter.hit('old');
    c.advance(59_000);
    limiter.hit('recent');
    c.advance(1_000);
    limiter.prune();
    const hits = (limiter as unknown as { hits: Map<string, number[]> }).hits;
    expect([...hits.keys()]).toEqual(['recent']);
    expect(limiter.hit('recent')).toBe(false);
  });
});

describe('TokenBucket', () => {
  it('allows a burst, then refills at the configured rate', () => {
    const c = clock();
    const bucket = new TokenBucket(10, 5, c.now);
    expect(Array.from({ length: 6 }, () => bucket.take())).toEqual([true, true, true, true, true, false]);
    c.advance(100); // 10/s → one token
    expect(bucket.take()).toBe(true);
    expect(bucket.take()).toBe(false);
  });

  it('never holds more than the burst size', () => {
    const c = clock();
    const bucket = new TokenBucket(10, 3, c.now);
    c.advance(60_000);
    expect(Array.from({ length: 4 }, () => bucket.take())).toEqual([true, true, true, false]);
  });
});
