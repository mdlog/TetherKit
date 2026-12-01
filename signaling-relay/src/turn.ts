/**
 * Short-lived TURN credentials minted by the relay (controller-reliability Req 8, decision D3).
 * The provider secret stays in the relay's environment: browsers only ever get credentials that
 * expire. Failures return null, so pairing works as before with STUN only (Req 8.4).
 */
import { createHmac } from 'node:crypto';
import { iceServerList, type IceServerConfig } from 'tetherkit-core/signal';

export type TurnProvider = 'cloudflare' | 'coturn';

export interface TurnConfig {
  provider: TurnProvider;
  /** Credential lifetime, 60 s to 24 h. */
  ttlSec: number;
  /** Cloudflare Realtime TURN key id and its API token. */
  keyId?: string;
  apiToken?: string;
  /** coturn with `use-auth-secret`: the server URLs and the shared secret. */
  urls?: string[];
  sharedSecret?: string;
}

export interface TurnMinterOptions {
  fetch?: typeof fetch;
  now?: () => number;
  /** Where failures are reported. Lines never contain a secret. */
  log?: (line: string) => void;
  timeoutMs?: number;
}

/** What the relay needs: the servers for a room, minting them if needed, or only what is cached. */
export interface IceServerMinter {
  mintIceServers(roomId: string): Promise<IceServerConfig[] | null>;
  cached(roomId: string): IceServerConfig[] | null;
}

const DEFAULT_TIMEOUT_MS = 2000;
const REFRESH_MARGIN_MS = 5 * 60_000;
const MAX_CACHED_ROOMS = 1000;

/** Browsers time out on port-53 TURN/STUN URLs (Cloudflare's guidance), so those are dropped. */
function withoutPort53(servers: IceServerConfig[]): IceServerConfig[] {
  const kept: IceServerConfig[] = [];
  for (const server of servers) {
    const urls = (Array.isArray(server.urls) ? server.urls : [server.urls]).filter((url) => !/:53(\?|$)/.test(url));
    if (urls.length === 0) continue;
    kept.push({ ...server, urls: Array.isArray(server.urls) ? urls : urls[0]! });
  }
  return kept;
}

export class TurnMinter implements IceServerMinter {
  private readonly cache = new Map<string, { servers: IceServerConfig[]; refreshAt: number }>();
  private readonly pending = new Map<string, Promise<IceServerConfig[] | null>>();
  private readonly fetch: typeof fetch;
  private readonly now: () => number;
  private readonly log: (line: string) => void;
  private readonly timeoutMs: number;

  constructor(
    private readonly config: TurnConfig,
    options: TurnMinterOptions = {},
  ) {
    this.fetch = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.now = options.now ?? Date.now;
    this.log = options.log ?? ((line) => console.warn(line));
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  /** The room's servers while they are fresh (until 5 minutes before they expire), else null. */
  cached(roomId: string): IceServerConfig[] | null {
    const entry = this.cache.get(roomId);
    if (!entry) return null;
    if (this.now() < entry.refreshAt) return entry.servers;
    this.cache.delete(roomId);
    return null;
  }

  mintIceServers(roomId: string): Promise<IceServerConfig[] | null> {
    const hit = this.cached(roomId);
    if (hit) return Promise.resolve(hit);
    const inFlight = this.pending.get(roomId);
    if (inFlight) return inFlight;
    const startedAt = this.now();
    const ttlMs = this.config.ttlSec * 1000;
    const minting = this.mint(roomId).then((servers) => {
      this.pending.delete(roomId);
      if (servers) {
        this.sweep();
        this.cache.set(roomId, { servers, refreshAt: startedAt + ttlMs - Math.min(REFRESH_MARGIN_MS, ttlMs / 2) });
      }
      return servers;
    });
    this.pending.set(roomId, minting);
    return minting;
  }

  private sweep(): void {
    const now = this.now();
    for (const [roomId, entry] of this.cache) if (now >= entry.refreshAt) this.cache.delete(roomId);
    while (this.cache.size >= MAX_CACHED_ROOMS) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }

  private async mint(roomId: string): Promise<IceServerConfig[] | null> {
    return this.config.provider === 'cloudflare' ? this.fromCloudflare() : this.fromCoturn(roomId);
  }

  /** coturn `use-auth-secret` (TURN REST API): username "<expiry>:<room>", HMAC-SHA1 credential. */
  private fromCoturn(roomId: string): IceServerConfig[] | null {
    const { urls, sharedSecret, ttlSec } = this.config;
    if (!urls?.length || !sharedSecret) return null;
    const username = `${Math.floor(this.now() / 1000) + ttlSec}:${roomId}`;
    const credential = createHmac('sha1', sharedSecret).update(username).digest('base64');
    const servers = withoutPort53([{ urls: [...urls], username, credential }]);
    return servers.length ? servers : null;
  }

  private async fromCloudflare(): Promise<IceServerConfig[] | null> {
    const { keyId, apiToken, ttlSec } = this.config;
    if (!keyId || !apiToken) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`,
        {
          method: 'POST',
          headers: { authorization: `Bearer ${apiToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ ttl: ttlSec }),
          signal: controller.signal,
        },
      );
      if (!response.ok) {
        this.log(`[relay] TURN: Cloudflare answered ${response.status}; sending no TURN servers`);
        return null;
      }
      const body = (await response.json()) as { iceServers?: unknown } | null;
      const raw = body?.iceServers;
      // generate-ice-servers returns a list; the older endpoint returned one object.
      const list = iceServerList(Array.isArray(raw) ? raw : raw ? [raw] : null);
      if (!list) {
        this.log('[relay] TURN: Cloudflare sent an invalid ICE server list; sending no TURN servers');
        return null;
      }
      const servers = withoutPort53(list);
      return servers.length ? servers : null;
    } catch (error) {
      this.log(
        controller.signal.aborted
          ? `[relay] TURN: Cloudflare timed out after ${this.timeoutMs} ms; sending no TURN servers`
          : `[relay] TURN: request failed (${error instanceof Error ? error.name : 'error'}); sending no TURN servers`,
      );
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}
