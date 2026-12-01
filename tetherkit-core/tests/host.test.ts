/**
 * TetherHost signaling handlers, driven in Node with a fake signaling socket. Covers the
 * pairing states and compatibility with a relay from before single-use pairing (Req 9.4).
 */
import { describe, expect, it } from 'vitest';
import { TetherHost } from '../src/host';
import type { ClientToServer, ServerToClient } from '../src/transport/signal-types';

interface HostInternals {
  signal: { send(m: ClientToServer): boolean; close(): void } | null;
  room: { roomId: string; hostKey: string; token?: string } | null;
  handleSignal(m: ServerToClient | Record<string, unknown>): void;
}

function makeHost() {
  const host = new TetherHost({
    app: 'deck',
    signalingUrl: 'ws://relay.test/tether-signal',
    controllerUrl: 'https://deck.example/control',
    persistRoom: false,
  });
  const internals = host as unknown as HostInternals;
  const sent: ClientToServer[] = [];
  internals.signal = { send: (m) => (sent.push(m), true), close() {} };
  return { host, internals, sent };
}

describe('TetherHost pairing state', () => {
  it('a new open room shows the QR URL and saves the host key with the token', () => {
    const { host, internals, sent } = makeHost();
    internals.handleSignal({ t: 'room_created', roomId: 'ABC234', hostKey: 'hk', token: 'tok', app: 'deck', resumed: false, ttlSec: 900, pairing: 'open' });
    expect(host.getState()).toMatchObject({ pairing: 'open', joinUrl: 'https://deck.example/control?room=ABC234&token=tok' });
    expect(internals.room).toEqual({ roomId: 'ABC234', hostKey: 'hk', token: 'tok' });
    expect(sent).toEqual([]);
  });

  it('pairing_claimed hides the QR and forgets the token; pairing_opened shows the new one', () => {
    const { host, internals } = makeHost();
    internals.handleSignal({ t: 'room_created', roomId: 'ABC234', hostKey: 'hk', token: 'tok', app: 'deck', resumed: false, ttlSec: 900, pairing: 'open' });
    internals.handleSignal({ t: 'pairing_claimed' });
    expect(host.getState()).toMatchObject({ pairing: 'claimed', joinUrl: null });
    expect(internals.room).toEqual({ roomId: 'ABC234', hostKey: 'hk' });
    internals.handleSignal({ t: 'pairing_refused', reason: 'claimed' });
    expect(host.getState().refusals.count).toBe(1);
    internals.handleSignal({ t: 'pairing_opened', roomId: 'XYZ789', token: 'tok2' });
    expect(host.getState()).toMatchObject({ roomId: 'XYZ789', pairing: 'open', refusals: { count: 0 } });
    expect(host.getState().joinUrl).toContain('room=XYZ789&token=tok2');
  });

  it('a resumed open room reuses its saved token; with no token it asks for a new code once', () => {
    const { host, internals, sent } = makeHost();
    internals.room = { roomId: 'ABC234', hostKey: 'hk', token: 'tok' };
    internals.handleSignal({ t: 'room_created', roomId: 'ABC234', hostKey: 'hk', app: 'deck', resumed: true, ttlSec: 900, pairing: 'open' });
    expect(host.getState().joinUrl).toContain('token=tok');
    expect(sent).toEqual([]);

    const other = makeHost();
    other.internals.room = { roomId: 'ABC234', hostKey: 'hk' };
    other.internals.handleSignal({ t: 'room_created', roomId: 'ABC234', hostKey: 'hk', app: 'deck', resumed: true, ttlSec: 900, pairing: 'open' });
    expect(other.sent).toEqual([{ t: 'reopen_pairing' }]);
  });

  it('a resumed claimed room shows no QR and asks for nothing', () => {
    const { host, internals, sent } = makeHost();
    internals.room = { roomId: 'ABC234', hostKey: 'hk' };
    internals.handleSignal({ t: 'room_created', roomId: 'ABC234', hostKey: 'hk', app: 'deck', resumed: true, ttlSec: 900, pairing: 'claimed' });
    expect(host.getState()).toMatchObject({ pairing: 'claimed', joinUrl: null });
    expect(sent).toEqual([]);
  });

  it('against a relay from before single-use pairing, the QR still shows (Req 9.4)', () => {
    const { host, internals, sent } = makeHost();
    // The old relay sends a token but no hostKey and no pairing field.
    internals.handleSignal({ t: 'room_created', roomId: 'ABC234', token: 'tok_old', app: 'deck', resumed: false, ttlSec: 900 });
    expect(host.getState().joinUrl).toBe('https://deck.example/control?room=ABC234&token=tok_old');
    expect(host.getState().pairing).toBe('open');
    // Nothing to resume with: no host key is saved, so a reload gets a fresh room.
    expect(internals.room?.hostKey).toBeUndefined();
    // The old relay doesn't know reopen_pairing.
    expect(sent).toEqual([]);
  });
});
