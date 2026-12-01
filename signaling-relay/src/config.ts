import { CLIENT_IP_SOURCES, type ClientIpConfig, type ClientIpSource } from './client-ip';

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
  /** Problems worth logging at startup that don't stop the relay. */
  warnings: string[];
}

/** A configuration the relay must not start with. The message says what to set instead. */
export class ConfigError extends Error {
  override name = 'ConfigError';
}

const SOURCE_HELP =
  'Set CLIENT_IP_SOURCE to x-real-ip on Railway, fly-client-ip on Fly, x-forwarded-for (with TRUSTED_PROXY_HOPS) behind another proxy, or leave it unset to use the socket address.';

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
    warnings,
  };
}
