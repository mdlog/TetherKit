/**
 * The HUD's "Link details" text and hint rules (controller-reliability Req 6.1, 6.2; design,
 * "Hint rules (first match wins)"). One test per rule.
 */
import { describe, expect, it } from 'vitest';
import type { LinkRecord } from '../src/host';
import { linkDetails, linkHint } from '../src/link/link-details';
import { emptyCounts, type CandidateCounts, type RtcDiagnostics } from '../src/transport/diagnostics';

const counts = (patch: Partial<CandidateCounts>): CandidateCounts => ({ ...emptyCounts(), ...patch });

function session(patch: Partial<RtcDiagnostics> = {}): RtcDiagnostics {
  return {
    startedAt: 0,
    gathering: 'complete',
    gatheringMs: 40,
    local: counts({ host: 2, srflx: 1, udp: 3 }),
    remote: counts({ host: 1, srflx: 1, udp: 2, mdns: 1 }),
    iceState: 'checking',
    connectionState: 'connecting',
    errors: [],
    ...patch,
  };
}

function relay(reason: string, s: RtcDiagnostics | null = session(), patch: Partial<LinkRecord> = {}): LinkRecord {
  return {
    at: 0,
    transport: 'ws-relay',
    fallback: { reason, decidedBy: 'host', afterMs: 4000, session: s },
    iceServers: { stun: 1, turn: 0, fromRelay: 0 },
    ...patch,
  };
}

const TURN_LINE = 'No TURN server is configured (docs/DEPLOYMENT.md, TURN).';
const rows = (record: LinkRecord | null) => Object.fromEntries(linkDetails(record, null).map((r) => [r.label, r.value]));

describe('hint rules, first match wins', () => {
  it('1: no WebRTC (and no TURN line: TURN cannot help)', () => {
    expect(linkHint(relay('webrtc-unsupported', null))).toBe('This browser has no WebRTC; the relay is the only path.');
  });

  it('2: the phone sent no candidates', () => {
    const hint = linkHint(relay('p2p-timeout', session({ remote: emptyCounts() })));
    expect(hint).toBe(`The phone sent no ICE candidates: WebRTC may be blocked on the phone or its browser. ${TURN_LINE}`);
  });

  it('3: the phone has only host or mDNS candidates', () => {
    const hint = linkHint(relay('p2p-timeout', session({ remote: counts({ host: 2, udp: 2, mdns: 2 }) })));
    expect(hint).toMatch(/^The phone's network gave it no public address \(STUN failed or is blocked\)\. Phones on mobile data usually need TURN\./);
  });

  it('4: the desktop could not reach STUN (701)', () => {
    const hint = linkHint(relay('p2p-timeout', session({ errors: [{ code: 701, url: 'stun:stun.l.google.com:19302' }] })));
    expect(hint).toMatch(/^The desktop couldn't reach the STUN server\./);
  });

  it('5: both sides have public addresses, no relay candidates, ICE failed or still checking', () => {
    for (const iceState of ['failed', 'checking'] as const) {
      expect(linkHint(relay('ice-failed', session({ iceState })))).toMatch(/^Both sides have public addresses but no direct path: probably a strict NAT \(common on 4G\/5G\)\. Add TURN\./);
    }
  });

  it('6: a P2P timeout while ICE was new or checking, without the rule-5 shape', () => {
    const s = session({ local: counts({ host: 2, udp: 2 }), iceState: 'new' });
    expect(linkHint(relay('p2p-timeout', s))).toBe(`ICE was still checking after 4.0 s. ${TURN_LINE}`);
  });

  it('7: only the TURN line when nothing else matches, and none when TURN is configured', () => {
    const s = session({ iceState: 'disconnected' });
    expect(linkHint(relay('ice-disconnected', s))).toBe(TURN_LINE);
    expect(linkHint(relay('ice-disconnected', s, { iceServers: { stun: 1, turn: 1, fromRelay: 0 } }))).toBeNull();
    expect(linkHint(relay('ice-disconnected', s, { iceServers: { stun: 1, turn: 0, fromRelay: 2 } }))).toBeNull();
  });

  it('first match wins: no remote candidates beats a STUN error', () => {
    const s = session({ remote: emptyCounts(), errors: [{ code: 701, url: 'stun:x' }] });
    expect(linkHint(relay('p2p-timeout', s))).toMatch(/^The phone sent no ICE candidates/);
  });

  it('gives no hint for a P2P link', () => {
    expect(linkHint({ at: 0, transport: 'p2p', iceServers: { stun: 1, turn: 0, fromRelay: 0 } })).toBeNull();
  });
});

describe('link detail rows', () => {
  it('a relay link names the reason, the time and who decided', () => {
    expect(rows(relay('p2p-timeout')).Transport).toBe('RELAY: P2P timed out after 4.0 s (decided by desktop)');
    const phone = relay('ice-failed');
    phone.fallback!.decidedBy = 'phone';
    phone.fallback!.afterMs = 1530;
    expect(rows(phone).Transport).toBe('RELAY: ICE failed after 1.5 s (decided by phone)');
    expect(rows(relay('webrtc-unsupported', null)).Transport).toBe('RELAY: this browser has no WebRTC (decided by desktop)');
    expect(rows(relay('something-new')).Transport).toBe('RELAY: something-new after 4.0 s (decided by desktop)');
  });

  it('a relay link shows the ICE state, candidates, servers and grouped errors', () => {
    const r = rows(
      relay('p2p-timeout', session({ errors: [{ code: 701, url: 'stun:s' }, { code: 701, url: 'stun:s' }, { code: 401, url: 'turn:t' }] }), {
        iceServers: { stun: 1, turn: 1, fromRelay: 2 },
      }),
    );
    expect(r['ICE state at fallback']).toBe('checking');
    expect(r.Candidates).toBe('desktop host 2 · srflx 1 · relay 0 / phone host 1 (1 mDNS) · srflx 1 · relay 0');
    expect(r['ICE servers']).toBe('1 STUN · 1 TURN · 2 from the relay');
    expect(r.Errors).toBe('701 × 2 (stun:s), 401 × 1 (turn:t)');
  });

  it('a P2P link shows the selected pair', () => {
    const base: LinkRecord = { at: 0, transport: 'p2p', iceServers: { stun: 1, turn: 0, fromRelay: 0 } };
    expect(rows(base).Transport).toBe('P2P');
    expect(rows({ ...base, pair: { local: 'host', remote: 'srflx', protocol: 'udp' } }).Transport).toBe('P2P · direct (host ↔ srflx, udp)');
    expect(rows({ ...base, pair: { local: 'relay', remote: 'host', protocol: 'udp' } }).Transport).toBe('P2P · via TURN (relay, udp)');
    expect(rows(base).Hint).toBeUndefined();
  });

  it('shows the latency statistics, or a dash', () => {
    expect(Object.fromEntries(linkDetails(null, { p50: 12.3, p95: 20.1, min: 8, n: 60 }).map((r) => [r.label, r.value])).Latency).toBe('p50 12.3 · p95 20.1 · min 8.0 ms (n = 60)');
    expect(rows(null)).toEqual({ Transport: 'No phone link yet', Latency: '—' });
  });
});
