/**
 * P18 (controller-reliability Req 5.4, 7.2): link diagnostics stay privacy-safe, and the ICE
 * server parser is total and strict.
 * Spec: .kiro/specs/controller-reliability/design.md — Correctness properties, P18.
 */
import fc from 'fast-check';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { parseIceServers, validateIceServers } from '../src/config';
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
        // The output is only this fixed vocabulary, so a random secret that happens to spell part
        // of it ("prot" in "protocol", a ufrag of "host") is a coincidence, not a leak.
        const vocabulary = '{"type":"host","srflx","prflx","relay","protocol":"udp","tcp","mdns":true,false}';
        for (const secret of [c.address, c.related?.address, c.ufrag, String(c.foundation)]) {
          if (secret && !vocabulary.includes(secret)) expect(out).not.toContain(secret);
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

// ---- P18, second half: parseIceServers --------------------------------------------------

const URL_RE = /^(stun|turn|turns):/;

/** The Req 7.2 rules, checked on the parser's output. */
function expectValid(servers: RTCIceServer[]): void {
  for (const server of servers) {
    expect(Object.keys(server).every((k) => ['urls', 'username', 'credential'].includes(k))).toBe(true);
    const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.length).toBeLessThanOrEqual(10);
    for (const url of urls) {
      expect(typeof url).toBe('string');
      expect(url.length).toBeLessThanOrEqual(256);
      expect(url).toMatch(URL_RE);
    }
    for (const field of ['username', 'credential'] as const) {
      if (field in server) {
        expect(typeof server[field]).toBe('string');
        expect((server[field] as string).length).toBeLessThanOrEqual(512);
      }
    }
  }
}

const goodUrl = fc
  .tuple(fc.constantFrom('stun:', 'turn:', 'turns:'), fc.domain(), fc.integer({ min: 1, max: 65535 }), fc.constantFrom('', '?transport=udp', '?transport=tcp'))
  .map(([scheme, host, port, query]) => `${scheme}${host}:${port}${query}`);
const goodServer = fc.record(
  {
    urls: fc.oneof(goodUrl, fc.array(goodUrl, { minLength: 1, maxLength: 10 })),
    username: fc.string({ maxLength: 512 }),
    credential: fc.string({ maxLength: 512 }),
    credentialType: fc.constant('password'),
  },
  { requiredKeys: ['urls'] },
);
// One bad field is enough to reject the whole list.
const badServer = fc.oneof(
  fc.constant(null),
  fc.string(),
  fc.record({ urls: fc.constantFrom('http://evil.example', 'stun', '', 'javascript:alert(1)') }),
  fc.record({ urls: fc.constant([]) }),
  fc.record({ urls: fc.array(goodUrl, { minLength: 11, maxLength: 12 }) }),
  fc.record({ urls: goodUrl.map((u) => u + 'x'.repeat(260)) }),
  fc.record({ urls: goodUrl, username: fc.integer() }),
  fc.record({ urls: goodUrl, credential: fc.string({ minLength: 513, maxLength: 600 }) }),
  fc.record({ username: fc.string() }),
);

const seen = { valid: 0, rejected: 0 };
afterAll(() => {
  // Non-vacuity: both outcomes happen.
  expect(seen.valid).toBeGreaterThan(0);
  expect(seen.rejected).toBeGreaterThan(0);
});

describe('P18 parseIceServers is total and strict (second half)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('never throws for any JSON, and returns undefined or servers that satisfy Req 7.2', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fc.assert(
      fc.property(fc.oneof(fc.json(), fc.jsonValue().map((v) => JSON.stringify(v)), fc.string()), (json) => {
        const out = parseIceServers(json);
        if (out === undefined) return;
        expectValid(out);
      }),
      { numRuns: 1000 },
    );
  });

  it('keeps valid servers, dropping fields other than urls, username and credential', () => {
    fc.assert(
      fc.property(fc.array(goodServer, { maxLength: 5 }), (servers) => {
        const out = parseIceServers(JSON.stringify(servers));
        seen.valid++;
        expect(out).toEqual(servers.map(({ credentialType: _drop, ...keep }) => keep));
        expectValid(out!);
      }),
    );
  });

  it('rejects the whole list, with one warning, when any entry is invalid', () => {
    fc.assert(
      fc.property(fc.array(goodServer, { maxLength: 3 }), badServer, fc.nat(), (good, bad, at) => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const list: unknown[] = [...good];
        list.splice(at % (good.length + 1), 0, bad);
        expect(parseIceServers(JSON.stringify(list))).toBeUndefined();
        expect(warn).toHaveBeenCalledTimes(1);
        warn.mockRestore();
        seen.rejected++;
      }),
    );
  });

  it('is quiet for an unset value, and warns once for JSON that is not a list', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(parseIceServers(undefined)).toBeUndefined();
    expect(parseIceServers('')).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
    expect(parseIceServers('{"urls":"stun:a.example:3478"}')).toBeUndefined();
    expect(parseIceServers('not json')).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('validates already-parsed values the same way (relay-issued servers)', () => {
    expect(validateIceServers([{ urls: 'turn:t.example:3478', username: 'u', credential: 'c', extra: 1 }])).toEqual([
      { urls: 'turn:t.example:3478', username: 'u', credential: 'c' },
    ]);
    expect(validateIceServers('stun:a')).toBeUndefined();
    expect(validateIceServers(undefined)).toBeUndefined();
  });
});
