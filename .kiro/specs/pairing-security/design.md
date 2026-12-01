# Design Document — pairing-security

## Overview

Pairing becomes a short, single-use window. The first phone to join consumes the pairing code and token, and gets a private resume secret for its own reloads. Every other device is refused until the host chooses "Pair a different phone", which rotates the code and token. The host is told about every refusal, and the QR leaves the projector once a phone is paired.

The relay keys its rate limits on a client address the client can't forge. That address comes from one configured source: the socket, or the one header our actual proxy sets.

The relay is split into testable modules, gets a test suite with properties P12–P15, and CI runs everything, including two Playwright suites.

What doesn't change: the TetherProtocol DataChannel messages, the room TTL (15 min) and host grace period (30 s), the 4 KB relay frame cap, and the in-memory, database-free relay.

## Current behaviour (verified)

| Area | Today | Source |
| --- | --- | --- |
| Join with token | Any valid token replaces the connected controller (`REPLACED`) | `signaling-relay/src/room-manager.ts`, `joinRoom` |
| Join with code only | Admitted whenever the controller slot is empty | same |
| Host resume | `register_host.resume = {roomId, token}`: the **pairing token doubles as the host credential** | `registerHost`, `host.ts` `loadRoom/saveRoom` (`tetherkit:<app>:room`) |
| Phone storage | Nothing is persisted; the URL token is resent on every reconnect | `controller.ts` `connectSignaling` |
| Pairing card | Collapses on any connect, keeps "Show QR" (still valid), and **re-expands the full QR when the link drops** | `PairingCard.tsx` |
| Client IP | With `TRUST_PROXY=1`: `Fly-Client-IP` first, then the **leftmost** `X-Forwarded-For` entry | `server.ts` `clientIp()` |
| Testability | `server.ts` listens, starts timers and installs signal handlers on import, and has no exports | `server.ts` |
| Tests | None for the relay; no CI; the browser checks in `docs/TESTING.md` ran from scripts outside the repo | — |

## Threat model

