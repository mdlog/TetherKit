/**
 * TetherController while linking (controller-reliability Req 1, 2): actions made before the
 * host's `ack` are queued and flushed once, in order, before the next sensor frame; the
 * `linked` state; and the relinking gap. Driven in Node through the emulator link with a fake
 * transport.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TetherController, type ActionOutcomeEvent, type TetherControllerOptions } from '../src/controller';
import { decodeMessage, encodeMessage } from '../src/protocol/codec';
import type { TetherMessage } from '../src/protocol/types';

interface Internals {
  emu: { send(channel: string, data: string): boolean; close(): void } | null;
  sessionId: string;
  handleIncoming(channel: string, raw: string): void;
  activateRelay(notifyPeer: boolean, reason: string): void;
  handleSignal(message: Record<string, unknown>): void;
}

let controller: TetherController | null = null;

afterEach(() => {
  controller?.disconnect();
  controller = null;
  vi.useRealTimers();
});

function setup(options: TetherControllerOptions = {}) {
  vi.useFakeTimers();
  const c = new TetherController({ signalingUrl: 'ws://relay.test/tether-signal', ...options });
  controller = c;
  c.connect({ kind: 'emulator', channelId: 'test1234' });
  const internals = c as unknown as Internals;
  internals.emu?.close();
  const sent: TetherMessage[] = [];
  let accept = true;
  internals.emu = {
    send: (_ch, data) => {
      if (!accept) return false;
      const m = decodeMessage(data);
      if (m) sent.push(m);
      return true;
    },
    close() {},
  };
  const outcomes: ActionOutcomeEvent[] = [];
  c.onActionOutcome((e) => outcomes.push(e));
  const ack = () =>
    internals.handleIncoming('control', encodeMessage({ v: 1, type: 'ack', app: 'deck', sessionId: internals.sessionId }));
  const actions = () => sent.filter((m) => m.type === 'action').map((m) => (m as { action: string }).action);
  return { c, internals, sent, outcomes, ack, actions, setAccept: (v: boolean) => (accept = v) };
}

describe('sendAction while linking', () => {
  it('queues before the ack and flushes once, in order, before the first sensor frame', () => {
    const { c, sent, outcomes, ack, actions } = setup();
    expect(c.getState().linked).toBe(false);
    expect(c.sendAction('next')).toMatchObject({ status: 'queued' });
    expect(c.sendAction('prev')).toMatchObject({ status: 'queued' });
    expect(c.getState().queuedActions).toBe(2);
    expect(actions()).toEqual([]);

    ack();
    expect(c.getState()).toMatchObject({ linked: true, queuedActions: 0, status: 'connected' });
    expect(actions()).toEqual(['next', 'prev']);
    const firstAction = sent.findIndex((m) => m.type === 'action');
    const firstFrame = sent.findIndex((m) => m.type === 'sensor');
    expect(firstFrame).toBeGreaterThan(firstAction);
    expect(outcomes.map((o) => [o.action, o.outcome])).toEqual([
      ['next', 'sent'],
      ['prev', 'sent'],
    ]);

    ack(); // a repeated ack never resends
    expect(actions()).toEqual(['next', 'prev']);
  });

  it('sends at once while linked', () => {
    const { c, ack, actions, outcomes } = setup();
    ack();
    expect(c.sendAction('next')).toEqual({ status: 'sent' });
    expect(actions()).toEqual(['next']);
    expect(outcomes).toEqual([]);
  });

  it('queues when the transport refuses a send while linked, and flushes on the next pump', () => {
    const { c, ack, actions, setAccept } = setup();
    ack();
    setAccept(false);
    expect(c.sendAction('next')).toMatchObject({ status: 'queued' });
    setAccept(true);
    vi.advanceTimersByTime(50);
    expect(actions()).toEqual(['next']);
    expect(c.getState().queuedActions).toBe(0);
  });

  it('refuses when full, without evicting', () => {
    const { c, ack, actions } = setup({ actionQueue: { max: 2 } });
    c.sendAction('a');
    c.sendAction('b');
    expect(c.sendAction('c')).toEqual({ status: 'rejected', reason: 'queue-full' });
    ack();
    expect(actions()).toEqual(['a', 'b']);
  });

  it('expires queued actions at the TTL and never sends them', () => {
    const { c, ack, actions, outcomes } = setup({ actionQueue: { ttlMs: 300 } });
    c.sendAction('next');
    vi.advanceTimersByTime(301);
    expect(outcomes.map((o) => o.outcome)).toEqual(['expired']);
    expect(c.getState().queuedActions).toBe(0);
    ack();
    expect(actions()).toEqual([]);
  });

  it('replace keeps only the newest queued zoom (D2)', () => {
    const { c, ack, sent, outcomes } = setup();
    c.sendAction('zoom', { delta: 1 }, { replace: true });
    c.sendAction('zoom', { delta: 3 }, { replace: true });
    expect(c.getState().queuedActions).toBe(1);
    expect(outcomes.map((o) => o.outcome)).toEqual(['dropped']);
    ack();
    const zooms = sent.filter((m) => m.type === 'action');
    expect(zooms).toHaveLength(1);
    expect((zooms[0] as { payload?: unknown }).payload).toEqual({ delta: 3 });
  });

  it('refuses with not-linked when the queue is turned off', () => {
    const { c } = setup({ actionQueue: false });
    expect(c.sendAction('next')).toEqual({ status: 'rejected', reason: 'not-linked' });
  });

  it('with the queue off, a send the transport refuses counts as not linked', () => {
    const { c, ack, setAccept } = setup({ actionQueue: false });
    ack();
    setAccept(false);
    expect(c.sendAction('next')).toEqual({ status: 'rejected', reason: 'not-linked' });
  });

  it('refuses with not-connected when idle, and drops the queue on disconnect', () => {
    const { c, outcomes } = setup();
    c.sendAction('next');
    c.disconnect();
    expect(outcomes.map((o) => o.outcome)).toEqual(['dropped']);
    expect(c.sendAction('next')).toEqual({ status: 'rejected', reason: 'not-connected' });
    expect(c.getState().queuedActions).toBe(0);
  });

  it('drops the queue on a fatal error and refuses afterwards', () => {
    const { c, internals, outcomes } = setup();
    c.sendAction('next');
    internals.handleSignal({ t: 'error', code: 'UNPAIRED', message: 'x' });
    expect(outcomes.map((o) => o.outcome)).toEqual(['dropped']);
    expect(c.sendAction('next')).toEqual({ status: 'rejected', reason: 'not-connected' });
  });
});

describe('linked state', () => {
  it('a link that loses its ack goes back to negotiating until the next ack (Req 2.2)', () => {
    const { c, internals, ack, actions } = setup();
    ack();
    expect(c.getState()).toMatchObject({ status: 'connected', linked: true });
    internals.activateRelay(false, 'ice-failed'); // P2P failed: relinking over the relay
    expect(c.getState()).toMatchObject({ status: 'negotiating', linked: false });
    expect(c.sendAction('next')).toMatchObject({ status: 'queued' });
    ack();
    expect(c.getState()).toMatchObject({ status: 'connected', linked: true });
    expect(actions()).toEqual(['next']);
  });
});

describe('rate-limited join (pairing-security review follow-up)', () => {
  interface SignalInternals {
    running: boolean;
    signal: { send(m: unknown): boolean; close(): void; bufferedAmount: number } | null;
    store: { set(patch: Record<string, unknown>): void };
    connectSignaling: (target: unknown) => void;
    handleSignal(message: Record<string, unknown>): void;
  }

  function roomSetup() {
    vi.useFakeTimers();
    const c = new TetherController({ signalingUrl: 'ws://relay.test/tether-signal' });
    controller = c;
    const internals = c as unknown as SignalInternals;
    const target = { kind: 'room', roomId: 'ABC234', token: 'tok' };
    internals.running = true;
    internals.store.set({ target, status: 'connecting' });
    const closed = vi.fn();
    internals.signal = { send: () => true, close: closed, bufferedAmount: 0 };
    const reconnect = vi.fn();
    internals.connectSignaling = reconnect;
    return { c, internals, closed, reconnect };
  }

  it('a join refused with RATE_LIMITED closes the socket and retries after at least 5 s', () => {
    const { c, internals, closed, reconnect } = roomSetup();
    internals.handleSignal({ t: 'error', code: 'RATE_LIMITED', message: 'Too many room requests. Wait a minute.' });
    expect(closed).toHaveBeenCalled();
    expect(c.getState().status).toBe('reconnecting');
    vi.advanceTimersByTime(4900);
    expect(reconnect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(reconnect).toHaveBeenCalledTimes(1);
  });

  it('a rate-limited rejoin while P2P still works retries quietly: the phone keeps showing the link', () => {
    const { c, internals, closed, reconnect } = roomSetup();
    (internals as unknown as { acked: boolean }).acked = true; // the P2P link is still acknowledged
    internals.store.set({ status: 'connected', linked: true, error: null });
    internals.handleSignal({ t: 'error', code: 'RATE_LIMITED', message: 'Too many room requests. Wait a minute.' });
    expect(closed).toHaveBeenCalled();
    expect(c.getState()).toMatchObject({ status: 'connected', linked: true, error: null });
    vi.advanceTimersByTime(5100);
    expect(reconnect).toHaveBeenCalledTimes(1);
  });

  it('a RATE_LIMITED message after joining does not drop the room', () => {
    const { c, internals, closed, reconnect } = roomSetup();
    internals.handleSignal({ t: 'joined', roomId: 'ABC234', app: 'deck' });
    internals.handleSignal({ t: 'error', code: 'RATE_LIMITED', message: 'Too many messages.' });
    expect(closed).not.toHaveBeenCalled();
    vi.advanceTimersByTime(10_000);
    expect(reconnect).not.toHaveBeenCalled();
    expect(c.getState().status).not.toBe('reconnecting');
  });
});

describe('relay-issued ICE servers on the phone (Req 8.2)', () => {
  it('the answer session uses the configured servers plus the ones from joined', () => {
    vi.useFakeTimers();
    let config: RTCConfiguration | undefined;
    vi.stubGlobal(
      'RTCPeerConnection',
      class {
        constructor(c: RTCConfiguration) {
          config = c;
        }
        async setRemoteDescription() {}
        async createAnswer() {
          return { type: 'answer', sdp: 'v=0' };
        }
        async setLocalDescription() {}
        localDescription = null;
        close() {}
      },
    );
    const c = new TetherController({ signalingUrl: 'ws://relay.test/tether-signal', iceServers: [{ urls: 'stun:stun.example.com:3478' }] });
    controller = c;
    const internals = c as unknown as { running: boolean; signal: unknown; handleSignal(m: Record<string, unknown>): void };
    internals.running = true;
    internals.signal = { send: () => true, close() {}, bufferedAmount: 0 };
    const issued = [{ urls: ['turn:turn.example.com:3478?transport=udp'], username: 'u', credential: 'c' }];
    internals.handleSignal({ t: 'joined', roomId: 'ABC234', app: 'deck', iceServers: issued });
    internals.handleSignal({ t: 'signal_offer', data: { type: 'offer', sdp: 'v=0' } });
    expect(config?.iceServers).toEqual([{ urls: 'stun:stun.example.com:3478' }, ...issued]);
    vi.unstubAllGlobals();
  });
});
