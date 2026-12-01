import { CLIENT_IP_SOURCES, type ClientIpConfig, type ClientIpSource } from './client-ip';
import type { TurnConfig } from './turn';

/** Everything the relay reads from the environment. `loadConfig` is pure, so it is testable. */
export interface RelayConfig {
  port: number;
  signalPath: string;
  /** Empty = any Origin is accepted. */
  allowedOrigins: string[];
  maxRooms: number;
  roomTtlMs: number;
  connectionsPerMin: number;
  roomOpsPerMin: number;
  clientIp: ClientIpConfig;
  /** TURN provider for short-lived credentials, or null (STUN only). */
  turn: TurnConfig | null;
  /** Problems worth logging at startup that don't stop the relay. */
  warnings: string[];
}

/** A configuration the relay must not start with. The message says what to set instead. */
export class ConfigError extends Error {
  override name = 'ConfigError';
}

const SOURCE_HELP =
  'Set CLIENT_IP_SOURCE to x-real-ip on Railway, fly-client-ip on Fly, x-forwarded-for (with TRUSTED_PROXY_HOPS) behind another proxy, or leave it unset to use the socket address.';

const DEFAULT_TURN_TTL_SEC = 3600;

/**
 * TURN settings (controller-reliability Req 8). A missing or wrong variable turns TURN off with
 * a warning instead of stopping the relay: pairing works without TURN. Warnings never contain
 * a secret or a URL (a URL could carry credentials).
 */
function loadTurn(env: Record<string, string | undefined>, warnings: string[]): TurnConfig | null {
  const provider = env.TURN_PROVIDER?.trim();
  if (!provider) return null;
  let ttlSec = DEFAULT_TURN_TTL_SEC;
  if (env.TURN_TTL_SEC !== undefined) {
    const raw = env.TURN_TTL_SEC.trim();
    const value = /^\d+$/.test(raw) ? Number(raw) : NaN;
    if (value >= 60 && value <= 86_400) ttlSec = value;
    else warnings.push(`TURN_TTL_SEC must be a whole number of seconds from 60 to 86400; using ${DEFAULT_TURN_TTL_SEC}.`);
  }
  if (provider === 'cloudflare') {
    const keyId = env.TURN_KEY_ID?.trim();
    const apiToken = env.TURN_KEY_API_TOKEN?.trim();
    if (keyId && apiToken) return { provider, ttlSec, keyId, apiToken };
    warnings.push('TURN_PROVIDER=cloudflare needs TURN_KEY_ID and TURN_KEY_API_TOKEN. TURN is off.');
    return null;
  }
  if (provider === 'coturn') {
    const urls = (env.TURN_URLS ?? '')
      .split(',')
      .map((url) => url.trim())
      .filter(Boolean);
    const sharedSecret = env.TURN_SHARED_SECRET?.trim();
    if (urls.length > 0 && urls.length <= 10 && urls.every((url) => /^(stun|turn|turns):[^\s@]{1,250}$/.test(url)) && sharedSecret) {
      return { provider, ttlSec, urls, sharedSecret };
    }
    warnings.push(
      'TURN_PROVIDER=coturn needs TURN_URLS (1-10 comma-separated turn:, turns: or stun: URLs, no credentials in them) and TURN_SHARED_SECRET. TURN is off.',
    );
    return null;
  }
  warnings.push('TURN_PROVIDER must be cloudflare or coturn. TURN is off.');
  return null;
}

export function loadConfig(env: Record<string, string | undefined>): RelayConfig {
  const warnings: string[] = [];

  const sourceRaw = env.CLIENT_IP_SOURCE;
  let source: ClientIpSource = 'socket';
  if (sourceRaw !== undefined) {
    if (!(CLIENT_IP_SOURCES as readonly string[]).includes(sourceRaw)) {
      throw new ConfigError(`CLIENT_IP_SOURCE=${JSON.stringify(sourceRaw)} is not valid. ${SOURCE_HELP}`);
    }
    source = sourceRaw as ClientIpSource;
  }

  let trustedHops = 1;
  if (env.TRUSTED_PROXY_HOPS !== undefined) {
    const value = env.TRUSTED_PROXY_HOPS.trim();
    trustedHops = /^\d+$/.test(value) ? Number(value) : NaN;
    if (!(trustedHops >= 1 && trustedHops <= 10)) {
      throw new ConfigError(
        `TRUSTED_PROXY_HOPS=${JSON.stringify(env.TRUSTED_PROXY_HOPS)} is not valid. Use the number of proxies in front of the relay that append to X-Forwarded-For (1-10).`,
      );
    }
  }

  if (env.TRUST_PROXY !== undefined && env.TRUST_PROXY !== '') {
    if (sourceRaw === undefined) {
      throw new ConfigError(`TRUST_PROXY was removed because it trusted headers clients can forge. ${SOURCE_HELP}`);
    }
    warnings.push(`TRUST_PROXY is ignored because CLIENT_IP_SOURCE is set. Remove TRUST_PROXY.`);
  }

  if (source === 'socket') {
    const onRailway = Boolean(env.RAILWAY_ENVIRONMENT_NAME || env.RAILWAY_ENVIRONMENT || env.RAILWAY_SERVICE_ID);
    if (onRailway) {
      warnings.push(
        'Running on Railway with CLIENT_IP_SOURCE=socket: every client shares the proxy address, so the per-IP limits apply to all clients together. Set CLIENT_IP_SOURCE=x-real-ip.',
      );
    }
    if (env.FLY_APP_NAME) {
      warnings.push(
        'Running on Fly with CLIENT_IP_SOURCE=socket: every client shares the proxy address, so the per-IP limits apply to all clients together. Set CLIENT_IP_SOURCE=fly-client-ip.',
      );
    }
  }

  return {
    port: Number(env.PORT ?? 8787),
    signalPath: env.SIGNAL_PATH ?? '/tether-signal',
    allowedOrigins: (env.ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
    maxRooms: Number(env.MAX_ROOMS ?? 200),
    roomTtlMs: Number(env.ROOM_TTL_MIN ?? 15) * 60_000,
    connectionsPerMin: Number(env.RATE_CONNECTIONS_PER_MIN ?? 30),
    roomOpsPerMin: Number(env.RATE_ROOM_OPS_PER_MIN ?? 30),
    clientIp: { source, trustedHops },
    turn: loadTurn(env, warnings),
    warnings,
  };
}
