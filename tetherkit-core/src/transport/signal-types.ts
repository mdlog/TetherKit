/**
 * Wire contract between browsers and the `signaling-relay` server.
 *
 * This file is DOM-free on purpose: the relay imports it as a type-only
 * module (`tetherkit-core/signal`) so both sides share one source of truth.
 * Spec: .kiro/specs/tether-protocol/design.md (section "Signaling contract").
 */

export type PeerRole = 'host' | 'controller';
export type LinkChannel = 'sensor' | 'control';

/** Maximum size (characters) of a `relay_frame` payload. */
export const RELAY_FRAME_MAX_CHARS = 4096;
/** Room codes use an unambiguous alphabet (no I, O, 0, 1). */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 6;

/** An RTCIceServer without DOM types (the relay has none). */
export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

const ICE_URL = /^(stun|turn|turns):/;

function iceServer(entry: unknown): IceServerConfig | null {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return null;
  const { urls, username, credential } = entry as Record<string, unknown>;
  const list = typeof urls === 'string' ? [urls] : Array.isArray(urls) ? urls : null;
  if (!list || list.length === 0 || list.length > 10) return null;
  if (!list.every((url) => typeof url === 'string' && url.length <= 256 && ICE_URL.test(url))) return null;
  const server: IceServerConfig = { urls: typeof urls === 'string' ? urls : [...(list as string[])] };
  if (username !== undefined) {
    if (typeof username !== 'string' || username.length > 512) return null;
    server.username = username;
  }
  if (credential !== undefined) {
    if (typeof credential !== 'string' || credential.length > 512) return null;
    server.credential = credential;
  }
  return server;
}

/**
 * The ICE server rules (controller-reliability Req 7.2), shared by the browser and the relay:
 * each entry needs `urls` (a string, or 1–10 strings of at most 256 characters, all `stun:`,
 * `turn:` or `turns:`) and may have `username` and `credential` strings of at most 512
 * characters; other fields are dropped. Any invalid entry makes the whole list null. Never throws.
 */
export function iceServerList(value: unknown): IceServerConfig[] | null {
  try {
    if (!Array.isArray(value)) return null;
    const servers = value.map(iceServer);
    return servers.every((server): server is IceServerConfig => server !== null) ? servers : null;
  } catch {
    return null;
  }
}

export type SignalErrorCode =
  | 'BAD_MESSAGE'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'BAD_TOKEN'
  | 'NOT_IN_ROOM'
  | 'RATE_LIMITED'
  | 'TOO_MANY_ROOMS'
  | 'PAYLOAD_TOO_LARGE'
  | 'ROOM_EXPIRED'
  | 'REPLACED'
  /** The room already has its phone; only that phone's resume secret gets in. */
  | 'ROOM_CLAIMED'
  /** The host chose "Pair a different phone"; this phone was disconnected. */
  | 'UNPAIRED';

/**
 * Pairing is single-use (spec: .kiro/specs/pairing-security).
 * - `open`: the QR token, or the room code alone, lets one phone claim the room.
 * - `claimed`: a phone has paired. Only its resume secret admits anyone, until the
 *   host sends `reopen_pairing`, which issues a new code and token.
 */
export type PairingState = 'open' | 'claimed';
/** Why the relay refused a join, as told to the host (never the device's address). */
export type PairingRefusal = 'claimed' | 'bad_token' | 'retired_code';

/** Messages a browser sends to the relay. */
export type ClientToServer =
  /** `resume.hostKey` is the desktop-only credential from `room_created`; never the QR token. */
  | { t: 'register_host'; app: string; resume?: { roomId: string; hostKey: string } }
  /** `resume` is the secret this phone got in `joined` when it claimed the room. */
  | { t: 'join_room'; roomId: string; token?: string; resume?: string }
  /** Host only: unpair the current phone and open pairing with a new code and token. */
  | { t: 'reopen_pairing' }
  | { t: 'signal_offer'; data: unknown }
  | { t: 'signal_answer'; data: unknown }
  | { t: 'signal_ice'; data: unknown }
  | { t: 'use_relay'; reason?: string }
  | { t: 'relay_frame'; ch: LinkChannel; d: string }
  | { t: 'ping' };

/** Messages the relay sends to a browser. */
export type ServerToClient =
  | {
      t: 'room_created';
      roomId: string;
      hostKey: string;
      /** Only when a token was minted for this message (new room, or a resume while open). */
      token?: string;
      app: string;
      resumed: boolean;
      ttlSec: number;
      pairing: PairingState;
      /** Short-lived TURN servers minted by the relay for this room, when it has a TURN provider. */
      iceServers?: IceServerConfig[];
    }
  /** `resume` is sent only to the phone that just claimed the room. */
  | { t: 'joined'; roomId: string; app: string; resume?: string; iceServers?: IceServerConfig[] }
  | { t: 'pairing_opened'; roomId: string; token: string }
  | { t: 'pairing_claimed' }
  | { t: 'pairing_refused'; reason: PairingRefusal }
  | { t: 'peer_ready' }
  | { t: 'peer_left'; role: PeerRole }
  | { t: 'signal_offer'; data: unknown }
  | { t: 'signal_answer'; data: unknown }
  | { t: 'signal_ice'; data: unknown }
  | { t: 'use_relay'; reason?: string }
  | { t: 'relay_frame'; ch: LinkChannel; d: string }
  | { t: 'pong' }
  | { t: 'error'; code: SignalErrorCode; message: string };

export function isValidRoomCode(code: unknown): code is string {
  if (typeof code !== 'string' || code.length !== ROOM_CODE_LENGTH) return false;
  for (const ch of code) {
    if (!ROOM_CODE_ALPHABET.includes(ch)) return false;
  }
  return true;
}

/** Uppercases and strips separators so "ab12-cd" style input still matches. */
export function normalizeRoomCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, ROOM_CODE_LENGTH);
}
