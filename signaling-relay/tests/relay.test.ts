/**
 * The relay over real sockets on a random port: health check, origin check, size caps,
 * the claim → refuse → reopen flow, and the per-IP connection limit against spoofed headers
 * in every client IP mode (pairing-security Req 11).
 */
import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { IceServerConfig, ServerToClient } from 'tetherkit-core/signal';
import { loadConfig } from '../src/config';
import { createRelay, type Relay } from '../src/relay';
import type { IceServerMinter } from '../src/turn';

let relay: Relay | null = null;
const sockets: WebSocket[] = [];

afterEach(async () => {
  for (const ws of sockets.splice(0)) ws.terminate();
  await relay?.close();
  relay = null;
});

async function start(env: Record<string, string> = {}): Promise<number> {
  relay = createRelay(loadConfig(env));
  return relay.listen(0);
}

/** A connected client that records every message the relay sends it. */
class Client {
  readonly inbox: ServerToClient[] = [];
  private waiters: { match: (m: ServerToClient) => boolean; resolve: (m: ServerToClient) => void }[] = [];
  closeCode: number | null = null;

  private constructor(readonly ws: WebSocket) {
    ws.on('message', (data) => {
      const message = JSON.parse(data.toString()) as ServerToClient;
      this.inbox.push(message);
      this.waiters = this.waiters.filter((w) => (w.match(message) ? (w.resolve(message), false) : true));
    });
    ws.on('close', (code) => {
      this.closeCode = code;
    });
  }

  static open(port: number, headers: Record<string, string> = {}): Promise<Client> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/tether-signal`, { headers });
      sockets.push(ws);
      ws.once('open', () => resolve(new Client(ws)));
      ws.once('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
      ws.once('error', reject);
    });
  }

  send(message: Record<string, unknown>): void {
    this.ws.send(JSON.stringify(message));
  }

  next<T extends ServerToClient['t']>(t: T, timeoutMs = 2000): Promise<Extract<ServerToClient, { t: T }>> {
    const seen = this.inbox.find((m) => m.t === t);
    if (seen) {
      this.inbox.splice(this.inbox.indexOf(seen), 1);
      return Promise.resolve(seen as Extract<ServerToClient, { t: T }>);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no ${t} within ${timeoutMs} ms`)), timeoutMs);
      this.waiters.push({
        match: (m) => m.t === t,
        resolve: (m) => {
          clearTimeout(timer);
          this.inbox.splice(this.inbox.indexOf(m), 1);
          resolve(m as Extract<ServerToClient, { t: T }>);
        },
      });
    });
  }

  async error(): Promise<string> {
    return (await this.next('error')).code;
  }
}

