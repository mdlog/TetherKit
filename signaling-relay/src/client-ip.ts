import type { IncomingHttpHeaders } from 'node:http';
import { isIP } from 'node:net';

/**
 * Where the relay reads a connection's client address from. Exactly one source is trusted;
 * every other forwarding header is ignored, because clients can send any header they like.
 * - `socket`: the TCP peer address (the relay is reached directly). The default.
 * - `x-real-ip`: the header Railway's edge sets.
 * - `x-forwarded-for`: read from the RIGHT by `trustedHops` (proxies append to it, and
 *   whatever a client writes there ends up further left).
 * - `fly-client-ip`: the header Fly's proxy sets.
 */
export type ClientIpSource = 'socket' | 'x-real-ip' | 'x-forwarded-for' | 'fly-client-ip';
export const CLIENT_IP_SOURCES: readonly ClientIpSource[] = ['socket', 'x-real-ip', 'x-forwarded-for', 'fly-client-ip'];

export interface ClientIpConfig {
  source: ClientIpSource;
  /** Proxies in front of the relay that append to X-Forwarded-For (1–10). */
  trustedHops: number;
}

/** The client address from the one configured source; the socket address on any doubt. */
export function clientIp(
  headers: IncomingHttpHeaders,
  socketAddress: string | undefined,
  config: ClientIpConfig,
): string {
  const fallback = socketAddress ?? 'unknown';
  switch (config.source) {
    case 'socket':
      return fallback;
    case 'x-real-ip':
      return singleIp(headers['x-real-ip']) ?? fallback;
    case 'fly-client-ip':
      return singleIp(headers['fly-client-ip']) ?? fallback;
    case 'x-forwarded-for': {
      const raw = headers['x-forwarded-for'];
      // Node joins repeated X-Forwarded-For headers with ", "; join an array the same way.
      const joined = Array.isArray(raw) ? raw.join(',') : (raw ?? '');
      const entries = joined
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean);
      if (entries.length < config.trustedHops) return fallback;
      const entry = entries[entries.length - config.trustedHops]!;
      return isIP(entry) ? entry : fallback;
    }
  }
}

function singleIp(value: string | string[] | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return isIP(trimmed) ? trimmed : null;
}

/** Rate-limit key: IPv4 as is, IPv4-mapped IPv6 as its IPv4, other IPv6 as its /64 prefix. */
export function rateLimitKey(ip: string): string {
  const family = isIP(ip);
  if (family === 4) return ip;
  if (family !== 6) return ip;
  const groups = expandIPv6(ip);
  if (!groups) return ip;
  const mapped = groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff;
  if (mapped) {
    const a = groups[6]!;
    const b = groups[7]!;
    return `${a >> 8}.${a & 0xff}.${b >> 8}.${b & 0xff}`;
  }
  return `${groups
    .slice(0, 4)
    .map((g) => g.toString(16))
    .join(':')}::/64`;
}

/** The 8 16-bit groups of an IPv6 address (zone id dropped, embedded IPv4 converted). */
function expandIPv6(ip: string): number[] | null {
  let address = ip.split('%')[0]!;
  const lastColon = address.lastIndexOf(':');
  const tail = address.slice(lastColon + 1);
  if (tail.includes('.')) {
    const octets = tail.split('.').map(Number);
    if (octets.length !== 4) return null;
    const [a, b, c, d] = octets as [number, number, number, number];
    address = `${address.slice(0, lastColon + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = address.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = 8 - head.length - rest.length;
  if (halves.length === 1 ? head.length !== 8 : fill < 1) return null;
  const parts = [...head, ...Array<string>(halves.length === 2 ? fill : 0).fill('0'), ...rest];
  const groups = parts.map((part) => parseInt(part, 16));
  return groups.length === 8 && groups.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff) ? groups : null;
}
