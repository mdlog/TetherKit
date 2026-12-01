/**
 * What the phone's LinkNotice says (controller-reliability Req 2.5), as a pure reducer: an error
 * notice is never overwritten by the queue count while it shows, and expiries that follow each
 * other add up, so every lost tap is reported.
 */
import { describe, expect, it } from 'vitest';
import { nextNotice, type Notice } from '../src/react/link-notice-state';

const queued = (n: number) => ({ kind: 'queued', queued: n }) as const;
const outcomes = (o: Partial<{ sent: number; expired: number; rejected: string | null }>) =>
  ({ kind: 'outcomes', sent: 0, expired: 0, rejected: null, ...o }) as const;
const timeout = (n: number) => ({ kind: 'timeout', queued: n }) as const;

function run(...events: Parameters<typeof nextNotice>[1][]): Notice | null {
  return events.reduce<Notice | null>((notice, event) => nextNotice(notice, event), null);
}

describe('nextNotice', () => {
  it('counts queued taps, then says they were sent', () => {
    expect(run(queued(1))).toMatchObject({ text: 'Linking… 1 tap queued', tone: 'wait', ttl: null });
    expect(run(queued(1), queued(2))).toMatchObject({ text: 'Linking… 2 taps queued' });
    expect(run(queued(2), outcomes({ sent: 2 }), queued(0))).toMatchObject({ text: 'Sent 2 queued taps', tone: 'ok', ttl: 1500 });
  });

  it('two taps expiring a second apart: the first error stays up, and the second adds to it', () => {
    const afterFirst = run(queued(1), queued(2), outcomes({ expired: 1 }), queued(1));
    expect(afterFirst).toMatchObject({ text: '1 tap was not sent: the link took too long', tone: 'error' });
    const afterSecond = nextNotice(nextNotice(afterFirst, outcomes({ expired: 1 })), queued(0));
    expect(afterSecond).toMatchObject({ text: '2 taps were not sent: the link took too long', tone: 'error', ttl: 3000 });
  });

  it('when an error ends with taps still queued, the queue count comes back', () => {
    const error = run(queued(2), outcomes({ expired: 1 }), queued(1));
    expect(nextNotice(error, timeout(1))).toMatchObject({ text: 'Linking… 1 tap queued', tone: 'wait' });
    expect(nextNotice(error, timeout(0))).toBeNull();
  });

  it('a flush that sends some and expires others reports both', () => {
    expect(run(queued(3), outcomes({ sent: 2, expired: 1 }))).toMatchObject({
      text: '1 tap was not sent: the link took too long · sent 2',
      tone: 'error',
    });
    const sentAfterError = run(queued(2), outcomes({ expired: 1 }), queued(1), outcomes({ sent: 1 }), queued(0));
    expect(sentAfterError).toMatchObject({ text: '1 tap was not sent: the link took too long · sent 1', tone: 'error' });
  });

  it('refusals say why', () => {
    expect(run(outcomes({ rejected: 'queue-full' }))).toMatchObject({ text: 'Too many taps queued', tone: 'error', ttl: 2000 });
    expect(run(outcomes({ rejected: 'not-connected' }))).toMatchObject({ text: 'Not connected', tone: 'error' });
  });

  it('an empty queue clears only the queue count, not a timed notice', () => {
    expect(run(queued(1), queued(0))).toBeNull();
    expect(run(outcomes({ sent: 1 }), queued(0))).toMatchObject({ tone: 'ok' });
  });
});