/** Opens a WebSocket upgrade and returns the HTTP status: 101 on success. */
function upgradeStatus(port: number, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/tether-signal`, { headers });
    sockets.push(ws);
    ws.once('open', () => resolve(101));
    ws.once('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
    ws.once('error', () => resolve(0));
  });
}

async function pairedRoom(port: number) {
  const host = await Client.open(port);
  host.send({ t: 'register_host', app: 'deck' });
  const created = await host.next('room_created');
  const phone = await Client.open(port);
  phone.send({ t: 'join_room', roomId: created.roomId, token: created.token });
  const joined = await phone.next('joined');
  await host.next('pairing_claimed');
  await host.next('peer_ready');
  await phone.next('peer_ready');
  return { host, phone, created, joined };
}

describe('relay over sockets', () => {
  it('answers /healthz', async () => {
    const port = await start();
    const res = await fetch(`http://127.0.0.1:${port}/healthz`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, rooms: 0, connections: 0 });
  });

  it('accepts only the allowed origins when ALLOWED_ORIGINS is set', async () => {
    const port = await start({ ALLOWED_ORIGINS: 'https://deck.example' });
    expect(await upgradeStatus(port, {})).toBe(403);
    expect(await upgradeStatus(port, { Origin: 'https://evil.example' })).toBe(403);
    expect(await upgradeStatus(port, { Origin: 'https://deck.example' })).toBe(101);
  });

  it('forwards relay frames up to 4096 characters and refuses larger ones', async () => {
    const port = await start();
    const { host, phone } = await pairedRoom(port);
    phone.send({ t: 'relay_frame', ch: 'sensor', d: 'x'.repeat(4096) });
    expect((await host.next('relay_frame')).d).toHaveLength(4096);
    phone.send({ t: 'relay_frame', ch: 'sensor', d: 'x'.repeat(4097) });
    expect(await phone.error()).toBe('PAYLOAD_TOO_LARGE');
  });

  it('refuses signaling messages over 12 KB', async () => {
    const port = await start();
    const { phone } = await pairedRoom(port);
    phone.send({ t: 'signal_answer', data: 'x'.repeat(13 * 1024) });
    expect(await phone.error()).toBe('PAYLOAD_TOO_LARGE');
  });

  it('claim → refuse → reopen, end to end over the wire', async () => {
    const port = await start();
    const { host, phone, created, joined } = await pairedRoom(port);
    expect(created).toMatchObject({ pairing: 'open', resumed: false });
    expect(created.hostKey).not.toBe(created.token);
    expect(joined.resume).toMatch(/^[\w-]{24}$/);

    const intruder = await Client.open(port);
    intruder.send({ t: 'join_room', roomId: created.roomId, token: created.token });
    expect(await intruder.error()).toBe('ROOM_CLAIMED');
    expect(await host.next('pairing_refused')).toEqual({ t: 'pairing_refused', reason: 'claimed' });

    // Only the host may reopen.
    phone.send({ t: 'reopen_pairing' });
    expect(await phone.error()).toBe('NOT_IN_ROOM');

    host.send({ t: 'reopen_pairing' });
    const opened = await host.next('pairing_opened');
    expect(opened.roomId).not.toBe(created.roomId);
    expect(await phone.error()).toBe('UNPAIRED');
    await expect.poll(() => phone.closeCode).toBe(4002);

    const stale = await Client.open(port);
    stale.send({ t: 'join_room', roomId: created.roomId, token: created.token, resume: joined.resume });
    expect(await stale.error()).toBe('ROOM_NOT_FOUND');
    expect(await host.next('pairing_refused')).toEqual({ t: 'pairing_refused', reason: 'retired_code' });

    const next = await Client.open(port);
    next.send({ t: 'join_room', roomId: opened.roomId, token: opened.token });
    expect((await next.next('joined')).resume).toMatch(/^[\w-]{24}$/);
  });

  it('signaling keepalives keep a paired room alive; without them it expires', async () => {
    const port = await start({ ROOM_TTL_MIN: '0.005' }); // 300 ms
    const { host, phone } = await pairedRoom(port);
    for (let i = 0; i < 6; i++) {
      await new Promise((r) => setTimeout(r, 100));
      host.send({ t: 'ping' });
      phone.send({ t: 'ping' });
      await host.next('pong');
      await phone.next('pong');
    }
    relay!.rooms.sweep();
    expect(relay!.rooms.size).toBe(1);
    expect(phone.inbox.filter((m) => m.t === 'error')).toEqual([]);

    await new Promise((r) => setTimeout(r, 400));
    relay!.rooms.sweep();
    expect(relay!.rooms.size).toBe(0);
    expect(await phone.error()).toBe('ROOM_EXPIRED');
  });

  it('a reloaded host resumes with its host key and keeps the pairing state', async () => {
    const port = await start();
    const { host, created } = await pairedRoom(port);
    host.ws.close();
    const reloaded = await Client.open(port);
    reloaded.send({ t: 'register_host', app: 'deck', resume: { roomId: created.roomId, hostKey: created.hostKey } });
    expect(await reloaded.next('room_created')).toMatchObject({ roomId: created.roomId, resumed: true, pairing: 'claimed' });

    const impostor = await Client.open(port);
    impostor.send({ t: 'register_host', app: 'deck', resume: { roomId: created.roomId, hostKey: created.token } });
    expect(await impostor.next('room_created')).toMatchObject({ resumed: false });
  });
});

describe('per-IP connection limit against spoofed headers (40 connections, limit 30)', () => {
  const REAL_CLIENT = '198.51.100.7';
  const randomIp = () => `${[...randomBytes(4)].join('.')}`;
  /** Headers a client can forge, randomised on every connection. */
  const spoofed = () => ({ 'X-Forwarded-For': randomIp(), 'X-Real-IP': randomIp(), 'Fly-Client-IP': randomIp() });

  const modes: { source: string; headers: () => Record<string, string> }[] = [
    // Direct: every header is forged; the socket address (127.0.0.1) is the key.
    { source: 'socket', headers: spoofed },
    // Behind Railway: the edge sets X-Real-IP; the client forges the others.
    { source: 'x-real-ip', headers: () => ({ ...spoofed(), 'X-Real-IP': REAL_CLIENT }) },
    // Behind an appending proxy (1 hop): the client forges the left of X-Forwarded-For.
    {
      source: 'x-forwarded-for',
      headers: () => ({ ...spoofed(), 'X-Forwarded-For': `${randomIp()}, ${randomIp()}, ${REAL_CLIENT}` }),
    },
    // Behind Fly: the proxy sets Fly-Client-IP; the client forges the others.
    { source: 'fly-client-ip', headers: () => ({ ...spoofed(), 'Fly-Client-IP': REAL_CLIENT }) },
  ];

  for (const mode of modes) {
    it(`CLIENT_IP_SOURCE=${mode.source}: connections 31–40 get HTTP 429`, async () => {
      const port = await start({ CLIENT_IP_SOURCE: mode.source, RATE_CONNECTIONS_PER_MIN: '30' });
      const statuses: number[] = [];
      for (let i = 0; i < 40; i++) statuses.push(await upgradeStatus(port, mode.headers()));
      expect(statuses.slice(0, 30)).toEqual(Array(30).fill(101));
      expect(statuses.slice(30)).toEqual(Array(10).fill(429));
    });
  }
});

