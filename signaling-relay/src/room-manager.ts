import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  type IceServerConfig,
  type PairingState,
  type PeerRole,
  type ServerToClient,
  type SignalErrorCode,
} from 'tetherkit-core/signal';
import { decideJoin } from './pairing';

export interface Peer {
  readonly id: string;
  /** Rate-limit key of the connection (see client-ip.ts). */
  readonly ip: string;
  role: PeerRole | null;
  /** Internal id of the room this socket is in (not the pairing code, which can change). */
  roomId: string | null;
  send(message: ServerToClient): void;
  close(code: number, reason: string): void;
}

/** Retired codes kept per room so the host hears about a photographed old QR (D7). */
export const MAX_RETIRED_CODES = 8;

interface Room {
  /** Internal id; stays the same when the pairing code changes. */
  id: string;
  /** Current pairing code (shown on the host, `room=` in the QR). */
  code: string;
  /** Codes replaced by a reopen, newest last. They still map to this room but never admit. */
  retiredCodes: string[];
  app: string;
  /** SHA-256 of the host key (the desktop's resume credential). */
  hostKeyHash: Buffer;
  pairing: { state: 'open'; tokenHash: Buffer } | { state: 'claimed'; resumeHash: Buffer };
  host: Peer | null;
  controller: Peer | null;
  /** Inactivity deadline (refreshed by room operations, forwarded messages and keepalives). */
  expiresAt: number;
  /** When the host socket dropped; the room is kept for `hostGraceMs` so a reload can resume it. */
  hostGoneAt: number | null;
}

export interface RoomManagerOptions {
  ttlMs?: number;
  hostGraceMs?: number;
  maxRooms?: number;
  now?: () => number;
}

type Failure = { ok: false; code: SignalErrorCode; message: string };

export type RoomResult =
  | {
      ok: true;
      roomId: string;
      hostKey: string;
      /** Present only when minted for this reply (a new room). A resumed host keeps its own copy. */
      token?: string;
      app: string;
      resumed: boolean;
      pairing: PairingState;
      controllerPresent: boolean;
    }
  | Failure;

/** `claimed` is true when this join consumed the pairing window. */
export type JoinResult = { ok: true; claimed: boolean } | Failure;

export type ReopenResult = { ok: true; roomId: string; token: string } | Failure;

export interface JoinCredentials {
  /** Pairing token from the QR code. */
  token?: string;
  /** Resume secret this phone got when it claimed the room. */
  resume?: string;
  /** Relay-issued TURN servers for this room, sent with `joined` (controller-reliability Req 8). */
  iceServers?: IceServerConfig[];
}

const NOT_FOUND = 'Room not found or expired.';
const REFUSAL_MESSAGES: Partial<Record<SignalErrorCode, string>> = {
  ROOM_NOT_FOUND: NOT_FOUND,
  BAD_TOKEN: 'Invalid room token.',
  ROOM_CLAIMED: 'This room is already paired with another phone.',
};

function hashSecret(secret: string): Buffer {
  return createHash('sha256').update(secret).digest();
}

/** 144 random bits, base64url (24 characters). */
function newSecret(): string {
  return randomBytes(18).toString('base64url');
}

function secretMatches(hash: Buffer, secret: string): boolean {
  if (typeof secret !== 'string' || secret.length === 0 || secret.length > 128) return false;
  return timingSafeEqual(hashSecret(secret), hash);
}

/**
 * In-memory room registry: one host and at most one paired phone per room.
 * Pairing is single-use: the first join of a pairing window claims the room, and from then on
 * only that phone's resume secret admits anyone, until the host reopens pairing.
 * No sensor data is stored; rooms expire after 15 minutes of inactivity.
 */
export class RoomManager {
  /** Rooms by internal id. */
  private readonly rooms = new Map<string, Room>();
  /** Current and retired pairing codes → room. */
  private readonly codes = new Map<string, Room>();
  private readonly ttlMs: number;
  private readonly hostGraceMs: number;
  private readonly maxRooms: number;
  private readonly now: () => number;

  constructor(options: RoomManagerOptions = {}) {
    this.ttlMs = options.ttlMs ?? 15 * 60_000;
    this.hostGraceMs = options.hostGraceMs ?? 30_000;
    this.maxRooms = options.maxRooms ?? 200;
    this.now = options.now ?? Date.now;
  }

