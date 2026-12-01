import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import {
  RELAY_FRAME_MAX_CHARS,
  isValidRoomCode,
  type IceServerConfig,
  type ServerToClient,
  type SignalErrorCode,
} from 'tetherkit-core/signal';
import { clientIp, rateLimitKey } from './client-ip';
import type { RelayConfig } from './config';
import { SlidingWindowLimiter, TokenBucket } from './rate-limiter';
import { RoomManager, type Peer } from './room-manager';
import { TurnMinter, type IceServerMinter } from './turn';

const SIGNALS_PER_MIN = 300; // SDP + ICE forwarding, per connection
const MAX_SIGNAL_CHARS = 12 * 1024;
const MAX_SECRET_CHARS = 128;

/** A credential field: a non-empty string of at most 128 characters, else ignored. */
function secretField(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_SECRET_CHARS ? value : undefined;
}

export interface Relay {
  /** Starts listening (port 0 = a random free port) and the timers. Resolves to the bound port. */
  listen(port?: number): Promise<number>;
  /** Closes every connection, stops the timers and the server. */
  close(): Promise<void>;
  readonly rooms: RoomManager;
}

interface Connection {
  ws: WebSocket;
  peer: Peer;
  alive: boolean;
  bucket: TokenBucket;
  signals: SlidingWindowLimiter;
  lastRateError: number;
}

type Fail = (code: SignalErrorCode, message: string) => void;

/**
 * Builds the relay without side effects: nothing listens, no timer runs and no signal
 * handler is installed until `listen()`. `server.ts` is the production entry point.
 */
export interface RelayDeps {
  /** Overrides the TURN minter built from `config.turn` (tests); null turns TURN off. */
  turn?: IceServerMinter | null;
}

