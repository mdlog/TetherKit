/**
 * Link diagnostics stay privacy-safe (controller-reliability Req 5.4): P18, first half.
 * Spec: .kiro/specs/controller-reliability/design.md — Correctness properties, P18.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { countCandidate, countSdpCandidates, emptyCounts, summarizeCandidate } from '../src/transport/diagnostics';

const TYPES = ['host', 'srflx', 'prflx', 'relay'] as const;
const mdnsName = fc.uuid().map((u) => `${u}.local`);
const address = fc.oneof(fc.ipV4(), fc.ipV6(), mdnsName);
const candidate = fc.record({
  prefix: fc.constantFrom('', 'a='),
  foundation: fc.integer({ min: 0, max: 2 ** 32 - 1 }),
  component: fc.constantFrom(1, 2),
  transport: fc.constantFrom('udp', 'UDP', 'tcp', 'TCP'),
  priority: fc.integer({ min: 1, max: 2 ** 31 - 1 }),
  address,
  port: fc.integer({ min: 1, max: 65535 }),
  typ: fc.constantFrom(...TYPES),
  related: fc.option(fc.record({ address: fc.oneof(fc.ipV4(), fc.ipV6()), port: fc.integer({ min: 0, max: 65535 }) }), { nil: undefined }),
  ufrag: fc.stringMatching(/^[A-Za-z0-9+/]{4,16}$/),
});

type Candidate = typeof candidate extends fc.Arbitrary<infer T> ? T : never;

function line(c: Candidate): string {
  const related = c.related ? ` raddr ${c.related.address} rport ${c.related.port}` : '';
  const tcptype = c.transport.toLowerCase() === 'tcp' ? ' tcptype passive' : '';
  return `${c.prefix}candidate:${c.foundation} ${c.component} ${c.transport} ${c.priority} ${c.address} ${c.port} typ ${c.typ}${related}${tcptype} generation 0 ufrag ${c.ufrag} network-cost 999`;
}

describe('P18 Diagnostics are privacy-safe (first half: summarizeCandidate)', () => {
  it('reads the type, protocol and mDNS flag, and its output holds no address, port, foundation or ufrag', () => {
    fc.assert(
      fc.property(candidate, (c) => {
        const summary = summarizeCandidate(line(c));
        expect(summary).toEqual({ type: c.typ, protocol: c.transport.toLowerCase(), mdns: c.address.endsWith('.local') });
        const out = JSON.stringify(summary);
        for (const secret of [c.address, c.related?.address, c.ufrag, String(c.foundation)]) {
          if (secret) expect(out).not.toContain(secret);
        }
        expect(out).not.toMatch(/\d/); // no port, priority or foundation digits at all
      }),
      { numRuns: 500 },
    );
  });

  it('never throws, and returns null or only enumerated values, for any string', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.string({ unit: 'binary' }), candidate.map(line).map((l) => l.slice(0, l.length >> 1))), (s) => {
        const summary = summarizeCandidate(s);
        if (summary === null) return;
        expect(Object.keys(summary).sort()).toEqual(['mdns', 'protocol', 'type']);
        expect(TYPES).toContain(summary.type);
        expect(['udp', 'tcp']).toContain(summary.protocol);
        expect(typeof summary.mdns).toBe('boolean');
      }),
      { numRuns: 1000 },
    );
  });

  it('counts hold numbers only, whatever candidates were counted', () => {
    fc.assert(
      fc.property(fc.array(candidate, { maxLength: 12 }), (cs) => {
        const counts = emptyCounts();
        for (const c of cs) countCandidate(counts, summarizeCandidate(line(c)));
        const total = counts.host + counts.srflx + counts.prflx + counts.relay;
        expect(total).toBe(cs.length);
        expect(counts.udp + counts.tcp).toBe(cs.length);
        expect(Object.values(counts).every((n) => Number.isInteger(n))).toBe(true);
      }),
    );
  });
});

describe('candidate examples', () => {
  it('parses browser candidates', () => {
    expect(summarizeCandidate('candidate:842163049 1 udp 1677729535 203.0.113.5 46154 typ srflx raddr 0.0.0.0 rport 0 generation 0 ufrag sH7w network-cost 999')).toEqual({ type: 'srflx', protocol: 'udp', mdns: false });
    expect(summarizeCandidate('candidate:1 1 UDP 2122260223 3f1c5a2e-0c55-4b8e-9b41-6f3c2c1d0e9a.local 54321 typ host generation 0')).toEqual({ type: 'host', protocol: 'udp', mdns: true });
    expect(summarizeCandidate('a=candidate:7 1 tcp 1518280447 2001:db8::1 9 typ host tcptype active')).toEqual({ type: 'host', protocol: 'tcp', mdns: false });
  });

  it('returns null for anything else', () => {
    for (const s of ['', 'candidate:', 'candidate:1 1 udp 1 1.2.3.4 5 typ', 'candidate:1 1 sctp 1 1.2.3.4 5 typ host', 'candidate:1 1 udp 1 1.2.3.4 5 typ weird', 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel']) {
      expect(summarizeCandidate(s)).toBeNull();
    }
  });

  it('counts the a=candidate lines of an SDP, and nothing else', () => {
    const sdp = [
      'v=0',
      'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
      'a=candidate:1 1 udp 2122260223 abcd.local 50000 typ host generation 0',
      'a=candidate:2 1 udp 1686052607 198.51.100.7 50001 typ srflx raddr 0.0.0.0 rport 0',
      'a=candidate:3 1 tcp 1518280447 198.51.100.7 9 typ host tcptype active',
      'a=end-of-candidates',
      '',
    ].join('\r\n');
    const counts = emptyCounts();
    countSdpCandidates(counts, sdp);
    expect(counts).toEqual({ host: 2, srflx: 1, prflx: 0, relay: 0, udp: 2, tcp: 1, mdns: 1 });
  });
});