describe('relay-issued ICE servers (controller-reliability Req 8)', () => {
  const TURN: IceServerConfig[] = [{ urls: 'turn:turn.example.com:3478?transport=udp', username: '1700003600:room', credential: 'c' }];

  function fakeMinter(result: IceServerConfig[] | null) {
    const minted: string[] = [];
    const store = new Map<string, IceServerConfig[]>();
    const minter: IceServerMinter = {
      async mintIceServers(roomId) {
        minted.push(roomId);
        if (result) store.set(roomId, result);
        return result;
      },
      cached: (roomId) => store.get(roomId) ?? null,
    };
    return { minter, minted };
  }

  async function startWith(minter: IceServerMinter | null): Promise<number> {
    relay = createRelay(loadConfig({}), { turn: minter });
    return relay.listen(0);
  }

  it('sends the minted servers with room_created and with joined', async () => {
    const { minter } = fakeMinter(TURN);
    const port = await startWith(minter);
    const host = await Client.open(port);
    host.send({ t: 'register_host', app: 'deck' });
    const created = await host.next('room_created');
    expect(created.iceServers).toEqual(TURN);
    const phone = await Client.open(port);
    phone.send({ t: 'join_room', roomId: created.roomId, token: created.token });
    expect((await phone.next('joined')).iceServers).toEqual(TURN);
    await host.next('peer_ready');
  });

  it('mints for the new code when pairing reopens, so the next phone gets servers too', async () => {
    const { minter, minted } = fakeMinter(TURN);
    const port = await startWith(minter);
    const host = await Client.open(port);
    host.send({ t: 'register_host', app: 'deck' });
    const created = await host.next('room_created');
    host.send({ t: 'reopen_pairing' });
    const opened = await host.next('pairing_opened');
    expect(minted).toEqual([created.roomId, opened.roomId]);
    const phone = await Client.open(port);
    phone.send({ t: 'join_room', roomId: opened.roomId, token: opened.token });
    expect((await phone.next('joined')).iceServers).toEqual(TURN);
  });

  it('sends no iceServers when minting fails, and pairing works as before', async () => {
    const { minter } = fakeMinter(null);
    const port = await startWith(minter);
    const host = await Client.open(port);
    host.send({ t: 'register_host', app: 'deck' });
    const created = await host.next('room_created');
    expect(created).not.toHaveProperty('iceServers');
    const phone = await Client.open(port);
    phone.send({ t: 'join_room', roomId: created.roomId, token: created.token });
    expect(await phone.next('joined')).not.toHaveProperty('iceServers');
    await host.next('peer_ready');
  });

  it('mints again for a join after the cached set went stale, but never for an unknown code', async () => {
    const minted: string[] = [];
    let stale = false;
    const minter: IceServerMinter = {
      async mintIceServers(roomId) {
        minted.push(roomId);
        return TURN;
      },
      cached: () => (stale ? null : TURN),
    };
    const port = await startWith(minter);
    const host = await Client.open(port);
    host.send({ t: 'register_host', app: 'deck' });
    const created = await host.next('room_created');
    stale = true; // the phone joins more than TTL - 5 min after the host registered
    const phone = await Client.open(port);
    phone.send({ t: 'join_room', roomId: created.roomId, token: created.token });
    expect((await phone.next('joined')).iceServers).toEqual(TURN);
    expect(minted).toEqual([created.roomId, created.roomId]);
    const stranger = await Client.open(port);
    stranger.send({ t: 'join_room', roomId: 'ZZZZ22' });
    expect(await stranger.error()).toBe('ROOM_NOT_FOUND');
    expect(minted).toHaveLength(2);
  });

  it('sends no iceServers without a TURN provider', async () => {
    const port = await start();
    const host = await Client.open(port);
    host.send({ t: 'register_host', app: 'deck' });
    expect(await host.next('room_created')).not.toHaveProperty('iceServers');
  });
});