export function createRelay(config: RelayConfig, deps: RelayDeps = {}): Relay {
  const rooms = new RoomManager({ ttlMs: config.roomTtlMs, maxRooms: config.maxRooms });
  const turn: IceServerMinter | null = deps.turn !== undefined ? deps.turn : config.turn ? new TurnMinter(config.turn) : null;
  const connectionLimiter = new SlidingWindowLimiter(config.connectionsPerMin, 60_000);
  const roomOpLimiter = new SlidingWindowLimiter(config.roomOpsPerMin, 60_000);
  const connections = new Set<Connection>();
  let timers: NodeJS.Timeout[] = [];

  const server = createServer((req, res) => {
    if (req.url === '/healthz') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ ok: true, rooms: rooms.size, connections: connections.size }));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(`TetherKit signaling relay. Connect with WebSocket at ${config.signalPath}\n`);
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

  server.on('upgrade', (req, socket, head) => {
    const { pathname } = new URL(req.url ?? '/', 'http://relay.local');
    if (pathname !== config.signalPath && pathname !== '/') return reject(socket, 404, 'Not Found');
    const origin = req.headers.origin;
    if (config.allowedOrigins.length > 0 && (!origin || !config.allowedOrigins.includes(origin))) {
      return reject(socket, 403, 'Forbidden');
    }
    const ip = rateLimitKey(clientIp(req.headers, req.socket.remoteAddress, config.clientIp));
    if (!connectionLimiter.hit(ip)) return reject(socket, 429, 'Too Many Requests');
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, ip));
  });

  function onConnection(ws: WebSocket, ip: string): void {
    const peer: Peer = {
      id: randomUUID(),
      ip,
      role: null,
      roomId: null,
      send: (message: ServerToClient) => {
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
      },
      close: (code, reason) => ws.close(code, reason),
    };
    const conn: Connection = {
      ws,
      peer,
      alive: true,
      // 60 Hz sensor relay + control traffic fits comfortably; bursts allowed.
      bucket: new TokenBucket(120, 240),
      signals: new SlidingWindowLimiter(SIGNALS_PER_MIN, 60_000),
      lastRateError: 0,
    };
    connections.add(conn);

    const fail: Fail = (code, message) => peer.send({ t: 'error', code, message });

    ws.on('pong', () => {
      conn.alive = true;
    });
    ws.on('message', (data: RawData, isBinary: boolean) => {
      if (!conn.bucket.take()) {
        const now = Date.now();
        if (now - conn.lastRateError > 1000) {
          conn.lastRateError = now;
          fail('RATE_LIMITED', 'Too many messages.');
        }
        return;
      }
      if (isBinary) return fail('BAD_MESSAGE', 'Binary frames are not supported.');
      handleMessage(conn, data.toString(), fail);
    });
    ws.on('close', () => {
      rooms.leave(peer);
      connections.delete(conn);
    });
    ws.on('error', () => {
      /* close follows */
    });
  }

  function handleMessage(conn: Connection, text: string, fail: Fail): void {
    const { peer } = conn;
    let msg: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('not an object');
      msg = parsed as Record<string, unknown>;
    } catch {
      return fail('BAD_MESSAGE', 'Messages must be JSON objects.');
    }

    switch (msg.t) {
      case 'ping':
        rooms.keepAlive(peer);
        peer.send({ t: 'pong' });
        return;

      case 'register_host': {
        if (!roomOpLimiter.hit(peer.ip)) return fail('RATE_LIMITED', 'Too many room requests. Wait a minute.');
        const app = typeof msg.app === 'string' && /^[\w.-]{1,64}$/.test(msg.app) ? msg.app : 'app';
        const resume =
          typeof msg.resume === 'object' && msg.resume !== null ? (msg.resume as Record<string, unknown>) : undefined;
        const hostKey = secretField(resume?.hostKey);
        const validResume = resume && isValidRoomCode(resume.roomId) && hostKey ? { roomId: resume.roomId, hostKey } : undefined;
        const result = rooms.registerHost(peer, app, validResume);
        if (!result.ok) return fail(result.code, result.message);
        const created = (iceServers: IceServerConfig[] | null) => {
          if (!connections.has(conn)) return; // the host left while the credentials were minted
          peer.send({
            t: 'room_created',
            roomId: result.roomId,
            hostKey: result.hostKey,
            ...(result.token ? { token: result.token } : {}),
            app: result.app,
            resumed: result.resumed,
            ttlSec: rooms.ttlSeconds,
            pairing: result.pairing,
            ...(iceServers ? { iceServers } : {}),
          });
          if (result.controllerPresent) rooms.announceReady(peer);
        };
        // Short-lived TURN credentials for this room (Req 8); at most 2 s, then none.
        if (!turn) created(null);
        else void turn.mintIceServers(result.roomId).then(created, () => created(null));
        return;
      }

      case 'join_room': {
        if (!roomOpLimiter.hit(peer.ip)) return fail('RATE_LIMITED', 'Too many room requests. Wait a minute.');
        if (!isValidRoomCode(msg.roomId)) return fail('ROOM_NOT_FOUND', 'Invalid room code.');
        const token = secretField(msg.token);
        const resume = secretField(msg.resume);
        // A token that is sent but malformed must not count as "no token" (that would claim by code).
        const badToken = msg.token !== undefined && token === undefined;
        const roomId = msg.roomId;
        const join = (iceServers: IceServerConfig[] | null) => {
          if (!connections.has(conn)) return; // the phone left while the credentials were minted
          const result = rooms.joinRoom(peer, roomId, {
            ...(token || badToken ? { token: token ?? '' } : {}),
            ...(resume ? { resume } : {}),
            ...(iceServers ? { iceServers } : {}),
          });
          if (!result.ok) fail(result.code, result.message);
        };
        // The host's registration usually minted this room's servers already. When that set went
        // stale (a phone rejoining late in a long session), mint again, but only for a live code:
        // a guessed code must not cost a call to the TURN provider. The join itself decides later.
        const cached = turn?.cached(roomId) ?? null;
        if (!turn || cached || !rooms.isCurrentCode(roomId)) join(cached);
        else void turn.mintIceServers(roomId).then(join, () => join(null));
        return;
      }

      case 'reopen_pairing': {
        if (!roomOpLimiter.hit(peer.ip)) return fail('RATE_LIMITED', 'Too many room requests. Wait a minute.');
        const result = rooms.reopenPairing(peer);
        if (!result.ok) return fail(result.code, result.message);
        peer.send({ t: 'pairing_opened', roomId: result.roomId, token: result.token });
        // The new code gets its own servers before the next phone scans it.
        if (turn) void turn.mintIceServers(result.roomId).catch(() => undefined);
        return;
      }

      case 'signal_offer':
      case 'signal_answer':
      case 'signal_ice': {
        if (!peer.roomId) return fail('NOT_IN_ROOM', 'Join a room first.');
        if (!conn.signals.hit(peer.id)) return fail('RATE_LIMITED', 'Too many signaling messages.');
        if (text.length > MAX_SIGNAL_CHARS) return fail('PAYLOAD_TOO_LARGE', 'Signal payload too large.');
        rooms.forward(peer, { t: msg.t, data: msg.data });
        return;
      }

      case 'use_relay': {
        if (!peer.roomId) return fail('NOT_IN_ROOM', 'Join a room first.');
        const reason = typeof msg.reason === 'string' ? msg.reason.slice(0, 64) : undefined;
        rooms.forward(peer, reason ? { t: 'use_relay', reason } : { t: 'use_relay' });
        return;
      }

      case 'relay_frame': {
        if (!peer.roomId) return fail('NOT_IN_ROOM', 'Join a room first.');
        if (msg.ch !== 'sensor' && msg.ch !== 'control') return fail('BAD_MESSAGE', 'Unknown channel.');
        if (typeof msg.d !== 'string') return fail('BAD_MESSAGE', 'Frame payload must be a string.');
        if (msg.d.length > RELAY_FRAME_MAX_CHARS) return fail('PAYLOAD_TOO_LARGE', 'Relay frames are limited to 4 KB.');
        rooms.forward(peer, { t: 'relay_frame', ch: msg.ch, d: msg.d });
        return;
      }

      default:
        return fail('BAD_MESSAGE', 'Unknown message type.');
    }
  }

  function startTimers(): void {
    const heartbeat = setInterval(() => {
      for (const conn of connections) {
        if (!conn.alive) {
          conn.ws.terminate();
          continue;
        }
        conn.alive = false;
        conn.ws.ping();
      }
    }, 30_000);
    const sweeper = setInterval(() => {
      rooms.sweep();
      connectionLimiter.prune();
      roomOpLimiter.prune();
    }, 15_000);
    timers = [heartbeat, sweeper];
  }

  return {
    rooms,
    listen(port = 0) {
      return new Promise<number>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, () => {
          server.off('error', reject);
          startTimers();
          resolve((server.address() as AddressInfo).port);
        });
      });
    },
    close() {
      for (const timer of timers) clearInterval(timer);
      timers = [];
      for (const conn of connections) conn.ws.close(1001, 'server-shutdown');
      return new Promise<void>((resolve) => {
        wss.close();
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
  };
}

function reject(socket: Duplex, status: number, text: string): void {
  socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}