  get size(): number {
    return this.rooms.size;
  }

  /** True when `code` is a room's current pairing code (not retired, not unknown). */
  isCurrentCode(code: string): boolean {
    return this.codes.get(code)?.code === code;
  }

  registerHost(peer: Peer, app: string, resume?: { roomId: string; hostKey: string }): RoomResult {
    this.leave(peer);
    const existing = resume ? this.codes.get(resume.roomId) : undefined;
    // A host resumes only with the room's current code (never a retired one) and its host key.
    if (resume && existing && existing.code === resume.roomId && secretMatches(existing.hostKeyHash, resume.hostKey)) {
      if (existing.host && existing.host !== peer) {
        const old = existing.host;
        old.roomId = null;
        old.send({ t: 'error', code: 'REPLACED', message: 'This room was reopened in another tab.' });
        old.close(4001, 'replaced');
      }
      existing.host = peer;
      existing.hostGoneAt = null;
      peer.role = 'host';
      peer.roomId = existing.id;
      this.touch(existing);
      return {
        ok: true,
        roomId: existing.code,
        hostKey: resume.hostKey,
        app: existing.app,
        resumed: true,
        pairing: existing.pairing.state,
        controllerPresent: existing.controller !== null,
      };
    }

    if (this.rooms.size >= this.maxRooms) this.sweep();
    if (this.rooms.size >= this.maxRooms) {
      return { ok: false, code: 'TOO_MANY_ROOMS', message: 'The relay is at capacity. Try again in a minute.' };
    }
    const code = this.newCode();
    const token = newSecret();
    const hostKey = newSecret();
    const room: Room = {
      id: randomUUID(),
      code,
      retiredCodes: [],
      app,
      hostKeyHash: hashSecret(hostKey),
      pairing: { state: 'open', tokenHash: hashSecret(token) },
      host: peer,
      controller: null,
      expiresAt: this.now() + this.ttlMs,
      hostGoneAt: null,
    };
    this.rooms.set(room.id, room);
    this.codes.set(code, room);
    peer.role = 'host';
    peer.roomId = room.id;
    return { ok: true, roomId: code, hostKey, token, app, resumed: false, pairing: 'open', controllerPresent: false };
  }

  /** Tells both peers of the sender's room to (re)negotiate. */
  announceReady(peer: Peer): void {
    const room = peer.roomId ? this.rooms.get(peer.roomId) : undefined;
    if (!room?.host || !room.controller) return;
    room.host.send({ t: 'peer_ready' });
    room.controller.send({ t: 'peer_ready' });
  }

  get ttlSeconds(): number {
    return this.ttlMs / 1000;
  }

  /** A phone joins by pairing code. See `decideJoin` for the rules. */
  joinRoom(peer: Peer, code: string, credentials: JoinCredentials = {}): JoinResult {
    const room = this.codes.get(code);
    const current = room !== undefined && room.code === code;
    const decision = decideJoin({
      code: room === undefined ? 'unknown' : current ? 'current' : 'retired',
      pairing: room?.pairing.state ?? null,
      resume:
        credentials.resume === undefined
          ? 'absent'
          : room?.pairing.state === 'claimed' && secretMatches(room.pairing.resumeHash, credentials.resume)
            ? 'matches'
            : 'wrong',
      token:
        credentials.token === undefined
          ? 'absent'
          : room?.pairing.state === 'open' && secretMatches(room.pairing.tokenHash, credentials.token)
            ? 'matches'
            : 'wrong',
    });

    if (decision.kind === 'refuse') {
      // A failed join leaves the peer wherever it already was. The host learns only the reason.
      if (decision.notifyHost) room?.host?.send({ t: 'pairing_refused', reason: decision.notifyHost });
      return { ok: false, code: decision.code, message: REFUSAL_MESSAGES[decision.code] ?? NOT_FOUND };
    }
    if (!room) return { ok: false, code: 'ROOM_NOT_FOUND', message: NOT_FOUND }; // unreachable: unknown codes are refused

    this.leave(peer);
    let resume: string | undefined;
    if (decision.kind === 'claim') {
      resume = newSecret();
      room.pairing = { state: 'claimed', resumeHash: hashSecret(resume) };
    }
    if (room.controller && room.controller !== peer) {
      // The same phone reconnecting (a reload, a new socket): drop its stale socket.
      const old = room.controller;
      old.roomId = null;
      old.send({ t: 'error', code: 'REPLACED', message: 'This phone reconnected from another tab.' });
      old.close(4001, 'replaced');
      room.controller = null;
    }

    room.controller = peer;
    peer.role = 'controller';
    peer.roomId = room.id;
    this.touch(room);
    peer.send({
      t: 'joined',
      roomId: room.code,
      app: room.app,
      ...(resume ? { resume } : {}),
      ...(credentials.iceServers ? { iceServers: credentials.iceServers } : {}),
    });
    if (resume) room.host?.send({ t: 'pairing_claimed' });
    if (room.host) {
      room.host.send({ t: 'peer_ready' });
      peer.send({ t: 'peer_ready' });
    } else {
      peer.send({ t: 'peer_left', role: 'host' });
    }
    return { ok: true, claimed: resume !== undefined };
  }

