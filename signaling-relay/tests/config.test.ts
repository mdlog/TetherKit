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
