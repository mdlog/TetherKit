import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config';

describe('loadConfig', () => {
  it('uses the documented defaults', () => {
    const config = loadConfig({});
    expect(config).toMatchObject({
      port: 8787,
      signalPath: '/tether-signal',
      allowedOrigins: [],
      maxRooms: 200,
      roomTtlMs: 15 * 60_000,
      connectionsPerMin: 30,
      roomOpsPerMin: 30,
      clientIp: { source: 'socket', trustedHops: 1 },
    });
    expect(config.warnings).toEqual([]);
  });

  it('reads every client IP source and the hop count', () => {
    for (const source of ['socket', 'x-real-ip', 'x-forwarded-for', 'fly-client-ip'] as const) {
      expect(loadConfig({ CLIENT_IP_SOURCE: source }).clientIp.source).toBe(source);
    }
    expect(loadConfig({ CLIENT_IP_SOURCE: 'x-forwarded-for', TRUSTED_PROXY_HOPS: '3' }).clientIp.trustedHops).toBe(3);
  });

  it('splits and trims ALLOWED_ORIGINS', () => {
    expect(loadConfig({ ALLOWED_ORIGINS: ' https://a.dev, ,https://b.dev ' }).allowedOrigins).toEqual([
      'https://a.dev',
      'https://b.dev',
    ]);
  });

  it.each(['', 'X-Real-IP ', 'xff', 'true', 'forwarded'])('refuses CLIENT_IP_SOURCE=%j', (value) => {
    expect(() => loadConfig({ CLIENT_IP_SOURCE: value })).toThrow(ConfigError);
  });

  it.each(['0', '11', '1.5', 'two', '', '-1'])('refuses TRUSTED_PROXY_HOPS=%j', (value) => {
    expect(() => loadConfig({ TRUSTED_PROXY_HOPS: value })).toThrow(ConfigError);
  });

  it('refuses to start with TRUST_PROXY alone, and says what to set', () => {
    expect(() => loadConfig({ TRUST_PROXY: '1' })).toThrow(/CLIENT_IP_SOURCE/);
    expect(() => loadConfig({ TRUST_PROXY: '1' })).toThrow(ConfigError);
  });

  it('ignores TRUST_PROXY with a warning when CLIENT_IP_SOURCE is set', () => {
    const config = loadConfig({ TRUST_PROXY: '1', CLIENT_IP_SOURCE: 'x-real-ip' });
    expect(config.clientIp.source).toBe('x-real-ip');
    expect(config.warnings.join('\n')).toMatch(/TRUST_PROXY/);
  });

  it('warns when Railway or Fly is detected with the socket source', () => {
    expect(loadConfig({ RAILWAY_ENVIRONMENT_NAME: 'production' }).warnings.join('\n')).toMatch(/x-real-ip/);
    expect(loadConfig({ FLY_APP_NAME: 'relay' }).warnings.join('\n')).toMatch(/fly-client-ip/);
    expect(loadConfig({ RAILWAY_ENVIRONMENT_NAME: 'production', CLIENT_IP_SOURCE: 'x-real-ip' }).warnings).toEqual([]);
  });
});

describe('loadConfig: TURN (controller-reliability Req 8)', () => {
  const SECRET = 'do-not-print-me';

  it('has no TURN provider by default', () => {
    expect(loadConfig({}).turn).toBeNull();
  });

  it('reads Cloudflare Realtime TURN', () => {
    const config = loadConfig({ TURN_PROVIDER: 'cloudflare', TURN_KEY_ID: 'key123', TURN_KEY_API_TOKEN: SECRET });
    expect(config.turn).toEqual({ provider: 'cloudflare', ttlSec: 3600, keyId: 'key123', apiToken: SECRET });
    expect(config.warnings).toEqual([]);
  });

  it('reads coturn, trimming the URL list', () => {
    const config = loadConfig({
      TURN_PROVIDER: 'coturn',
      TURN_URLS: ' turn:t.example:3478?transport=udp , turns:t.example:5349 ',
      TURN_SHARED_SECRET: SECRET,
      TURN_TTL_SEC: '600',
    });
    expect(config.turn).toEqual({ provider: 'coturn', ttlSec: 600, urls: ['turn:t.example:3478?transport=udp', 'turns:t.example:5349'], sharedSecret: SECRET });
  });

  it('turns TURN off with a warning when a variable is missing or wrong, and never prints a secret', () => {
    const cases: Record<string, string | undefined>[] = [
      { TURN_PROVIDER: 'cloudflare', TURN_KEY_ID: 'key123' },
      { TURN_PROVIDER: 'cloudflare', TURN_KEY_API_TOKEN: SECRET },
      { TURN_PROVIDER: 'coturn', TURN_SHARED_SECRET: SECRET },
      { TURN_PROVIDER: 'coturn', TURN_URLS: 'http://t.example', TURN_SHARED_SECRET: SECRET },
      { TURN_PROVIDER: 'twilio', TURN_KEY_API_TOKEN: SECRET },
    ];
    for (const env of cases) {
      const config = loadConfig(env);
      expect(config.turn).toBeNull();
      expect(config.warnings.length).toBe(1);
      expect(config.warnings.join(' ')).toMatch(/TURN/);
      expect(config.warnings.join(' ')).not.toContain(SECRET);
    }
  });

  it('keeps TURN_TTL_SEC between 60 s and 24 h, warning otherwise', () => {
    const base = { TURN_PROVIDER: 'cloudflare', TURN_KEY_ID: 'k', TURN_KEY_API_TOKEN: SECRET };
    for (const ttl of ['59', '86401', 'soon', '1.5']) {
      const config = loadConfig({ ...base, TURN_TTL_SEC: ttl });
      expect(config.turn?.ttlSec).toBe(3600);
      expect(config.warnings.join(' ')).toMatch(/TURN_TTL_SEC/);
    }
    expect(loadConfig({ ...base, TURN_TTL_SEC: '86400' }).turn?.ttlSec).toBe(86400);
  });
});
