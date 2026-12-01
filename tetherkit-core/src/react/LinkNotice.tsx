import { useEffect, useRef, useState } from 'react';
import type { ActionOutcomeEvent, ControllerState, TetherController } from '../controller';

/** Id of the hidden "waiting for the link" text that `ActionButton` points `aria-describedby` at. */
export const LINK_WAIT_ID = 'tk-link-wait';

export interface LinkNoticeProps {
  controller: TetherController;
  state: ControllerState;
}

interface Notice {
  text: string;
  tone: 'wait' | 'ok' | 'error';
  /** How long it stays, in ms; null while it reflects the current queue. */
  ttl: number | null;
}

const ERROR_CUE = [30, 40, 30];

function taps(n: number): string {
  return `${n} tap${n === 1 ? '' : 's'}`;
}

/**
 * A short notice under the status bar that says what happened to taps made while the phone was
 * linking (controller-reliability Req 2.5): queued, sent, expired or refused. It is fixed, so
 * it never moves the layout (Req 2.6), and it is a `role="status"` live region. Refusals and
 * expiries also give a short cue through the FeedbackDispatcher (vibration, or sound and glow).
 */
export function LinkNotice({ controller, state }: LinkNoticeProps) {
  const [notice, setNotice] = useState<Notice | null>(null);
  const batch = useRef({ sent: 0, expired: 0, rejected: null as string | null, scheduled: false });
  const lastQueued = useRef(0);

  // Outcomes of one flush arrive together; collect them for one notice.
  useEffect(
    () =>
      controller.onActionOutcome((event: ActionOutcomeEvent) => {
        const b = batch.current;
        if (event.outcome === 'sent') b.sent++;
        else if (event.outcome === 'expired') b.expired++;
        else if (event.outcome === 'rejected') b.rejected = event.reason ?? 'not-connected';
        else return; // dropped: replaced by a newer one, or the app shows the disconnect itself
        if (b.scheduled) return;
        b.scheduled = true;
        queueMicrotask(() => {
          const { sent, expired, rejected } = batch.current;
          batch.current = { sent: 0, expired: 0, rejected: null, scheduled: false };
          if (expired) {
            setNotice({ text: `${taps(expired)} ${expired === 1 ? 'was' : 'were'} not sent: the link took too long`, tone: 'error', ttl: 3000 });
            controller.feedback.vibrate(ERROR_CUE, 0.5);
          } else if (rejected) {
            setNotice({ text: rejected === 'queue-full' ? 'Too many taps queued' : 'Not connected', tone: 'error', ttl: 2000 });
            controller.feedback.vibrate(ERROR_CUE, 0.5);
          } else if (sent) {
            setNotice({ text: `Sent ${sent} queued tap${sent === 1 ? '' : 's'}`, tone: 'ok', ttl: 1500 });
          }
        });
      }),
    [controller],
  );

  // While taps wait, the notice shows how many; a new one gives a light tick.
  const queued = state.queuedActions;
  useEffect(() => {
    if (queued > lastQueued.current) {
      setNotice({ text: `Linking… ${taps(queued)} queued`, tone: 'wait', ttl: null });
      controller.feedback.vibrate([12], 0.25);
    } else if (queued === 0) {
      setNotice((current) => (current?.ttl === null ? null : current));
    } else {
      setNotice({ text: `Linking… ${taps(queued)} queued`, tone: 'wait', ttl: null });
    }
    lastQueued.current = queued;
  }, [controller, queued]);

  useEffect(() => {
    if (!notice || notice.ttl === null) return;
    const timer = setTimeout(() => setNotice(null), notice.ttl);
    return () => clearTimeout(timer);
  }, [notice]);

  return (
    <>
      <div
        className={`tk-link-notice${notice ? ` tk-link-notice--shown tk-link-notice--${notice.tone}` : ''}`}
        role="status"
        aria-live="polite"
      >
        {notice?.text}
      </div>
      {!state.linked && (
        <span id={LINK_WAIT_ID} className="tk-sr-only">
          Waiting for the link to the desktop. Taps are queued and sent when it is ready.
        </span>
      )}
    </>
  );
}
