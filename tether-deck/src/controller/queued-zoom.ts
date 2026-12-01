import { clamp, type TetherController } from 'tetherkit-core';
import { DeckAction } from '../shared/deck-protocol';

/**
 * Zoom factors are relative. While linking, the queued zoom is replaced (D2) by the product of
 * the zooms made since the last queued one left the queue, so a pinch during "Linking…" still
 * lands where it ended. When the queued zoom leaves the queue (sent, expired or dropped), the
 * product starts over: a zoom the phone reported as not sent is never applied later, and a
 * refused zoom is not counted.
 */
export function createZoomSender(controller: TetherController) {
  let pending = 1;
  let queuedId: number | null = null;
  const stop = controller.onActionOutcome((event) => {
    if (event.id !== undefined && event.id === queuedId) {
      pending = 1;
      queuedId = null;
    }
  });
  const zoom = (factor: number) => {
    if (controller.getState().linked) {
      controller.sendAction(DeckAction.zoom, { factor });
      return;
    }
    const next = clamp(pending * factor, 0.6, 1.6);
    const result = controller.sendAction(DeckAction.zoom, { factor: next }, { replace: true });
    // Set after the call: replacing drops the previous zoom, whose outcome resets the product.
    if (result.status === 'queued') {
      pending = next;
      queuedId = result.id;
    }
  };
  return { zoom, stop };
}
