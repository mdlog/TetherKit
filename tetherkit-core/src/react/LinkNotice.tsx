import { useEffect, useRef, useState } from 'react';
import type { ActionOutcomeEvent, ControllerState, TetherController } from '../controller';
import { nextNotice, type Notice } from './link-notice-state';

/** Id of the hidden "waiting for the link" text that `ActionButton` points `aria-describedby` at. */
export const LINK_WAIT_ID = 'tk-link-wait';

export interface LinkNoticeProps {
  controller: TetherController;
  state: ControllerState;
}

const ERROR_CUE = [30, 40, 30];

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
  const queuedNow = useRef(state.queuedActions);
  queuedNow.current = state.queuedActions;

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
          setNotice((current) => nextNotice(current, { kind: 'outcomes', sent, expired, rejected }));
          if (expired || rejected) controller.feedback.vibrate(ERROR_CUE, 0.5);
        });
      }),
    [controller],
  );

  // While taps wait, the notice shows how many; a new one gives a light tick.
  const queued = state.queuedActions;
  useEffect(() => {
    if (queued > lastQueued.current) controller.feedback.vibrate([12], 0.25);
    setNotice((current) => nextNotice(current, { kind: 'queued', queued }));
    lastQueued.current = queued;
  }, [controller, queued]);

  useEffect(() => {
    if (!notice || notice.ttl === null) return;
    const timer = setTimeout(() => setNotice((current) => nextNotice(current, { kind: 'timeout', queued: queuedNow.current })), notice.ttl);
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
