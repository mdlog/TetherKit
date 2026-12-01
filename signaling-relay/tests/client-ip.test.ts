import type { IncomingHttpHeaders } from 'node:http';
import { describe, expect, it } from 'vitest';
import { clientIp, rateLimitKey, type ClientIpConfig } from '../src/client-ip';

const SOCKET = '10.0.0.7';
const socket: ClientIpConfig = { source: 'socket', trustedHops: 1 };
const realIp: ClientIpConfig = { source: 'x-real-ip', trustedHops: 1 };
const fly: ClientIpConfig = { source: 'fly-client-ip', trustedHops: 1 };
const xff = (trustedHops: number): ClientIpConfig => ({ source: 'x-forwarded-for', trustedHops });

const spoofed: IncomingHttpHeaders = {
  'x-forwarded-for': '1.1.1.1',
  'x-real-ip': '2.2.2.2',
  'fly-client-ip': '3.3.3.3',
};

describe('clientIp', () => {
  it('socket mode never reads headers', () => {
    expect(clientIp(spoofed, SOCKET, socket)).toBe(SOCKET);
  });

  it('socket mode falls back to "unknown" without a socket address', () => {
    expect(clientIp({}, undefined, socket)).toBe('unknown');
  });

  it('x-real-ip mode reads only X-Real-IP', () => {
    expect(clientIp(spoofed, SOCKET, realIp)).toBe('2.2.2.2');
    expect(clientIp({ 'x-real-ip': '2001:db8::1' }, SOCKET, realIp)).toBe('2001:db8::1');
  });

  it('fly-client-ip mode reads only Fly-Client-IP', () => {
    expect(clientIp(spoofed, SOCKET, fly)).toBe('3.3.3.3');
  });

  it('single-value modes fall back to the socket on a missing, listed or invalid value', () => {
    expect(clientIp({}, SOCKET, realIp)).toBe(SOCKET);
    expect(clientIp({ 'x-real-ip': '2.2.2.2, 4.4.4.4' }, SOCKET, realIp)).toBe(SOCKET);
    expect(clientIp({ 'x-real-ip': 'not-an-ip' }, SOCKET, realIp)).toBe(SOCKET);
    expect(clientIp({ 'fly-client-ip': '' }, SOCKET, fly)).toBe(SOCKET);
    expect(clientIp({ 'fly-client-ip': ['3.3.3.3', '4.4.4.4'] as unknown as string }, SOCKET, fly)).toBe(SOCKET);
  });

  it('x-forwarded-for mode reads from the right by the hop count', () => {
    const headers = { 'x-forwarded-for': '9.9.9.9, 8.8.8.8, 7.7.7.7' };
    expect(clientIp(headers, SOCKET, xff(1))).toBe('7.7.7.7');
    expect(clientIp(headers, SOCKET, xff(2))).toBe('8.8.8.8');
    expect(clientIp(headers, SOCKET, xff(3))).toBe('9.9.9.9');
  });

  it('x-forwarded-for mode ignores a client-written leftmost entry', () => {
    expect(clientIp({ 'x-forwarded-for': '6.6.6.6, 203.0.113.9' }, SOCKET, xff(1))).toBe('203.0.113.9');
  });

  it('x-forwarded-for mode falls back to the socket with too few entries or an invalid entry', () => {
    expect(clientIp({ 'x-forwarded-for': '7.7.7.7' }, SOCKET, xff(2))).toBe(SOCKET);
    expect(clientIp({}, SOCKET, xff(1))).toBe(SOCKET);
    expect(clientIp({ 'x-forwarded-for': '1.1.1.1, garbage' }, SOCKET, xff(1))).toBe(SOCKET);
  });

  it('x-forwarded-for mode drops empty entries', () => {
    expect(clientIp({ 'x-forwarded-for': '7.7.7.7, , ,' }, SOCKET, xff(1))).toBe('7.7.7.7');
  });

  it('x-forwarded-for mode reads repeated headers in order', () => {
    const headers = { 'x-forwarded-for': ['1.1.1.1', '7.7.7.7'] as unknown as string };
    expect(clientIp(headers, SOCKET, xff(1))).toBe('7.7.7.7');
  });

  it('header modes ignore the other forwarding headers', () => {
    expect(clientIp({ 'x-forwarded-for': '1.1.1.1', 'fly-client-ip': '3.3.3.3' }, SOCKET, realIp)).toBe(SOCKET);
    expect(clientIp({ 'x-real-ip': '2.2.2.2', 'x-forwarded-for': '1.1.1.1' }, SOCKET, fly)).toBe(SOCKET);
  });
});

describe('rateLimitKey', () => {
  it('keeps IPv4 as is', () => {
    expect(rateLimitKey('203.0.113.9')).toBe('203.0.113.9');
  });

  it('maps IPv4-mapped IPv6 to IPv4', () => {
    expect(rateLimitKey('::ffff:203.0.113.9')).toBe('203.0.113.9');
    expect(rateLimitKey('::FFFF:cb00:7109')).toBe('203.0.113.9');
  });

  it('keys IPv6 by its /64 prefix', () => {
    expect(rateLimitKey('2001:db8:1:2:3:4:5:6')).toBe('2001:db8:1:2::/64');
    expect(rateLimitKey('2001:db8:1:2::ffff')).toBe('2001:db8:1:2::/64');
    expect(rateLimitKey('2001:DB8:0001:0002:aaaa::1')).toBe('2001:db8:1:2::/64');
    expect(rateLimitKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(rateLimitKey('::1')).toBe('0:0:0:0::/64');
    expect(rateLimitKey('fe80::1%eth0')).toBe('fe80:0:0:0::/64');
    expect(rateLimitKey('64:ff9b::192.0.2.33')).toBe('64:ff9b:0:0::/64');
  });

  it('two addresses in one /64 share a key; different /64s do not', () => {
    expect(rateLimitKey('2001:db8:1:2::a')).toBe(rateLimitKey('2001:db8:1:2:ffff:ffff:ffff:ffff'));
    expect(rateLimitKey('2001:db8:1:2::a')).not.toBe(rateLimitKey('2001:db8:1:3::a'));
  });

  it('returns anything that is not an IP unchanged', () => {
    expect(rateLimitKey('unknown')).toBe('unknown');
  });
});
