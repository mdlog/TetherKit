/**
 * P16 Action queue (controller-reliability Req 1, 11): examples, then one model-based test.
 * For any sequence of enqueues, clock advances, link-ups with a flaky send, expiry timers and
 * clears: delivered actions keep their order, none is delivered twice or after its TTL, the
 * queue never exceeds its bound, and every accepted action resolves exactly once.
 */
import fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import { ActionQueue, type QueuedAction } from '../src/link/action-queue';

describe('ActionQueue examples', () => {
  it('queues in order and drains everything on a good link', () => {
    const q = new ActionQueue({ max: 8, ttlMs: 6000 });
    q.enqueue('next', undefined, 0);
    q.enqueue('prev', { n: 1 }, 10);
    const sent: string[] = [];
    const result = q.drain(100, (item) => (sent.push(item.action), true));
    expect(sent).toEqual(['next', 'prev']);
    expect(result.sent.map((i) => i.payload)).toEqual([undefined, { n: 1 }]);
    expect(q.size).toBe(0);
  });

  it('refuses when full and never evicts', () => {
    const q = new ActionQueue({ max: 2, ttlMs: 6000 });
    expect(q.enqueue('a', undefined, 0)).not.toBeNull();
    expect(q.enqueue('b', undefined, 0)).not.toBeNull();
    expect(q.enqueue('c', undefined, 0)).toBeNull();
    expect(q.drain(1, () => true).sent.map((i) => i.action)).toEqual(['a', 'b']);
  });

  it('replace removes the queued item with the same name and appends the new one (D2: zoom)', () => {
    const q = new ActionQueue({ max: 2, ttlMs: 6000 });
    const first = q.enqueue('zoom', { d: 1 }, 0)!;
    q.enqueue('next', undefined, 0);
    const second = q.enqueue('zoom', { d: 3 }, 5, { replace: true });
    expect(second?.replaced?.id).toBe(first.item.id);
    expect(q.drain(10, () => true).sent.map((i) => [i.action, i.payload])).toEqual([
      ['next', undefined],
      ['zoom', { d: 3 }],
    ]);
  });

  it('expires at the TTL, reports the earliest expiry, and drain discards expired items first', () => {
    const q = new ActionQueue({ max: 8, ttlMs: 100 });
    expect(q.nextExpiry).toBeNull();
    q.enqueue('a', undefined, 0);
    q.enqueue('b', undefined, 50);
    expect(q.nextExpiry).toBe(100);
    expect(q.expire(99)).toEqual([]);
    expect(q.expire(100).map((i) => i.action)).toEqual(['a']);
    const result = q.drain(150, () => true);
    expect(result.expired.map((i) => i.action)).toEqual(['b']);
    expect(result.sent).toEqual([]);
  });

  it('stops at the first failed send and keeps the rest in order', () => {
    const q = new ActionQueue({ max: 8, ttlMs: 6000 });
    for (const a of ['a', 'b', 'c']) q.enqueue(a, undefined, 0);
    let calls = 0;
    const result = q.drain(1, () => ++calls === 1);
    expect(result.sent.map((i) => i.action)).toEqual(['a']);
    expect(q.size).toBe(2);
    expect(q.drain(2, () => true).sent.map((i) => i.action)).toEqual(['b', 'c']);
  });

  it('clear returns everything that was queued', () => {
    const q = new ActionQueue({ max: 8, ttlMs: 6000 });
    q.enqueue('a', undefined, 0);
    q.enqueue('b', undefined, 0);
    expect(q.clear().map((i) => i.action)).toEqual(['a', 'b']);
    expect(q.size).toBe(0);
  });
});

// ---- P16, model-based ------------------------------------------------------

const MAX = 4;
const TTL = 1000;
const ACTIONS = ['next', 'prev', 'zoom', 'mode'];

interface Real {
  q: ActionQueue;
  now: number;
  /** id → outcomes it received (must end with exactly one). */
  outcomes: Map<number, string[]>;
  lastDelivered: number;
}
interface Model {
  /** The queue contents the model expects: ids and expiry, in order. */
  items: { id: number; action: string; expiresAt: number }[];
}

const counters = { sent: 0, expired: 0, full: 0, replaced: 0, failedSend: 0 };

function resolve(r: Real, items: QueuedAction[], outcome: string): void {
  for (const item of items) r.outcomes.set(item.id, [...(r.outcomes.get(item.id) ?? []), outcome]);
}

function expectSame(m: Model, r: Real): void {
  expect(r.q.size).toBe(m.items.length);
  expect(r.q.size).toBeLessThanOrEqual(MAX);
  expect(r.q.nextExpiry).toBe(m.items.length ? Math.min(...m.items.map((i) => i.expiresAt)) : null);
}

