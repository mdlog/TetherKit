/**
 * What `LinkNotice` shows (controller-reliability Req 2.5), as a pure reducer so every rule is
 * testable without a DOM. An error notice is never replaced by the queue count while it shows,
 * and expiries that follow each other add up, so every lost tap is reported.
 */
export interface Notice {
  text: string;
  tone: 'wait' | 'ok' | 'error';
  /** How long it stays, in ms; null while it reflects the current queue. */
  ttl: number | null;
  /** Taps reported as not sent by this notice (error notices only). */
  expired?: number;
  /** Taps reported as sent alongside an expiry. */
  sent?: number;
}

export type NoticeEvent =
  /** The outcomes of one flush or one timer tick, collected together. */
  | { kind: 'outcomes'; sent: number; expired: number; rejected: string | null }
  /** The number of queued taps changed. */
  | { kind: 'queued'; queued: number }
  /** The current notice's time ran out. */
  | { kind: 'timeout'; queued: number };

function taps(n: number): string {
  return `${n} tap${n === 1 ? '' : 's'}`;
}

function waiting(queued: number): Notice {
  return { text: `Linking… ${taps(queued)} queued`, tone: 'wait', ttl: null };
}

function lost(expired: number, sent: number): Notice {
  const text = `${taps(expired)} ${expired === 1 ? 'was' : 'were'} not sent: the link took too long`;
  return { text: sent ? `${text} · sent ${sent}` : text, tone: 'error', ttl: 3000, expired, sent };
}

export function nextNotice(current: Notice | null, event: NoticeEvent): Notice | null {
  const showingLoss = current?.tone === 'error' && current.expired !== undefined;
  switch (event.kind) {
    case 'outcomes': {
      if (event.expired || (showingLoss && event.sent)) {
        // Add to a loss already on screen instead of hiding it.
        const expired = event.expired + (showingLoss ? current!.expired! : 0);
        const sent = event.sent + (showingLoss ? (current!.sent ?? 0) : 0);
        return lost(expired, sent);
      }
      if (event.rejected) {
        return { text: event.rejected === 'queue-full' ? 'Too many taps queued' : 'Not connected', tone: 'error', ttl: 2000 };
      }
      if (event.sent) return { text: `Sent ${event.sent} queued tap${event.sent === 1 ? '' : 's'}`, tone: 'ok', ttl: 1500 };
      return current;
    }
    case 'queued':
      // An error stays up for its whole time; the count comes back when it ends.
      if (current?.tone === 'error') return current;
      if (event.queued > 0) return waiting(event.queued);
      return current?.ttl === null ? null : current;
    case 'timeout':
      return event.queued > 0 ? waiting(event.queued) : null;
  }
}
