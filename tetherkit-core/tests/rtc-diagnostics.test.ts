/**
 * RtcSession records why a link did or did not go P2P (controller-reliability Req 5.1, 5.3),
 * without addresses or ports (Req 5.4, P18). Driven in Node with a stub RTCPeerConnection.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RtcSession } from '../src/transport/rtc-session';

const SECRETS = ['203.0.113.9', '198.51.100.7', '192.0.2.1', 'abcd-1234.local', '50123', '61000', 'sH7w'];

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
  stats: Map<string, Record<string, unknown>> = new Map();
  constructor(readonly config: RTCConfiguration) {
    FakePC.last = this;
  }
  createDataChannel(label: string) {
    return { label, readyState: 'connecting', close() {} };
  }
  async setRemoteDescription(d: unknown) {
    this.remoteDescription = d;
  }
  async addIceCandidate() {}
  async createAnswer() {
    return { type: 'answer', sdp: 'v=0' };
  }
  async setLocalDescription() {}
  get localDescription() {
    return { toJSON: () => ({ type: 'answer', sdp: 'v=0' }) };
  }
  async getStats() {
    return this.stats;
  }
  close() {}
}

function session() {
  const s = new RtcSession({
    role: 'answerer',
    iceServers: [{ urls: ['stun:stun.l.google.com:19302'] }, { urls: 'turn:turn.example.com:3478', username: 'u', credential: 'c' }],
    sendSignal() {},
    onOpen() {},
    onMessage() {},
    onFailed() {},
  });
  return { s, pc: FakePC.last };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('RTCPeerConnection', FakePC);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('RtcSession diagnostics', () => {
  it('records the gathering state and the time gathering completed', () => {
    const { s, pc } = session();
    expect(s.diagnostics).toMatchObject({ gathering: 'new', gatheringMs: null });
    pc.iceGatheringState = 'gathering';
    pc.onicegatheringstatechange?.();
    vi.advanceTimersByTime(120);
    pc.iceGatheringState = 'complete';
    pc.onicegatheringstatechange?.();
    expect(s.diagnostics).toMatchObject({ gathering: 'complete', gatheringMs: 120 });
  });

  it('counts local candidates by type and protocol, and mDNS names', () => {
    const { s, pc } = session();
    const local = (candidate: string) => pc.onicecandidate?.({ candidate: { candidate, toJSON: () => ({ candidate }) } });
    local('candidate:1 1 udp 2122260223 abcd-1234.local 50123 typ host generation 0 ufrag sH7w');
    local('candidate:2 1 udp 1686052607 203.0.113.9 61000 typ srflx raddr 0.0.0.0 rport 0 generation 0 ufrag sH7w');
    pc.onicecandidate?.({ candidate: null });
    expect(s.diagnostics.local).toEqual({ host: 1, srflx: 1, prflx: 0, relay: 0, udp: 2, tcp: 0, mdns: 1 });
  });

  it('counts remote candidates from trickle (even before the offer) and from the remote description', async () => {
    const { s } = session();
    await s.handleSignal('ice', { candidate: 'candidate:3 1 udp 2122260223 198.51.100.7 50123 typ host', sdpMid: '0' });
    await s.handleSignal('offer', { type: 'offer', sdp: 'v=0\r\na=candidate:4 1 udp 41885439 192.0.2.1 61000 typ relay raddr 0.0.0.0 rport 0\r\n' });
    expect(s.diagnostics.remote).toMatchObject({ host: 1, relay: 1, udp: 2 });
  });

  it('keeps up to 5 ICE errors with the code and our configured server URL only', () => {
    const { s, pc } = session();
    for (let i = 0; i < 7; i++) {
      pc.onicecandidateerror?.({ errorCode: 701, url: 'stun:stun.l.google.com:19302', address: '192.0.2.1', port: 61000, errorText: 'STUN host lookup received error.' });
    }
    pc.onicecandidateerror?.({ errorCode: 401, url: 'turn:someone-else.example:3478' });
    expect(s.diagnostics.errors).toHaveLength(5);
    expect(s.diagnostics.errors[0]).toEqual({ code: 701, url: 'stun:stun.l.google.com:19302' });
  });

  it('replaces a URL that is not in our configuration', () => {
    const { s, pc } = session();
    pc.onicecandidateerror?.({ errorCode: 401, url: 'turn:192.0.2.1:3478?transport=udp' });
    expect(s.diagnostics.errors).toEqual([{ code: 401, url: 'unknown' }]);
  });

  it('records the ICE and connection states', () => {
    const { s, pc } = session();
    pc.iceConnectionState = 'checking';
    pc.oniceconnectionstatechange?.();
    pc.connectionState = 'connecting';
    pc.onconnectionstatechange?.();
    expect(s.diagnostics).toMatchObject({ iceState: 'checking', connectionState: 'connecting' });
  });

  it('reads the selected pair from getStats, without its addresses', async () => {
    const { s, pc } = session();
    pc.stats = new Map<string, Record<string, unknown>>([
      ['T', { id: 'T', type: 'transport', selectedCandidatePairId: 'CP1' }],
      ['CP0', { id: 'CP0', type: 'candidate-pair', state: 'failed', localCandidateId: 'L0', remoteCandidateId: 'R1' }],
      ['CP1', { id: 'CP1', type: 'candidate-pair', state: 'succeeded', nominated: true, localCandidateId: 'L1', remoteCandidateId: 'R1' }],
      ['L0', { id: 'L0', type: 'local-candidate', candidateType: 'host', protocol: 'udp', address: '198.51.100.7', port: 50123 }],
      ['L1', { id: 'L1', type: 'local-candidate', candidateType: 'srflx', protocol: 'udp', address: '203.0.113.9', port: 61000 }],
      ['R1', { id: 'R1', type: 'remote-candidate', candidateType: 'relay', protocol: 'udp', address: '192.0.2.1', port: 3478 }],
    ]);
    const pair = await s.selectedPair();
    expect(pair).toEqual({ local: 'srflx', remote: 'relay', protocol: 'udp' });
  });

  it('falls back to the nominated succeeded pair, and gives null when there is none or getStats fails', async () => {
    const { s, pc } = session();
    pc.stats = new Map<string, Record<string, unknown>>([
      ['CP1', { id: 'CP1', type: 'candidate-pair', state: 'succeeded', nominated: true, localCandidateId: 'L1', remoteCandidateId: 'R1' }],
      ['L1', { id: 'L1', type: 'local-candidate', candidateType: 'host', protocol: 'tcp' }],
      ['R1', { id: 'R1', type: 'remote-candidate', candidateType: 'host', protocol: 'tcp' }],
    ]);
    expect(await s.selectedPair()).toEqual({ local: 'host', remote: 'host', protocol: 'tcp' });
    pc.stats = new Map();
    expect(await s.selectedPair()).toBeNull();
    pc.getStats = () => Promise.reject(new Error('closed'));
    expect(await s.selectedPair()).toBeNull();
  });

  it('stores no address, port, mDNS name or ufrag (P18, second half for sessions)', async () => {
    const { s, pc } = session();
    pc.onicecandidate?.({ candidate: { candidate: 'candidate:1 1 udp 2122260223 abcd-1234.local 50123 typ host generation 0 ufrag sH7w', toJSON: () => ({}) } });
    await s.handleSignal('ice', { candidate: 'candidate:3 1 udp 2122260223 198.51.100.7 61000 typ srflx raddr 203.0.113.9 rport 50123 ufrag sH7w' });
    pc.onicecandidateerror?.({ errorCode: 701, url: 'stun:stun.l.google.com:19302', address: '192.0.2.1', port: 61000 });
    const stored = JSON.stringify(s.diagnostics);
    for (const secret of SECRETS) expect(stored).not.toContain(secret);
  });
});
