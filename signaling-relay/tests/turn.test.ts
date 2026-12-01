/**
 * Relay-minted TURN credentials (controller-reliability Req 8, decision D3): Cloudflare Realtime
 * TURN and coturn `use-auth-secret`, a per-room cache, a 2 s timeout, the port-53 filter, and no
 * secret in any log line. `fetch` is mocked; nothing leaves the machine.
 */
import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TurnMinter, type TurnConfig } from '../src/turn';
import { clock } from './helpers';

const TOKEN = 'cf-api-token-SECRET';
const SHARED = 'coturn-shared-SECRET';
const CLOUDFLARE: TurnConfig = { provider: 'cloudflare', ttlSec: 3600, keyId: 'key123', apiToken: TOKEN };

const CF_BODY = {
  iceServers: [
    { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:53'] },
    {
      urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turn:turn.cloudflare.com:53?transport=udp', 'turns:turn.cloudflare.com:5349?transport=tcp'],
      username: 'u1',
      credential: 'c1',
    },
  ],
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function minter(config: TurnConfig, fetchImpl: (url: string, init: RequestInit) => Promise<Response>) {
  const logs: string[] = [];
  const time = clock();
  const fetchMock = vi.fn(fetchImpl);
  const m = new TurnMinter(config, { fetch: fetchMock as unknown as typeof fetch, now: time.now, log: (line) => logs.push(line) });
  return { m, fetchMock, logs, time };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('Cloudflare Realtime TURN', () => {
  it('asks Cloudflare with the key, the bearer token and the TTL, and drops port-53 URLs', async () => {
    const { m, fetchMock } = minter(CLOUDFLARE, async () => json(CF_BODY));
    const servers = await m.mintIceServers('ABC234');
    expect(servers).toEqual([
      { urls: ['stun:stun.cloudflare.com:3478'] },
      { urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turns:turn.cloudflare.com:5349?transport=tcp'], username: 'u1', credential: 'c1' },
    ]);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://rtc.live.cloudflare.com/v1/turn/keys/key123/credentials/generate-ice-servers');
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('authorization')).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(String(init.body))).toEqual({ ttl: 3600 });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('accepts the older single-object shape, and drops a server left with no URL', async () => {
    const { m } = minter(CLOUDFLARE, async () =>
      json({ iceServers: { urls: ['turn:turn.cloudflare.com:53?transport=tcp'], username: 'u', credential: 'c' } }),
    );
    expect(await m.mintIceServers('ABC234')).toBeNull();
    const other = minter(CLOUDFLARE, async () => json({ iceServers: { urls: 'turn:turn.cloudflare.com:3478', username: 'u', credential: 'c' } }));
    expect(await other.m.mintIceServers('ABC234')).toEqual([{ urls: 'turn:turn.cloudflare.com:3478', username: 'u', credential: 'c' }]);
  });

  it('caches one set per room until 5 minutes before it expires', async () => {
    const { m, fetchMock, time } = minter(CLOUDFLARE, async () => json(CF_BODY));
    const first = await m.mintIceServers('ABC234');
    expect(await m.mintIceServers('ABC234')).toEqual(first);
    expect(m.cached('ABC234')).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await m.mintIceServers('XYZ789');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    time.advance(3600_000 - 5 * 60_000 - 1);
    await m.mintIceServers('ABC234');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    time.advance(2);
    expect(m.cached('ABC234')).toBeNull();
    await m.mintIceServers('ABC234');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('makes one request when the host and the phone ask at the same time', async () => {
    const { m, fetchMock } = minter(CLOUDFLARE, async () => json(CF_BODY));
    const [a, b] = await Promise.all([m.mintIceServers('ABC234'), m.mintIceServers('ABC234')]);
    expect(a).toEqual(b);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns null on an error status, logging the status but never the token', async () => {
    const { m, logs } = minter(CLOUDFLARE, async () => json({ errors: [{ message: `bad token ${TOKEN}` }] }, 401));
    expect(await m.mintIceServers('ABC234')).toBeNull();
    expect(logs.join('\n')).toContain('401');
    expect(logs.join('\n')).not.toContain(TOKEN);
    expect(m.cached('ABC234')).toBeNull();
  });

  it('returns null when the request fails, logging only the error kind', async () => {
    const { m, logs } = minter(CLOUDFLARE, async () => {
      throw new TypeError(`fetch failed for key123 with ${TOKEN}`);
    });
    expect(await m.mintIceServers('ABC234')).toBeNull();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain('TypeError');
    expect(logs[0]).not.toContain(TOKEN);
  });

  it('gives up after 2 s', async () => {
    vi.useFakeTimers();
    const { m, logs } = minter(
      CLOUDFLARE,
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );
    const pending = m.mintIceServers('ABC234');
    await vi.advanceTimersByTimeAsync(2000);
    expect(await pending).toBeNull();
    expect(logs.join('\n')).toMatch(/timed out/);
  });

  it('rejects a response that breaks the ICE server rules, and retries on the next call', async () => {
    let body: unknown = { iceServers: [{ urls: ['http://evil.example'] }] };
    const { m, fetchMock, logs } = minter(CLOUDFLARE, async () => json(body));
    expect(await m.mintIceServers('ABC234')).toBeNull();
    expect(logs.join('\n')).toMatch(/invalid/);
    body = CF_BODY;
    expect(await m.mintIceServers('ABC234')).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('coturn use-auth-secret', () => {
  const COTURN: TurnConfig = {
    provider: 'coturn',
    ttlSec: 3600,
    urls: ['turn:turn.example.com:3478?transport=udp', 'turn:turn.example.com:53', 'turns:turn.example.com:5349'],
    sharedSecret: SHARED,
  };

  it('computes the TURN REST credential locally: username "<expiry>:<room>", HMAC-SHA1 credential', async () => {
    const { m, fetchMock, time } = minter(COTURN, async () => json({}));
    const expiry = Math.floor(time.now() / 1000) + 3600;
    const username = `${expiry}:ABC234`;
    expect(await m.mintIceServers('ABC234')).toEqual([
      {
        urls: ['turn:turn.example.com:3478?transport=udp', 'turns:turn.example.com:5349'],
        username,
        credential: createHmac('sha1', SHARED).update(username).digest('base64'),
      },
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