| Attacker | Wants | Has | Defence in this design |
| --- | --- | --- | --- |
| Audience member | Control the presenter's slides | A photo of the QR or the code from the projector | The code and token are consumed by the presenter's phone (Req 1). The room stays claimed while that phone is away (Req 3). The QR is gone from the projector once a phone is paired (Req 6). The host sees refusals (Req 5) |
| Audience member, faster than the presenter | Win the race in the pairing window | The QR while it is still open | Not preventable by a QR alone. The window is short, the host sees which device paired (the HUD shows the phone's platform), and "Pair a different phone" takes it back. Documented as a residual risk |
| Remote guesser | Guess a code while pairing is open | Internet access | 32⁶ ≈ 1.07 × 10⁹ codes. Room operations are limited to 30/min per IP and IPv6 /64 (Req 8), and the window closes at the first join |
| Rate-limit evader | Open unlimited connections | Forged `X-Forwarded-For`, `Fly-Client-IP` or `X-Real-IP` headers, or a rotating IPv6 /64 | Only the configured source is read. XFF is read from the right by trusted hops. IPv6 is keyed by /64 (Req 8) |
| Network observer | Read secrets in transit | — | Production is `wss://` and `https://` only. Out of scope beyond that |

Out of scope: a compromised host or phone browser, and denial of service beyond the existing limits.

## Pairing state machine (relay, per room)

```mermaid
stateDiagram-v2
  [*] --> Open: register_host (new room)\nmint code + token + host key
  Open --> Claimed: join with token or code only\nmint resume secret → joined{resume}\nhost ← pairing_claimed
  Open --> Open: join with a wrong token → BAD_TOKEN\nhost ← pairing_refused{bad_token}
  Claimed --> Claimed: join with the resume secret → admit (REPLACED to a stale socket)
  Claimed --> Claimed: any other join → ROOM_CLAIMED\nhost ← pairing_refused{claimed}
  Claimed --> Claimed: phone disconnects (the room stays claimed)
  Claimed --> Open: reopen_pairing (host)\nnew code + token, old code retired,\nsecret revoked, phone ← UNPAIRED
  Open --> Open: reopen_pairing (host)\nnew code + token, old code retired
  Open --> [*]: TTL / host grace expired
  Claimed --> [*]: TTL / host grace expired
```

### Join decision table

`joinRoom(peer, code, { token?, resume? })`. This is a pure decision function (`decideJoin`) followed by side effects in `RoomManager`.

| Code lookup | Pairing | Resume secret | Token | Result to device | Notice to host |
| --- | --- | --- | --- | --- | --- |
| unknown | — | — | — | `ROOM_NOT_FOUND` | — |
| retired code of a room | — | — | — | `ROOM_NOT_FOUND` | `pairing_refused{retired_code}` |
| current | claimed | matches | any | admit; `joined` (no new secret) | — (`peer_ready` as today) |
| current | claimed | missing or wrong | any | `ROOM_CLAIMED` | `pairing_refused{claimed}` |
| current | open | ignored | absent | **claim**: `joined{resume}` | `pairing_claimed` |
| current | open | ignored | matches | **claim**: `joined{resume}` | `pairing_claimed` |
| current | open | ignored | wrong | `BAD_TOKEN` | `pairing_refused{bad_token}` |

Other rules:
- A failed join does not remove the peer from a room it is already in. Today `leave(peer)` runs before validation; it moves to the success path.
- A resume secret on an open room is ignored. Secrets are revoked on reopen, and a new room never had one.
- `ROOM_FULL` is no longer sent. A claimed room answers `ROOM_CLAIMED`, and an open room has no controller. The code stays in the union so new clients still understand old relays.

## Data model (relay)

```ts
interface Room {
  code: string;                 // current pairing code = room id (6 chars, ROOM_CODE_ALPHABET)
  retiredCodes: string[];       // newest last, at most 8; still map to this room, never admit
  app: string;
  hostKeyHash: Buffer;          // SHA-256 of the host key
  pairing:
    | { state: 'open'; tokenHash: Buffer }
    | { state: 'claimed'; resumeHash: Buffer };
  host: Peer | null;
  controller: Peer | null;
  expiresAt: number;
  hostGoneAt: number | null;
}
// RoomManager keeps one map: codes: Map<string, Room> (current and retired codes).
```

- Secrets are 18 random bytes (144 bits), base64url, from `crypto.randomBytes`. Hashes use SHA-256 and are compared with `timingSafeEqual` (Req 1.4).
- A new code must not collide with any key in `codes`, current or retired.
- `sweep()` deletes a room's current and retired codes together.
- `reopenPairing(host)`: mint a new code and token. Move the old code into `retiredCodes`; if the list is full, drop and delete the oldest. Set `pairing = open`. If a controller is attached, send it `error{UNPAIRED}` and close it with code 4002. Reply `pairing_opened{roomId, token}`.

## Wire changes (`tetherkit-core/src/transport/signal-types.ts`)

These are specified in the tether-protocol spec first (Req 9.1). They are new or changed signaling messages only.

```ts
export type PairingState = 'open' | 'claimed';
export type PairingRefusal = 'claimed' | 'bad_token' | 'retired_code';

export type SignalErrorCode =
  | /* existing codes */ | 'ROOM_CLAIMED' | 'UNPAIRED';

// Client → server
| { t: 'register_host'; app: string; resume?: { roomId: string; hostKey: string } }   // was { roomId, token }
| { t: 'join_room'; roomId: string; token?: string; resume?: string }                 // + resume
| { t: 'reopen_pairing' }                                                             // new, host only

// Server → client
| { t: 'room_created'; roomId: string; hostKey: string; token?: string; app: string;
    resumed: boolean; ttlSec: number; pairing: PairingState }                         // + hostKey, pairing; token only when minted
| { t: 'joined'; roomId: string; app: string; resume?: string }                       // + resume (on claim only)
| { t: 'pairing_opened'; roomId: string; token: string }                              // new
| { t: 'pairing_claimed' }                                                            // new
| { t: 'pairing_refused'; reason: PairingRefusal }                                    // new
```

- The relay validates every new field like the existing ones: `resume` and `hostKey` must be strings of at most 128 characters, codes go through `isValidRoomCode`, and unknown fields are dropped.
- The browser `SignalingClient` still dispatches parsed objects. Host and controller check the types of every field they use. For example, the controller stores `joined.resume` only if it is a base64url string of at most 64 characters.

### Compatibility (Req 9.4)

Cloudflare Pages and Railway deploy a few minutes apart, and phones may keep an old page open.

| Combination | What happens | Safe? |
| --- | --- | --- |
| New host + old relay | The old relay finds no `resume.token`, so a host reload gets a fresh room | Yes, degraded until the relay deploys |
| New phone + old relay | `resume` is ignored and the token is resent, as before | Same as today |
| Old host + new relay | `resume.token` is not a host key, so a reload creates a fresh room | Yes |
| Old phone + new relay | The token claims the room. The old page ignores `joined.resume`, so after a reload it sends the consumed token and gets `ROOM_CLAIMED`. The old client treats that as non-fatal and shows the relay's message | Yes: no second device is ever admitted |

## Host side (`tetherkit-core/src/host.ts`)

- **Storage** (`tetherkit:<app>:room`): `{ roomId, hostKey, token? }`. `token` is kept only while pairing is open, so the QR survives a reload. It is removed on `pairing_claimed`.
- **`HostState` additions**:
  - `pairing: PairingState | null`
  - `refusals: { count: number; lastAt: number | null; lastReason: PairingRefusal | null }`
  - `joinUrl` is `null` while claimed.
- **Handlers**:
  - `room_created`: save the room, set `pairing`, and set `joinUrl` only if pairing is open and a token is known.
  - `pairing_claimed`: set `pairing: 'claimed'`, `joinUrl: null`, and drop the token from storage.
  - `pairing_opened`: save the new code and token, set `pairing: 'open'`, set the new `joinUrl`, and reset `refusals`.
  - `pairing_refused`: increment `refusals`.
- **API**: `TetherHost.reopenPairing(): boolean` sends `reopen_pairing`, and returns false when signaling is offline.
- **Duplicated host tabs** (both share sessionStorage and take the room from each other) are a pre-existing issue and out of scope.

## Phone side (`tetherkit-core/src/controller.ts`)

- **Storage key**: `tetherkit:pair:<roomId>` holds the resume secret (a string). The controller page is served per app origin, so each app has its own storage.
- **On `join_room`**: send `{ roomId, token?, resume? }`. `resume` comes from memory, else from storage. The resume secret is preferred, and the token is sent too because it is harmless after consumption.
- **On `joined{resume}`**: keep the secret in memory and in storage.
- **`FATAL_ERRORS`** gains:
  - `ROOM_CLAIMED`: "This desktop is already paired with another phone. To use this phone, choose 'Pair a different phone' on the desktop and scan the new code."
  - `UNPAIRED`: "The desktop paired a different phone. Scan the new code to reconnect this one."
- **Deleting the secret**: on `UNPAIRED`, `ROOM_NOT_FOUND` and `ROOM_EXPIRED`, delete the stored secret for that room.
- **The "Linking…" action loss** is plan step 3 and out of scope here.

## Pairing UI (`tetherkit-core/src/react/PairingCard.tsx`)

| Pairing | Link | Card |
| --- | --- | --- |
| open | none | Full: QR, code, "Copy link", Virtual Phone, refusal notice if any |
| open | emulator | Compact: badge, "Virtual Phone linked", "Show QR" (the room is still open), close the Virtual Phone |
| claimed | phone linked | Compact: badge, "Phone paired · <platform>", refusal notice if any, **Pair a different phone** |
| claimed | phone away | Compact: "Phone disconnected, waiting for it to reconnect", refusal notice if any, **Pair a different phone**. Never re-expands |
| any | signaling offline | As above, with "Pair a different phone" disabled |

- "Pair a different phone" opens an inline confirmation: "Disconnect this phone and show a new code?" with **Disconnect and show new code** and **Cancel** buttons. The confirmation is not `window.confirm`, so it stays styled and testable.
- The refusal notice reads "1 device was refused · just now" or "3 devices were refused · 2 min ago". It uses `role="status"` and SVG icons only.
- Both apps use the shared card, so tether-deck and phantom-beam need no app code beyond what already passes `state` (Req 6.5). The phantom-beam card title stays "Pair your EMF reader".

## Client IP (`signaling-relay/src/client-ip.ts`)

### What the platforms document

- **Railway, official docs:** "Specs & Limits" lists the request headers the edge adds. `X-Real-IP` is the documented header for identifying the client's remote IP. `X-Forwarded-For` is not listed. ([Railway docs: Specs & Limits](https://docs.railway.com/networking/public-networking/specs-and-limits))
- **Railway staff on Central Station (not official docs):**
  - Several recent answers say the edge overwrites `X-Real-IP` and `X-Forwarded-For` and replaces any copies the caller sent, rather than appending to them. One exception: for connections from Cloudflare's published ranges that carry `CF-Connecting-IP`, `X-Real-IP` takes that value. ([forwarded-header sanitization](https://station.railway.com/questions/secure-express-proxy-trust-forwarded-he-aa788da4), [trusted client IP](https://station.railway.com/questions/railway-http-ingress-and-trusted-client-a25955eb))
  - An earlier staff answer instead says the edge appends to the chain ([which header](https://station.railway.com/questions/which-header-should-i-rely-on-for-real-c-d78a6f96)), and a community thread notes that the staff answers contradict each other ([thread](https://station.railway.com/questions/does-the-edge-strip-client-x-forwarded-f-613e5cb6)).
  - Content was rephrased for compliance with licensing restrictions.
- **Fly:** `Fly-Client-IP` is added by Fly Proxy ([Fly docs: Request headers](https://docs.fly.io/networking/request-headers)). We don't run on Fly, so on Railway that header comes only from clients.
- **Healthchecks gate deploys on Railway:** a new deployment becomes active only after its healthcheck succeeds ([Railway docs: Healthchecks](https://docs.railway.com/guides/healthchecks)). Our service checks `/healthz`.

**Consequence.** On Railway we use `X-Real-IP` (`CLIENT_IP_SOURCE=x-real-ip`), because it is the documented header. `X-Forwarded-For` read from the right with one trusted hop gives the same address under both described edge behaviours: an overwritten XFF is the single client entry, and an appended XFF ends with the address the edge saw. So it is implemented and tested as the generic mode for other proxies. Its leftmost entry is never used. A baseline measurement against production was attempted while writing this design, and a Kiro safety check blocked it, because it opens spoofed connections to production. The real measurement happens after deploy, with the owner's go-ahead (Req 16).

### Function and configuration

```ts
export type ClientIpSource = 'socket' | 'x-real-ip' | 'x-forwarded-for' | 'fly-client-ip';
export interface ClientIpConfig { source: ClientIpSource; trustedHops: number } // hops ≥ 1, ≤ 10

/** The client address from the one configured source; the socket address on any doubt. */
export function clientIp(headers: IncomingHttpHeaders, socketAddress: string | undefined, config: ClientIpConfig): string;
/** Rate-limit key: IPv4 as is, IPv4-mapped IPv6 → IPv4, other IPv6 → its /64 prefix. */
export function rateLimitKey(ip: string): string;
```

- **`x-forwarded-for`:** Node joins repeated XFF headers with ", ". Split on ",", trim, and drop empty entries. If the list has at least `hops` entries, take `entries[length − hops]`, otherwise use the socket address. The value must pass `net.isIP`, otherwise use the socket address.
- **`x-real-ip` and `fly-client-ip`:** the header must hold a single value that passes `net.isIP`. Otherwise use the socket address.
- **`socket`:** headers are never read.

| Variable | Default | Values |
| --- | --- | --- |
| `CLIENT_IP_SOURCE` | `socket` | `socket`, `x-real-ip`, `x-forwarded-for`, `fly-client-ip` |
| `TRUSTED_PROXY_HOPS` | `1` | integer 1–10, used only by `x-forwarded-for` |
| `TRUST_PROXY` (removed) | — | Set without `CLIENT_IP_SOURCE`: refuse to start. Set together with it: ignored, with a warning |

| Platform | Variables |
| --- | --- |
| Railway | `CLIENT_IP_SOURCE=x-real-ip` |
| Fly (`fly.toml`) | `CLIENT_IP_SOURCE=fly-client-ip` |
| nginx or another appending proxy (n hops) | `CLIENT_IP_SOURCE=x-forwarded-for`, `TRUSTED_PROXY_HOPS=n` |
| Local or direct | nothing (`socket`) |

## Relay structure (testable in-process, Req 11.2)

| File | Responsibility |
| --- | --- |
| `src/config.ts` | `loadConfig(env): RelayConfig`. Pure. Throws `ConfigError` with a fix-it message (Req 8.5) |
| `src/client-ip.ts` | `clientIp`, `rateLimitKey`. Pure |
| `src/pairing.ts` | `decideJoin(lookup, credentials)`. Pure. Implements the decision table |
| `src/room-manager.ts` | Rooms, codes, secrets, `registerHost`, `joinRoom`, `reopenPairing`, `leave`, `sweep`. Injectable `now` and `random` |
| `src/rate-limiter.ts` | Unchanged API |
| `src/relay.ts` | `createRelay(config): { listen(port = 0): Promise<number>; close(): Promise<void> }`. Owns the HTTP server, the WebSocket server, message validation and routing. Timers start in `listen` and stop in `close` |
| `src/server.ts` | Entry point only: `loadConfig(process.env)` (exit 1 with the message on `ConfigError`), `createRelay`, `listen(PORT)`, and the SIGTERM/SIGINT handlers |

The esbuild bundle and the Dockerfile are unchanged: the entry is still `src/server.ts`, and the only file imported from core is still `signal-types.ts`.

## Correctness properties

These are new rows for the tether-protocol design's Correctness Properties table. Test files are in `signaling-relay/tests`.

| # | Property | Validates | Test file |
| --- | --- | --- | --- |
| P12 | **Single-use pairing**: in any random sequence of joins (current or old token, code only, guessed tokens), disconnects, host reloads and reopens, each pairing window admits at most one device by claim. After the claim, nothing but that device's resume secret admits anyone | Req 1, 3 | `pairing.pbt.test.ts` |
| P13 | **Resume secret binds to its device**: a join with resume credential `x` is admitted while the room is claimed only if `x` is the secret issued at that claim. Secrets from other rooms, revoked secrets, tokens, host keys, codes and random strings never admit | Req 2.4, 2.5, 7.3 | `pairing.pbt.test.ts` |
| P14 | **Reopen invalidates**: after `reopenPairing`, the old code gives `ROOM_NOT_FOUND` and the old token with the new code gives `BAD_TOKEN`. The revoked secret never admits on its own: it is refused once the room is claimed again, and it is ignored while the room is open, where only the claim rule applies. The phone that was attached got `UNPAIRED` | Req 4.2–4.4 | `pairing.pbt.test.ts` |
| P15 | **Client IP**: for any client-controlled prefix (arbitrary strings, valid IPs, empty entries, repeated headers) followed by `n` proxy-appended addresses, `x-forwarded-for` with `hops = n` derives the first proxy-appended address. `x-real-ip` and `fly-client-ip` derive their header whatever XFF and the other headers say. `socket` always derives the socket address. The result is always a valid IP | Req 8.1–8.4 | `client-ip.pbt.test.ts` |

How they run:
- P12–P14 are one model-based test with `fc.commands` and `fc.modelRun`. The model holds the current code, token and owner, the owner's secret, the retired codes and the open/claimed state. Commands drive the real `RoomManager` with fake `Peer`s that record what they receive. Each command asserts that the result equals the model's prediction.
- Non-vacuity guard (Req 10.3): across the runs there must be at least one claim, one `ROOM_CLAIMED`, one `BAD_TOKEN`, one resume-admit and one reopen.
- At least 200 runs.

## Testing strategy

### Relay suite (`pnpm test` → `signaling-relay`: `vitest --run`)

| File | Covers |
| --- | --- |
| `room-manager.test.ts` | Examples for each row of the decision table, host resume (open and claimed), host grace, TTL sweep, retired-code cap, the `REPLACED` reload case, a failed join keeping the current room |
| `pairing.pbt.test.ts` | P12–P14 |
| `rate-limiter.test.ts` | Sliding window limit and reset, rejected hits not recorded, `prune`, token bucket burst and refill (fake clock) |
| `client-ip.test.ts`, `client-ip.pbt.test.ts` | Mode examples, invalid values, the /64 key, P15 |
| `config.test.ts` | Defaults, every invalid value, `TRUST_PROXY` alone (throws) and together with `CLIENT_IP_SOURCE` (warning) |
| `relay.test.ts` | Real sockets on port 0: the origin check (missing, wrong and allowed Origin → 403 or 101), the relay frame cap (4096 forwarded, 4097 → `PAYLOAD_TOO_LARGE`), the signal size cap, `/healthz`, a full claim → refusal → reopen flow, and the **40-connection spoof test** in each client IP mode (connections 31–40 get 429; Req 11.3) |

The relay's `tsconfig.json` will include `tests/`, so `pnpm typecheck` covers the suite. New dev dependencies are `vitest` and `fast-check`, at the same versions as core.

### End-to-end (`e2e/`)

- **`tests/pairing.spec.ts`** (`pnpm test:pairing`) follows the steps in Req 12.1 on tether-deck, where the projector risk is.
  - It asserts the exact controller messages and the host refusal notice.
  - It checks that no QR and no code are visible on the host after pairing, and none after the phone disconnects.
- **`tests/layout.spec.ts`**: before the relay-only phone joins, the host now clicks "Pair a different phone" and confirms, and the relay phone uses the new URL.
- **Helpers:** `openHost` reads `{roomId, token}` from the new storage shape. A `reopenPairing(host)` helper is added.
- **Every spec gets a fixture** that fails on any `pageerror` or console error.
- **CI:**
  - The Chrome launch adds `--disable-features=WebRtcHideLocalIpsWithMdns`, so P2P host candidates work on runners without mDNS.
  - On CI (`process.env.CI`), the timeout is 120 s per test and `workers` is 2.

### CI (`.github/workflows/ci.yml`)

```yaml
name: CI
on:
  push: { branches: [main] }
  pull_request:
permissions: { contents: read }
concurrency: { group: ci-${{ github.ref }}, cancel-in-progress: true }
jobs:
  ci:
    runs-on: ubuntu-latest
    timeout-minutes: 25
    env: { CI: 'true' }
    steps:
      - uses: actions/checkout@<current major>
      - uses: pnpm/action-setup@<current major>      # reads packageManager (pnpm@12.6.0)
      - uses: actions/setup-node@<current major>
        with: { node-version: 22, cache: pnpm }
      - run: pnpm install --frozen-lockfile
      - run: pnpm typecheck
      - run: pnpm test
      - run: pnpm build
      - run: pnpm size
      - run: pnpm test:layout                         # system Chrome on the runner (channel: chrome)
      - run: pnpm test:pairing
      - run: docker build -f signaling-relay/Dockerfile .   # D5
      - if: failure()
        uses: actions/upload-artifact@<current major>
        with: { name: playwright, path: "e2e/test-results\ne2e/screenshots", retention-days: 7 }
```

- The action majors are checked against their release pages when the workflow is written.
- If the runner's Chrome doesn't work with Playwright 1.65, set `E2E_BROWSER_CHANNEL=bundled` and add `pnpm --filter e2e exec playwright install --with-deps chromium`.

### `docs/TESTING.md`: every result gets a command (Req 14)

| Result in TESTING.md today | Plan |
| --- | --- |
| Automated suites (P1–P11, G1–G7) | Already `pnpm test`. Add the relay suite and update the counts |
| deck: room code shown, Virtual Phone → EMULATOR, NEXT → 2/5 + notes, mode switch → 3D, QR join → P2P, ICE blocked → RELAY (≈4.9 s) | New `e2e/tests/flows.spec.ts` (`pnpm test:flows`). It prints the measured fallback time |
| deck: "previous phone shows 'opened on another device'" | **Removed**. That was the reuse bug. Replaced by the pairing e2e rows |
| deck: laser drawn (≈2 100 lit pixels) | `test:flows` counts lit canvas pixels, and the doc prints the measured value |
| phantom: Virtual Phone hunt → AREA PURIFIED; EMF ≤ 15/s; PLAY AGAIN; Linked burst + flash; phone light classes; lock haptic spy `[35,35,95]` + 28/38/48 ms; reticle 74 px / bar 140 px | `test:flows`, using the dev-only hooks on the dev server |
| auto-walk distance; 10°/14° lock cone | `pnpm --filter phantom-beam test` (G6, G7). Rows reworded to what those properties check |
| jump scare after ~23 s idle | `test:flows`, tagged slow (runs about 25 s) |
| positional voice from `ghostVoices` | Moved to the manual checklist (needs ears), labelled manual |
| no page or console errors | The fixture in every e2e spec |
| Balance table (5 player profiles) | New `phantom-beam/scripts/balance.ts` (`pnpm --filter phantom-beam sim`), seeded. The table is regenerated from its output |
| One Euro vs EMA offline comparison | New `tetherkit-core/scripts/filter-compare.ts` (`pnpm --filter tetherkit-core bench:filter`). The table is regenerated |
| Orbit browser check (25 ms to 90 %, `nx` 0.571 → 0 on grab) | `test:flows` with synthetic `deviceorientation`, or removed if it is not stable |
| Phone layout red/green | Already `pnpm test:layout` |
| Production pairing and rate-limit numbers | New `e2e/scripts/probe-relay.ts --url <wss url> --origin <origin>` (owner-run, Req 16) |

`test:flows` is not in CI at first (D6): it is the slowest and least deterministic suite. It is listed in TESTING.md with its command.

## Rollout

1. **Land first:** the phone-layout work is still uncommitted, waiting on `.kiro/settings/mcp.json`. It goes in first, so the two changes don't mix.
2. **Push a branch** `pairing-security`. CI must be green there. Cloudflare may build a preview, which is harmless. Railway deploys `main` only.
3. **Railway variables (owner):** add `CLIENT_IP_SOURCE=x-real-ip` and keep `TRUST_PROXY=1` for now. The old code ignores the new variable, and the new code ignores `TRUST_PROXY` when `CLIENT_IP_SOURCE` is set (Req 8.5), so there is no outage at either step.
4. **Fast-forward `main`.** Pages redeploys both apps. Railway redeploys the relay because watched paths changed, which clears its in-memory rooms. Then check that `/healthz` responds.
5. **Production checks (Req 16)**, with the owner's go-ahead:
   - `pnpm test:pairing` against the production URLs (`E2E_DECK_URL`, `E2E_PHANTOM_URL`).
   - `probe-relay.ts`, 40 spoofed connections.
   - Report and record the numbers.
6. **Remove `TRUST_PROXY`** from Railway. Update `fly.toml`.
7. **Rollback:** redeploying the previous Railway deployment works as long as step 6 hasn't happened. The apps' old code works against the new relay (compatibility table).

## Size

- The core gains the resume storage, the pairing state and the new error strings: roughly 0.5–0.8 KB gzip on 12.6 KB. This is far from the 25 KB budget.
- `PairingCard` grows inside `tetherkit-core/react`, which is 25.0 KB today. That bundle has no budget (Req 11.1 applies to the core entry), but its size will be reported.

## Decisions to confirm

| # | Decision | Why | Alternative |
| --- | --- | --- | --- |
| D1 | Railway uses `X-Real-IP` | It is the header Railway documents. Rightmost XFF with 1 hop gives the same address and is implemented for other proxies | Use XFF with `TRUSTED_PROXY_HOPS=1` on Railway as well (a one-variable change) |
| D2 | "Pair a different phone" unpairs the current phone immediately, after a confirmation | Clear ownership: at most one phone, and the old secret dies at once | Keep the old phone until a new one claims (more states, two live credentials) |
| D3 | A typed code alone can still claim an open room | Phones that can't scan need it, and the window closes at the first join | Require the token (QR only) |
| D4 | IPv6 clients are rate-limited by /64 | Otherwise one client can rotate addresses inside its /64 | Per-address keys |
| D5 | CI also builds the relay Docker image | Railway builds from it, and this spec changes the relay's dependencies | Skip it (saves about 1 min) |
| D6 | `test:flows` is not in CI at first | Runtime and flakiness; it is still one command in TESTING.md | Add it to CI once it has been stable for a few runs |
| D7 | Retired codes (at most 8 per room) are kept to notify the host | Using a photographed old QR is the main attack, and the host should see it | Forget old codes (the host isn't told) |
