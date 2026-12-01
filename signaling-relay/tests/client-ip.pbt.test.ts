/**
 * P15 (tether-protocol design): the client address used for rate limits can't be forged.
 * For any client-controlled prefix followed by `n` proxy-appended addresses, x-forwarded-for
 * with n trusted hops derives the first appended address; x-real-ip and fly-client-ip derive
 * their own header whatever else is sent; socket mode derives the socket address. The result
 * is always a valid IP.
 */
import fc from 'fast-check';
import { isIP } from 'node:net';
import { describe, expect, it } from 'vitest';
import { clientIp } from '../src/client-ip';

const ip = fc.oneof(fc.ipV4(), fc.ipV6());
/** Anything a client might write into a header: garbage, valid IPs, empty entries, commas. */
const junk = fc.oneof(
  fc.string({ maxLength: 30 }),
  ip,
  fc.constantFrom('', ' ', ',', ', ,', 'unknown', '127.0.0.1', '::1', '10.0.0.1, 192.168.1.1'),
);
const prefix = fc.array(junk, { maxLength: 6 });
const optionalJunk = fc.option(junk, { nil: undefined });
const RUNS = { numRuns: 1000 };

describe('P15 client IP', () => {
  it('x-forwarded-for with n hops derives the first proxy-appended address', () => {
    fc.assert(
      fc.property(
        prefix,
        fc.array(ip, { minLength: 1, maxLength: 4 }),
        ip,
        fc.boolean(),
        optionalJunk,
        optionalJunk,
        (spoofed, appended, socket, repeated, realIp, fly) => {
          const all = [...spoofed, ...appended];
          // Repeated headers arrive as an array; a single header as one comma-joined string.
          const xff = repeated ? [spoofed.join(','), appended.join(', ')] : all.join(', ');
          const headers = {
            'x-forwarded-for': xff as string,
            ...(realIp !== undefined ? { 'x-real-ip': realIp } : {}),
            ...(fly !== undefined ? { 'fly-client-ip': fly } : {}),
          };
          const derived = clientIp(headers, socket, { source: 'x-forwarded-for', trustedHops: appended.length });
          expect(derived).toBe(appended[0]);
          expect(isIP(derived)).not.toBe(0);
        },
      ),
      RUNS,
    );
  });

  it('x-real-ip and fly-client-ip derive their own header whatever else the client sends', () => {
    fc.assert(
      fc.property(ip, ip, prefix, optionalJunk, (trusted, socket, spoofed, other) => {
        const xff = spoofed.join(', ');
        const viaRealIp = clientIp({ 'x-real-ip': trusted, 'x-forwarded-for': xff, ...(other !== undefined ? { 'fly-client-ip': other } : {}) }, socket, {
          source: 'x-real-ip',
          trustedHops: 1,
        });
        const viaFly = clientIp({ 'fly-client-ip': trusted, 'x-forwarded-for': xff, ...(other !== undefined ? { 'x-real-ip': other } : {}) }, socket, {
          source: 'fly-client-ip',
          trustedHops: 1,
        });
        expect(viaRealIp).toBe(trusted);
        expect(viaFly).toBe(trusted);
      }),
      RUNS,
    );
  });

  it('socket mode always derives the socket address', () => {
    fc.assert(
      fc.property(ip, prefix, optionalJunk, optionalJunk, (socket, spoofed, realIp, fly) => {
        const headers = {
          'x-forwarded-for': spoofed.join(', '),
          ...(realIp !== undefined ? { 'x-real-ip': realIp } : {}),
          ...(fly !== undefined ? { 'fly-client-ip': fly } : {}),
        };
        expect(clientIp(headers, socket, { source: 'socket', trustedHops: 1 })).toBe(socket);
      }),
      RUNS,
    );
  });

  it('every mode returns a valid IP (the socket address on any doubt)', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('socket', 'x-real-ip', 'x-forwarded-for', 'fly-client-ip' as const),
        fc.integer({ min: 1, max: 10 }),
        ip,
        prefix,
        optionalJunk,
        optionalJunk,
        (source, trustedHops, socket, spoofed, realIp, fly) => {
          const headers = {
            'x-forwarded-for': spoofed.join(', '),
            ...(realIp !== undefined ? { 'x-real-ip': realIp } : {}),
            ...(fly !== undefined ? { 'fly-client-ip': fly } : {}),
          };
          expect(isIP(clientIp(headers, socket, { source, trustedHops }))).not.toBe(0);
        },
      ),
      RUNS,
    );
  });
});
