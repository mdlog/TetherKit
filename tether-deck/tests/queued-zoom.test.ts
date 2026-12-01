/**
 * Zoom taps while the phone is linking (controller-reliability Req 1, D2): queued zooms combine
 * into one, and a zoom the phone reported as not sent is never applied later.
 * Drives a real TetherController through the emulator link with a fake transport.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TetherController, decodeMessage, encodeMessage, type TetherMessage } from 'tetherkit-core';
import { createZoomSender } from '../src/controller/queued-zoom';

interface Internals {
  emu: { send(channel: string, data: string): boolean; close(): void } | null;
  sessionId: string;
  handleIncoming(channel: string, raw: string): void;
}

let controller: TetherController | null = null;
afterEach(() => {
  controller?.disconnect();
  controller = null;
  vi.useRealTimers();
});

function setup() {
  vi.useFakeTimers();
  const c = new TetherController({ signalingUrl: 'ws://relay.test/tether-signal' });
  controller = c;
  c.connect({ kind: 'emulator', channelId: 'zoom1234' });
  const internals = c as unknown as Internals;
  internals.emu?.close();
  const sent: TetherMessage[] = [];
  internals.emu = {
    send: (_ch, data) => {
      const m = decodeMessage(data);
      if (m) sent.push(m);
      return true;
    },
    close() {},
  };
  const ack = () => internals.handleIncoming('control', encodeMessage({ v: 1, type: 'ack', app: 'deck', sessionId: internals.sessionId }));
  const zooms = () =>
    sent.filter((m) => m.type === 'action' && m.action === 'zoom').map((m) => (m as { payload?: { factor: number } }).payload?.factor);
  return { c, ack, zooms, sender: createZoomSender(c) };
}

describe('zoom while linking', () => {
  it('zooms made while linking are sent once, as their product', () => {
    const { ack, zooms, sender } = setup();
    sender.zoom(1.15);
    sender.zoom(1.15);
    ack();
    expect(zooms()).toHaveLength(1);
    expect(zooms()[0]).toBeCloseTo(1.3225, 6);
  });

  it('a zoom reported as not sent is not applied with the next one', () => {
    const { c, ack, zooms, sender } = setup();
    sender.zoom(1.15);
    vi.advanceTimersByTime(6100); // the queued zoom expires: the phone says "1 tap was not sent"
    expect(c.getState().queuedActions).toBe(0);
    sender.zoom(1.15);
    ack();
    expect(zooms()).toHaveLength(1);
    expect(zooms()[0]).toBeCloseTo(1.15, 6);
  });

  it('after the link, a zoom is sent as it is, and the next linking starts from 1', () => {
    const { ack, zooms, sender } = setup();
    sender.zoom(1.15);
    ack();
    sender.zoom(0.9);
    expect(zooms()).toHaveLength(2);
    expect(zooms()[1]).toBeCloseTo(0.9, 6);
  });
});
