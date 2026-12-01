/**
 * The host records why a link is on the relay, or which pair P2P chose (controller-reliability
 * Req 5.2, 5.3, 5.5), and keeps honest latency samples per link (Req 6.3, 6.4). Driven in Node
 * with a fake signaling socket and a stub RTCPeerConnection.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TetherHost, type TetherHostOptions } from '../src/host';
import { encodeMessage } from '../src/protocol/codec';
import type { ClientToServer } from '../src/transport/signal-types';

interface FakeChannel {
  label: string;
  readyState: string;
  bufferedAmount: number;
  onopen: ((e?: unknown) => void) | null;
  onclose: (() => void) | null;
  onmessage: ((e: unknown) => void) | null;
  send(): void;
  close(): void;
}

class FakePC {
  static last: FakePC;
  onicecandidate: ((e: unknown) => void) | null = null;
  onicegatheringstatechange: (() => void) | null = null;
  oniceconnectionstatechange: (() => void) | null = null;
  onicecandidateerror: ((e: unknown) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  ondatachannel: ((e: unknown) => void) | null = null;
  iceGatheringState = 'new';
  iceConnectionState = 'new';
  connectionState = 'new';
  remoteDescription: unknown = null;
  channels: FakeChannel[] = [];
  stats = new Map<string, Record<string, unknown>>();
  constructor(readonly config: RTCConfiguration) {
    FakePC.last = this;
  }
  createDataChannel(label: string): FakeChannel {
    const dc: FakeChannel = { label, readyState: 'connecting', bufferedAmount: 0, onopen: null, onclose: null, onmessage: null, send() {}, close() {} };
    this.channels.push(dc);
    return dc;
  }
  async createOffer() {
    return { type: 'offer', sdp: 'v=0' };
  }
  async setLocalDescription() {}
  get localDescription() {
    return { toJSON: () => ({ type: 'offer', sdp: 'v=0' }) };
  }
  async setRemoteDescription(d: unknown) {
    this.remoteDescription = d;
  }
  async addIceCandidate() {}
  async getStats() {
    return this.stats;
  }
  close() {}
  open() {
    for (const dc of this.channels) {
      dc.readyState = 'open';
      dc.onopen?.();
    }
  }
  localCandidate(candidate: string) {
    this.onicecandidate?.({ candidate: { candidate, toJSON: () => ({ candidate }) } });
  }
}

interface Internals {
  signal: { send(m: ClientToServer): boolean; close(): void } | null;
  handleSignal(m: Record<string, unknown>): void;
  handleIncoming(source: 'remote' | 'emulator', channel: 'control' | 'sensor', raw: string): void;
  tick(): void;
}

function makeHost(options: Partial<TetherHostOptions> = {}) {
  const host = new TetherHost({ app: 'deck', signalingUrl: 'ws://relay.test/tether-signal', persistRoom: false, ...options });
  const internals = host as unknown as Internals;
  const sent: ClientToServer[] = [];
  internals.signal = { send: (m) => (sent.push(m), true), close() {} };
  const hello = () =>
    internals.handleIncoming(
      'remote',
      'control',
      encodeMessage({ v: 1, type: 'hello', sessionId: 's1', device: { platform: 'android', inputSource: 'gyro', hasVibration: true, inAppBrowser: false } }),
    );
  const pong = (ms: number) => internals.handleIncoming('remote', 'control', encodeMessage({ v: 1, type: 'pong', id: 1, t: performance.now() - 2 * ms }));
  return { host, internals, sent, hello, pong };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.stubGlobal('RTCPeerConnection', FakePC);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('host link record', () => {
  it('a P2P timeout records the reason, the desktop as decider, the time and the session counts', () => {
    const { host, internals, sent } = makeHost();
    internals.handleSignal({ t: 'peer_ready' });
    FakePC.last.localCandidate('candidate:2 1 udp 1686052607 203.0.113.9 50000 typ srflx raddr 0.0.0.0 rport 0');
    vi.advanceTimersByTime(4000);
    const link = host.getState().link!;
    expect(link).toMatchObject({ transport: 'ws-relay', fallback: { reason: 'p2p-timeout', decidedBy: 'host', afterMs: 4000 }, iceServers: { stun: 1, turn: 0, fromRelay: 0 } });
    expect(link.fallback!.session!.local.srflx).toBe(1);
    expect(sent).toContainEqual({ t: 'use_relay', reason: 'p2p-timeout' });
    expect(host.getState().linkHistory).toEqual([link]);
  });

  it('when the phone leaves, the current link is cleared and the history keeps it', () => {
    const { host, internals } = makeHost();
    internals.handleSignal({ t: 'peer_ready' });
    vi.advanceTimersByTime(4000);
    const link = host.getState().link!;
    internals.handleSignal({ t: 'peer_left', role: 'controller' });
    expect(host.getState().link).toBeNull();
    expect(host.getState().linkHistory).toEqual([link]);
  });

  it('use_relay from the phone records the phone as decider, with its reason capped at 64 characters', () => {
    const { host, internals } = makeHost();
    internals.handleSignal({ t: 'peer_ready' });
    vi.advanceTimersByTime(1500);
    internals.handleSignal({ t: 'use_relay', reason: 'ice-failed' });
    expect(host.getState().link).toMatchObject({ fallback: { reason: 'ice-failed', decidedBy: 'phone', afterMs: 1500 } });

    const other = makeHost();
    other.internals.handleSignal({ t: 'peer_ready' });
    other.internals.handleSignal({ t: 'use_relay', reason: 'x'.repeat(200) });
    expect(other.host.getState().link!.fallback!.reason).toHaveLength(64);
  });

  it('relay traffic from the phone before any use_relay counts as the phone deciding', () => {
    const { host, internals } = makeHost();
    internals.handleSignal({ t: 'peer_ready' });
    internals.handleSignal({ t: 'relay_frame', ch: 'control', d: 'not a message' });
    expect(host.getState().link).toMatchObject({ fallback: { reason: 'peer-relay-traffic', decidedBy: 'phone' } });
  });

  it('a browser without WebRTC records webrtc-unsupported with no session', () => {
    vi.stubGlobal('RTCPeerConnection', undefined);
    const { host, internals } = makeHost();
    internals.handleSignal({ t: 'peer_ready' });
    expect(host.getState().link).toMatchObject({ fallback: { reason: 'webrtc-unsupported', decidedBy: 'host', afterMs: 0, session: null } });
  });

  it('P2P open records a p2p link, then the selected pair after 1 s', async () => {
    const { host, internals } = makeHost();
    internals.handleSignal({ t: 'peer_ready' });
    await vi.advanceTimersByTimeAsync(0);
    const pc = FakePC.last;
    pc.stats = new Map<string, Record<string, unknown>>([
      ['T', { id: 'T', type: 'transport', selectedCandidatePairId: 'CP' }],
      ['CP', { id: 'CP', type: 'candidate-pair', state: 'succeeded', nominated: true, localCandidateId: 'L', remoteCandidateId: 'R' }],
      ['L', { id: 'L', type: 'local-candidate', candidateType: 'host', protocol: 'udp', address: '198.51.100.7', port: 50001 }],
      ['R', { id: 'R', type: 'remote-candidate', candidateType: 'srflx', protocol: 'udp', address: '203.0.113.9', port: 50002 }],
    ]);
    pc.open();
    expect(host.getState().link).toMatchObject({ transport: 'p2p' });
    expect(host.getState().link!.pair).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1000);
    expect(host.getState().link).toMatchObject({ transport: 'p2p', pair: { local: 'host', remote: 'srflx', protocol: 'udp' } });
    expect(JSON.stringify(host.getState().linkHistory)).not.toMatch(/198\.51\.100\.7|203\.0\.113\.9|5000[12]/);
  });

  it('keeps the last 5 records, newest first', () => {
    const { host, internals } = makeHost();
    for (let i = 0; i < 7; i++) {
      internals.handleSignal({ t: 'peer_ready' });
      internals.handleSignal({ t: 'use_relay', reason: `r${i}` });
    }
    const history = host.getState().linkHistory;
    expect(history.map((r) => r.fallback!.reason)).toEqual(['r6', 'r5', 'r4', 'r3', 'r2']);
    expect(host.getState().link).toBe(history[0]);
  });

  it('counts the configured STUN and TURN URLs', () => {
    const { host, internals } = makeHost({
      iceServers: [{ urls: ['stun:a.example:3478', 'stun:b.example:3478'] }, { urls: 'turns:t.example:443?transport=tcp', username: 'u', credential: 'secret' }],
    });
    internals.handleSignal({ t: 'peer_ready' });
    internals.handleSignal({ t: 'use_relay', reason: 'ice-failed' });
    expect(host.getState().link!.iceServers).toEqual({ stun: 2, turn: 1, fromRelay: 0 });
    expect(JSON.stringify(host.getState().linkHistory)).not.toContain('secret');
  });
});

describe('relay-issued ICE servers (Req 8.2)', () => {
  const ISSUED = [{ urls: 'turn:turn.example.com:3478?transport=udp', username: '1700003600:ABC234', credential: 'c' }];
  const created = (iceServers: unknown) => ({ t: 'room_created', roomId: 'ABC234', hostKey: 'hk', token: 'tok', app: 'deck', resumed: false, ttlSec: 900, pairing: 'open', iceServers });

  it('uses them after the configured ones, and counts them in the link record', () => {
    const { host, internals } = makeHost();
    internals.handleSignal(created(ISSUED));
    internals.handleSignal({ t: 'peer_ready' });
    expect(FakePC.last.config.iceServers).toEqual([{ urls: 'stun:stun.l.google.com:19302' }, ...ISSUED]);
    internals.handleSignal({ t: 'use_relay', reason: 'ice-failed' });
    expect(host.getState().link!.iceServers).toEqual({ stun: 1, turn: 1, fromRelay: 1 });
  });

  it('ignores servers that break the rules, with one warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { internals } = makeHost();
    internals.handleSignal(created([{ urls: 'http://evil.example' }]));
    internals.handleSignal({ t: 'peer_ready' });
    expect(FakePC.last.config.iceServers).toEqual([{ urls: 'stun:stun.l.google.com:19302' }]);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe('host latency samples', () => {
  it('keeps the last 60 RTT/2 samples and publishes p50, p95, min and n once per tick', () => {
    const { host, internals, hello, pong } = makeHost();
    hello();
    for (let i = 1; i <= 70; i++) pong(i);
    expect(host.getState().latencyStats).toBeNull(); // published by tick()
    internals.tick();
    const stats = host.getState().latencyStats!;
    expect(stats.n).toBe(60);
    expect(stats.min).toBeGreaterThanOrEqual(10.5);
    expect(stats.min).toBeLessThan(11.5);
  });

  it('resets the samples and the smoothed value when the transport changes', () => {
    const { host, internals, hello, pong } = makeHost();
    internals.handleSignal({ t: 'peer_ready' });
    hello();
    expect(host.getState().transport).toBe('p2p');
    pong(20);
    internals.tick();
    expect(host.getState().latencyMs).not.toBeNull();
    internals.handleSignal({ t: 'use_relay', reason: 'ice-failed' });
    expect(host.getState()).toMatchObject({ transport: 'ws-relay', latencyMs: null, latencyStats: null });
    pong(80);
    internals.tick();
    expect(host.getState().latencyStats).toMatchObject({ n: 1 });
  });
});