class Enqueue implements fc.Command<Model, Real> {
  constructor(readonly action: string, readonly replace: boolean) {}
  check = () => true;
  run(m: Model, r: Real): void {
    const same = this.replace ? m.items.findIndex((i) => i.action === this.action) : -1;
    const fits = same >= 0 || m.items.length < MAX;
    const result = r.q.enqueue(this.action, { at: r.now }, r.now, this.replace ? { replace: true } : undefined);
    if (!fits) {
      expect(result).toBeNull();
      counters.full++;
    } else {
      expect(result).not.toBeNull();
      expect(result!.item.expiresAt).toBe(r.now + TTL);
      if (same >= 0) {
        const [old] = m.items.splice(same, 1);
        expect(result!.replaced?.id).toBe(old!.id);
        resolve(r, [result!.replaced!], 'dropped');
        counters.replaced++;
      } else {
        expect(result!.replaced).toBeUndefined();
      }
      m.items.push({ id: result!.item.id, action: this.action, expiresAt: result!.item.expiresAt });
      r.outcomes.set(result!.item.id, []);
    }
    expectSame(m, r);
  }
  toString = () => `enqueue(${this.action}${this.replace ? ', replace' : ''})`;
}

class Advance implements fc.Command<Model, Real> {
  constructor(readonly ms: number) {}
  check = () => true;
  run(_m: Model, r: Real): void {
    r.now += this.ms;
  }
  toString = () => `advance(${this.ms})`;
}

class ExpiryTimer implements fc.Command<Model, Real> {
  check = () => true;
  run(m: Model, r: Real): void {
    const expected = m.items.filter((i) => i.expiresAt <= r.now).map((i) => i.id);
    const expired = r.q.expire(r.now);
    expect(expired.map((i) => i.id)).toEqual(expected);
    resolve(r, expired, 'expired');
    counters.expired += expired.length;
    m.items = m.items.filter((i) => i.expiresAt > r.now);
    expectSame(m, r);
  }
  toString = () => 'expiryTimer';
}

class LinkUp implements fc.Command<Model, Real> {
  /** Results of successive sends; missing entries succeed. */
  constructor(readonly sends: boolean[]) {}
  check = () => true;
  run(m: Model, r: Real): void {
    const alive = m.items.filter((i) => i.expiresAt > r.now);
    let k = 0;
    const result = r.q.drain(r.now, (item) => {
      // P16: never delivered after its TTL, in order, never twice.
      expect(r.now).toBeLessThan(item.expiresAt);
      const ok = this.sends[k++] ?? true;
      return ok;
    });
    const sentIds = result.sent.map((i) => i.id);
    for (const id of sentIds) {
      expect(id).toBeGreaterThan(r.lastDelivered);
      r.lastDelivered = id;
    }
    // A refused send stops the flush; that action and the rest stay queued in order (Req 1.8).
    if (k > sentIds.length) counters.failedSend++;
    expect(result.expired.map((i) => i.id)).toEqual(m.items.filter((i) => i.expiresAt <= r.now).map((i) => i.id));
    expect(sentIds).toEqual(alive.slice(0, sentIds.length).map((i) => i.id));
    resolve(r, result.expired, 'expired');
    resolve(r, result.sent, 'sent');
    counters.sent += result.sent.length;
    counters.expired += result.expired.length;
    m.items = alive.slice(sentIds.length);
    expectSame(m, r);
  }
  toString = () => `linkUp(${this.sends.map((s) => (s ? 'ok' : 'fail')).join(',')})`;
}

class Clear implements fc.Command<Model, Real> {
  check = () => true;
  run(m: Model, r: Real): void {
    const cleared = r.q.clear();
    expect(cleared.map((i) => i.id)).toEqual(m.items.map((i) => i.id));
    resolve(r, cleared, 'dropped');
    m.items = [];
    expectSame(m, r);
  }
  toString = () => 'clear';
}

const enqueue = fc.tuple(fc.constantFrom(...ACTIONS), fc.boolean()).map(([a, rep]) => new Enqueue(a, rep));
const commands = fc.commands(
  [
    // Enqueues are weighted up so that a full queue is reached in most runs (non-vacuity).
    enqueue,
    enqueue,
    enqueue,
    fc.integer({ min: 0, max: 1500 }).map((ms) => new Advance(ms)), // up to 1.5 × TTL, so one step can expire
    fc.constant(new ExpiryTimer()),
    fc.array(fc.boolean(), { maxLength: 4 }).map((s) => new LinkUp(s)),
    fc.constant(new Clear()),
  ],
  { maxCommands: 40 },
);

describe('P16 action queue (model-based)', () => {
  it('order, at-most-once, TTL, bound and exactly-once resolution hold for any sequence', () => {
    fc.assert(
      fc.property(commands, (cmds) => {
        const real: Real = { q: new ActionQueue({ max: MAX, ttlMs: TTL }), now: 0, outcomes: new Map(), lastDelivered: 0 };
        fc.modelRun(() => ({ model: { items: [] }, real }), cmds);
        // End of the session: whatever is left is dropped (disconnect).
        resolve(real, real.q.clear(), 'dropped');
        // Every accepted action resolved exactly once.
        for (const [, outcomes] of real.outcomes) expect(outcomes).toHaveLength(1);
      }),
      { numRuns: 300 },
    );
  });

  afterAll(() => {
    expect(counters.sent).toBeGreaterThan(0);
    expect(counters.expired).toBeGreaterThan(0);
    expect(counters.full).toBeGreaterThan(0);
    expect(counters.replaced).toBeGreaterThan(0);
    expect(counters.failedSend).toBeGreaterThan(0);
  });
});