  /**
   * "Pair a different phone" (host only): unpairs the current phone, retires the code and
   * opens a new pairing window with a new code and token.
   */
  reopenPairing(peer: Peer): ReopenResult {
    const room = peer.roomId ? this.rooms.get(peer.roomId) : undefined;
    if (!room || room.host !== peer) {
      return { ok: false, code: 'NOT_IN_ROOM', message: 'Only the host can reopen pairing.' };
    }
    if (room.controller) {
      const old = room.controller;
      room.controller = null;
      old.roomId = null;
      old.send({ t: 'error', code: 'UNPAIRED', message: 'The desktop paired a different phone.' });
      old.close(4002, 'unpaired');
      peer.send({ t: 'peer_left', role: 'controller' });
    }
    room.retiredCodes.push(room.code);
    while (room.retiredCodes.length > MAX_RETIRED_CODES) this.codes.delete(room.retiredCodes.shift()!);
    room.code = this.newCode();
    this.codes.set(room.code, room);
    const token = newSecret();
    room.pairing = { state: 'open', tokenHash: hashSecret(token) };
    this.touch(room);
    return { ok: true, roomId: room.code, token };
  }

  /** Sends a message to the other peer in the sender's room. */
  forward(peer: Peer, message: ServerToClient): boolean {
    const room = peer.roomId ? this.rooms.get(peer.roomId) : undefined;
    if (!room) return false;
    const other = peer.role === 'host' ? room.controller : room.host;
    this.touch(room);
    if (!other) return false;
    other.send(message);
    return true;
  }

  /**
   * A signaling keepalive from a connected client counts as room activity: on a P2P link the
   * keepalives are the only traffic the relay sees, and a paired room must not expire mid-talk.
   * Abandoned rooms still go through the host grace period.
   */
  keepAlive(peer: Peer): void {
    const room = peer.roomId ? this.rooms.get(peer.roomId) : undefined;
    if (room) this.touch(room);
  }

  leave(peer: Peer): void {
    const room = peer.roomId ? this.rooms.get(peer.roomId) : undefined;
    peer.roomId = null;
    if (!room) return;
    if (room.host === peer) {
      room.host = null;
      room.hostGoneAt = this.now();
      room.controller?.send({ t: 'peer_left', role: 'host' });
    } else if (room.controller === peer) {
      room.controller = null;
      room.host?.send({ t: 'peer_left', role: 'controller' });
    }
  }

  /** Removes expired rooms. Returns how many were removed. */
  sweep(): number {
    const t = this.now();
    let removed = 0;
    for (const [id, room] of this.rooms) {
      const idle = t > room.expiresAt;
      const abandoned = room.host === null && room.hostGoneAt !== null && t - room.hostGoneAt > this.hostGraceMs;
      if (!idle && !abandoned) continue;
      for (const peer of [room.host, room.controller]) {
        if (!peer) continue;
        peer.roomId = null;
        peer.send({ t: 'error', code: 'ROOM_EXPIRED', message: 'Room expired.' });
        peer.close(4000, 'room-expired');
      }
      this.rooms.delete(id);
      for (const code of [room.code, ...room.retiredCodes]) this.codes.delete(code);
      removed++;
    }
    return removed;
  }

  private touch(room: Room): void {
    room.expiresAt = this.now() + this.ttlMs;
  }

  /** A random code that is not any room's current or retired code. */
  private newCode(): string {
    for (;;) {
      let code = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i++) code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
      if (!this.codes.has(code)) return code;
    }
  }
}
