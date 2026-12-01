/** Public STUN only; add TURN servers through `iceServers` for strict networks. */
export const DEFAULT_ICE_SERVERS: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];

/** WebRTC must open within this window before we fall back to the WebSocket relay. */
export const DEFAULT_P2P_TIMEOUT_MS = 4000;

export const DEFAULT_SIGNALING_PATH = '/tether-signal';

/**
 * Explicit URL wins; otherwise use the same origin (the Vite dev server proxies
 * `/tether-signal` to the local relay, so phones only need to trust one cert).
 */
export function resolveSignalingUrl(explicit?: string | null): string {
  if (explicit) return explicit;
  if (typeof location === 'undefined') return `ws://localhost:8787${DEFAULT_SIGNALING_PATH}`;
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${scheme}://${location.host}${DEFAULT_SIGNALING_PATH}`;
}

/** Controller page served by the same app at `/control`. */
export function defaultControllerUrl(origin?: string | null): string {
  const base = origin || (typeof location === 'undefined' ? '' : location.origin);
  return `${base.replace(/\/$/, '')}/control`;
}

export function buildJoinUrl(controllerUrl: string, roomId: string, token: string): string {
  const url = new URL(controllerUrl, typeof location === 'undefined' ? 'https://localhost' : location.href);
  url.searchParams.set('room', roomId);
  url.searchParams.set('token', token);
  return url.toString();
}

export function buildEmulatorUrl(controllerUrl: string, channelId: string): string {
  const url = new URL(controllerUrl, typeof location === 'undefined' ? 'https://localhost' : location.href);
  url.searchParams.set('emu', channelId);
  return url.toString();
}

const ICE_URL = /^(stun|turn|turns):/;
const MAX_URLS = 10;
const MAX_URL_LENGTH = 256;
const MAX_SECRET_LENGTH = 512;

function validServer(entry: unknown): RTCIceServer | null {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return null;
  const { urls, username, credential } = entry as Record<string, unknown>;
  const list = typeof urls === 'string' ? [urls] : Array.isArray(urls) ? urls : null;
  if (!list || list.length === 0 || list.length > MAX_URLS) return null;
  if (!list.every((url) => typeof url === 'string' && url.length <= MAX_URL_LENGTH && ICE_URL.test(url))) return null;
  const server: RTCIceServer = { urls: typeof urls === 'string' ? urls : [...(list as string[])] };
  for (const [key, value] of [
    ['username', username],
    ['credential', credential],
  ] as const) {
    if (value === undefined) continue;
    if (typeof value !== 'string' || value.length > MAX_SECRET_LENGTH) return null;
    server[key] = value;
  }
  return server;
}

/**
 * Validates a list of RTCIceServer (controller-reliability Req 7.2): each entry needs `urls` (a
 * string, or 1–10 strings of at most 256 characters, all `stun:`, `turn:` or `turns:`) and may
 * have `username` and `credential` strings of at most 512 characters; other fields are dropped.
 * Any invalid entry rejects the whole list with one warning. Never throws.
 */
export function validateIceServers(value: unknown): RTCIceServer[] | undefined {
  return value === undefined || value === null ? undefined : strictIceServers(value);
}

function strictIceServers(value: unknown): RTCIceServer[] | undefined {
  try {
    if (Array.isArray(value)) {
      const servers = value.map(validServer);
      if (servers.every((server): server is RTCIceServer => server !== null)) return servers;
    }
  } catch {
    /* fall through */
  }
  console.warn('[tetherkit] Ignoring invalid ICE server config; using the defaults');
  return undefined;
}

/** Parses a JSON array of RTCIceServer (e.g. `VITE_ICE_SERVERS`). Unset -> undefined, quietly. */
export function parseIceServers(json?: string | null): RTCIceServer[] | undefined {
  if (!json) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    console.warn('[tetherkit] Ignoring invalid ICE server config; using the defaults');
    return undefined;
  }
  return strictIceServers(parsed);
}

/** True when a phone could not reach this host name (QR would be useless). */
export function isLoopbackHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '::1' || hostname === '[::1]' || hostname.startsWith('127.');
}
