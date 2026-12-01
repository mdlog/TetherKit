# Design Document — controller-reliability

## Overview

Four changes:

1. **Taps made while linking are queued, not dropped.** The queue is small, bounded and short-lived, and it flushes in order exactly once when the link comes up. The phone shows what is waiting and what happened to it.
2. **Aiming follows the screen angle**, and both controllers get a landscape layout.
3. **Every fallback to the relay is recorded** with the evidence needed to explain it, and the desktop HUD shows it with honest latency statistics.
4. **TURN becomes possible without publishing a secret.** The relay mints short-lived credentials (decision D3). `VITE_ICE_SERVERS` stays for STUN and gets strict validation.

The TetherProtocol DataChannel messages do not change.

This spec builds on `pairing-security`, which changes the same files (`controller.ts`, `host.ts`, `signal-types.ts` and `e2e/`). Implement that spec first.

## Current behaviour (verified)

| Area | Today | Where |
| --- | --- | --- |
| Actions while unlinked | `send()` returns false until `ack`. `sendAction` returns that boolean and every caller ignores it | `controller.ts` `send()` and `sendAction()`. Callers are in `DeckController.tsx` and `PhantomController.tsx` |
| Status during relinking | `activateRelay()` calls `startHello()`, which sets `acked = false`, but `status` stays `connected` | `controller.ts` `activateRelay` |
| Button state | Deck: no control is disabled while unlinked. Phantom: START HUNT and UV are disabled; PLAY AGAIN and the Enter key are not | the two controller UIs |
| Aiming | `orientationToPose` always aims with the device's top edge (+Y) | `sensors/math.ts` |
| Orientation APIs | `screen.orientation`, `orientationchange`, `window.orientation` and orientation media queries are not used anywhere | repo-wide grep |
| Fallback reason | Passed to `activateRelay(reason)`. It is sent to the peer in `use_relay`, then discarded on both sides | `host.ts`, `controller.ts` |
| WebRTC instrumentation | Only `connectionState` is watched. `icecandidateerror`, `icegatheringstatechange` and `getStats()` are not used | `transport/rtc-session.ts` |
| ICE config | Default `[{urls:'stun:stun.l.google.com:19302'}]`. `VITE_ICE_SERVERS` already exists, but `parseIceServers` checks only that each entry has `'urls' in s` | `config.ts`, `*/src/env.ts` |
| TURN docs | `DEPLOYMENT.md` "Optional: TURN" tells operators to put a TURN `username` and `credential` in `VITE_ICE_SERVERS`. Those end up public in the bundle | `docs/DEPLOYMENT.md:84-86` |
| Latency | RTT/2 of a 1 s ping, smoothed by an EMA (0.7/0.3). Reset only when the link deactivates, **not when P2P switches to the relay** | `host.ts` `tick()` and the `pong` handler |

## 1. Actions while linking

### Decision: queue (D1)

A presenter's NEXT tap or a player's START HUNT made a second before the link is ready is meant to happen. Refusing it would add friction at the exact moment the user is waiting.

The queue is bounded and short-lived, so a stale burst can't fire much later:
- **8 actions** by default.
- **6 s TTL**. This covers the worst ordinary fallback: the controller's 5.5 s P2P backstop plus one relay round trip.
- A queued action is visible on the phone, and its outcome is shown.
- Apps can lower the limits or turn the queue off (refuse mode).

### `ActionQueue` (`tetherkit-core/src/link/action-queue.ts`, pure, no timers)

```ts
export interface QueuedAction { id: number; action: string; payload?: unknown; madeAt: number; expiresAt: number }
export type ActionOutcome = 'sent' | 'expired' | 'dropped';

export class ActionQueue {
  constructor(options: { max: number; ttlMs: number });
  get size(): number;
  /** Earliest expiry, for the caller's single timer; null when empty. */
  get nextExpiry(): number | null;
  /**
   * Null when full. Never evicts. With `replace`, a queued item with the same action name is
   * removed first and reported as `dropped` (reason `replaced`), and the new item goes to the end (D2).
   */
  enqueue(action: string, payload: unknown, now: number, options?: { replace?: boolean }): { item: QueuedAction; replaced?: QueuedAction } | null;
  /** Removes and returns everything with expiresAt <= now. */
  expire(now: number): QueuedAction[];
  /** Expires first, then sends in order. Stops at the first failed send and keeps the rest. */
  drain(now: number, send: (item: QueuedAction) => boolean): { sent: QueuedAction[]; expired: QueuedAction[] };
  /** Removes and returns everything (disconnect / fatal). */
  clear(): QueuedAction[];
}
```

### Controller integration

- **`sendAction(action, payload?)` returns `ActionResult`:**

  ```ts
  type ActionResult =
    | { status: 'sent' }
    | { status: 'queued'; id: number }
    | { status: 'rejected'; reason: 'queue-full' | 'not-connected' | 'not-linked' };
  ```

  This replaces the boolean. Every caller ignored the old value, so no caller breaks. It is still a public API change, so it is documented in the JSDoc of `sendAction` and in the README section that describes the controller API.
- **Linked:** send now. If the transport refuses the send (for example, the control channel is not open), treat it as linking and queue.
- **Linking** (`running && !fatal && !acked`): `enqueue`. If the queue is full, reject with `queue-full`.
- **Otherwise:** reject with `not-connected`. With `actionQueue: false`, linking also rejects, with `not-linked`.
- **Expiry timer:** a single `setTimeout` at `nextExpiry`, re-armed after every change. When it fires, `expire(now)` runs and each removed action emits `expired`.
- **On `ack`:** after `acked = true`, `drain(now, item => send(actionMessage(item)))` runs before `pump(true)`. Each action emits `sent` or `expired`.
- **On `disconnect()` or a fatal error:** `clear()`, and each action emits `dropped`.
- **New event:** `onActionOutcome(handler: (event: { id; action; outcome: ActionOutcome | 'rejected'; reason? }) => void)`.
- **New state:** `ControllerState.queuedActions` is updated on each change. That is a few changes per second at most, which is fine for React state.
- **Delivery is at most once.** An action is removed from the queue before it is handed to the transport. If a P2P channel dies right after a send, that action may be lost, but it is never repeated. The design accepts this.

### `linked` state and the relinking gap

- `ControllerState.linked` is set true on `ack`, and false wherever `acked` becomes false (`startHello`, `dropRemote`).
- When `linked` drops while `status === 'connected'`, `status` becomes `negotiating` (Req 2.2). The badge then honestly shows LINKING… during the switch to the relay.

### UI

- **`LinkNotice`** is a new UI-kit component (`tetherkit-core/src/react/LinkNotice.tsx`).
  - It is a fixed toast just below the status bar, outside the layout flow (Req 2.6), with `role="status"`.
  - It subscribes to `onActionOutcome` and to `queuedActions`.

  | Event | Text | Cue |
  | --- | --- | --- |
  | queued | "Linking… 1 tap queued", or "… N taps queued" | light tick `[12]` |
  | flushed | "Sent N queued taps" (1.5 s) | — |
  | expired | "N taps were not sent: the link took too long" (3 s) | error pattern `[30, 40, 30]` |
  | rejected, queue full | "Too many taps queued" (2 s) | error pattern |
  | rejected, not connected | "Not connected" (2 s) | error pattern |

  Cues go through `FeedbackDispatcher`, which gives the audio and glow fallback on iOS.
- **Waiting style.** The UI kit adds the class `tk-awaiting-link` to buttons wrapped by `ActionButton`, a thin wrapper that calls `sendAction` and applies the class when `!state.linked`. Apps use it for every discrete action. The style:
  - a dashed outline and 0.75 opacity;
  - a small spinning SVG ring in the corner, which stops under reduced motion;
  - `aria-describedby` pointing at the notice text, so the state isn't conveyed by colour alone.
- **Hold buttons.** `HoldButton` gets `disabled={!state.linked}` in both apps, with the sub-label "waiting for link".

| App control | Today | After |
| --- | --- | --- |
| Deck: mode tabs, Start/Pause, Reset, Next model, PREV, NEXT, ZOOM ±, swipe, arrow keys, pinch | always enabled, lost while unlinked | `ActionButton` + queue. Pinch zoom is coalesced already, and only the last zoom is queued (replace-in-queue by action name for `zoom`; D2) |
| Deck: HOLD TO LASER / ORBIT | enabled, lost | disabled until linked |
| Phantom: START HUNT, PLAY AGAIN, Enter | START disabled; PLAY AGAIN and Enter lost | `ActionButton` + queue |
| Phantom: HOLD: UV SURGE | disabled | unchanged, plus the sub-label |
| Status bar: Recenter | local recenter; the `recenter` action is lost | local recenter; the action is queued |

## 2. Screen orientation

### Angle source (`tetherkit-core/src/sensors/screen-angle.ts`)

```ts
/** 0 | 90 | 180 | 270 for any input; anything invalid → 0. */
export function normalizeScreenAngle(raw: unknown): 0 | 90 | 180 | 270;
export function readScreenAngle(): 0 | 90 | 180 | 270;       // screen.orientation.angle ?? window.orientation
export function watchScreenAngle(onChange: (a) => void): () => void; // 'change' on screen.orientation, else 'orientationchange'
```

- The W3C defines the angle as the screen's counter-clockwise rotation from its natural orientation ([W3C Screen Orientation](https://w3c.github.io/screen-orientation/)).
- MDN documents `window.orientation` as −90, 0, 90 or 180, with positive values counter-clockwise ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Window/orientation)). So −90 maps to 270.
- `screen.orientation` is Baseline since March 2023, which covers Safari 16.4+ ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/ScreenOrientation/angle)). The fallback covers older iOS.

### Math (`sensors/math.ts`)

`orientationToPose(alpha, beta, gamma, screenAngle = 0)` swaps the device axes for screen axes. With θ as the screen angle, the axes in device coordinates are:

```
screen up    (aim axis)       = ( sin θ,  cos θ, 0)      θ=0 → +Y, θ=90 → +X, θ=180 → −Y, θ=270 → −X
screen right (roll reference) = ( cos θ, −sin θ, 0)      θ=0 → +X, θ=90 → −Y
```

- With the device→world rotation `R(α, β, γ)` (W3C Z-X'-Y''), `f = R·up` and `r = R·right`.
- From there the existing code is unchanged: the horizontal reference `h`, the up reference `u = h × f`, `yaw = atan2(fx, fy)`, `pitch = asin(fz)` and `roll = −atan2(r·u, r·h)`.
- Today's `f` and `r` are exactly the θ = 0 case, so portrait output is unchanged (P1–P4 and P11 keep passing).
- The degenerate case (screen-up vertical) still returns null.

### Pipeline (`sensors/pipeline.ts`)

- `setScreenAngle(angle)`. If the angle changed: store it, set `pendingCalibration = true` (the next sample becomes the origin, so it outputs zero), and reset the three One Euro filters. This is a quiet recenter: no haptic and no action (Req 3.4).
- `calibrate()` and `process()` use the stored angle, so a calibrate followed by a process of the same sample is identically zero for every angle (P2).
- The controller calls `watchScreenAngle(a => pipeline.setScreenAngle(a))` in `enableSensors` and unsubscribes in `disconnect`.
- The touch trackpad needs nothing, because pointer events are already in screen coordinates.

### Landscape layouts (D5: both apps get one, no overlay)

A media query `@media (orientation: landscape) and (max-height: 500px)` limits these layouts to phones in landscape. In both, the status bar spans the full width, the content is a two-column grid under it, and each side has `env(safe-area-inset-left/right)` padding.

| App | Left column | Right column |
| --- | --- | --- |
| tether-deck, slides | Mode tabs, slide counter and title, timer, notes (flex 1, scrolls inside) | Trackpad (flex 1, min 72 px), HOLD TO LASER (min 72 px), PREV and NEXT |
| tether-deck, inspector | Mode tabs, model title, Next model | Trackpad, HOLD TO ORBIT, ZOOM − and + |
| phantom-beam, all phases | EMF meter (the gauge shrinks as in portrait), stats row | Trackpad (flex 1, min 72 px), START HUNT, UV SURGE or the result |

Height budget at 640×360: status bar 57 px, leaving 303 px. The tallest column, the deck's right side, needs 72 + 72 + 48 + 3 gaps ≈ 216 px. `.pc`'s `max-width: 520px` is lifted in landscape.

The UI kit still adds `RotateHint` (Req 4.4): a full-screen "Turn your phone upright" overlay for future apps. It is opt-in and unused by the two current apps.

### Layout check

- `e2e/src/layout.ts` gains `LANDSCAPE_SIZES = [[640,360],[844,390],[932,430]]`. `sweep()` runs both lists with the same measurements, and the table gets three more columns.
- Media queries follow the viewport aspect ratio, so resizing the `isMobile` context is enough for the CSS.
- Checked on 2026-12-01 (Chrome, `isMobile: true`, Playwright 1.65): resizing 360×640 to 844×390 changes `screen.orientation` from `portrait-primary`/0 to `landscape-primary`/90 and fires one `change` event, so the controller's watcher runs in the layout check. It always reports 90, never 270, so the aiming math is still covered by P2 and P17 rather than by e2e. *(Result added by Claude Code during implementation.)*

## 3. Fallback diagnostics

### Recording (`transport/rtc-session.ts`)

- `RtcSession` gets a `diagnostics` getter that returns a `RtcDiagnostics` snapshot:
  - `startedAt`, `gathering` (`new`, `gathering` or `complete`) and `gatheringMs`;
  - `local` and `remote`, each a `CandidateCounts` object: `{ host, srflx, prflx, relay, udp, tcp, mdns }`;
  - `iceState` and `connectionState`;
  - `errors` (up to 5): `{ code: number; url: string }`.
- The listeners:
  - `onicegatheringstatechange` records the gathering state and time;
  - `onicecandidate` updates `local`;
  - `onicecandidateerror` stores `{ code: errorCode, url }`, keeping only the server URL from our own configuration. The event's `address` and `port` are never read;
  - remote candidates are counted as they arrive in `handleSignal('ice')`, and from the `a=candidate:` lines of the remote description;
  - `oniceconnectionstatechange` records the ICE state.
- `selectedPair()` reads `pc.getStats()` and returns `{ local: CandidateType; remote: CandidateType; protocol }` for the nominated, succeeded pair. The host calls it on open, after 1 s.

### Privacy (Req 5.4)

`summarizeCandidate(candidate: string): { type, protocol, mdns } | null` is a pure parser:
- It reads only the `typ` token, the transport token and whether the address ends in `.local`.
- It never returns or stores an address, port, foundation or `ufrag`.
- P18 checks that no IPv4 address, IPv6 address, port or `.local` name from its input ever appears in its output, or in any stored diagnostics.

### Host record (`host.ts`)

```ts
interface LinkRecord {
  at: number; transport: TransportMode;
  fallback?: { reason: string; decidedBy: 'host' | 'phone'; afterMs: number; session: RtcDiagnostics };
  pair?: { local: CandidateType; remote: CandidateType; protocol: 'udp' | 'tcp' };
  iceServers: { stun: number; turn: number; fromRelay: number };
}
// HostState.link: LinkRecord | null ; HostState.linkHistory: LinkRecord[] (last 5)
```

- `afterMs` counts from `beginNegotiation`.
- `decidedBy` is `phone` when the host's `activateRelay` was triggered by `use_relay` (the reason comes from the phone's message, capped at 64 characters by the relay), or by `peer-relay-traffic`.

### Hint rules (first match wins)

| Condition | Hint |
| --- | --- |
| reason `webrtc-unsupported` | "This browser has no WebRTC; the relay is the only path." |
| remote has 0 candidates | "The phone sent no ICE candidates: WebRTC may be blocked on the phone or its browser." |
| remote has only `host`/`mdns` candidates | "The phone's network gave it no public address (STUN failed or is blocked). Phones on mobile data usually need TURN." |
| local `errors` include STUN codes 701 | "The desktop couldn't reach the STUN server." |
| both sides have `srflx`, no `relay`, ICE `failed` or still `checking` | "Both sides have public addresses but no direct path: probably a strict NAT (common on 4G/5G). Add TURN." |
| reason `p2p-timeout` and ICE `new`/`checking` | "ICE was still checking after 4 s." |
| no TURN configured (always appended when P2P failed) | "No TURN server is configured (docs/DEPLOYMENT.md, TURN)." |

### HUD (`react/TelemetryHud.tsx`)

- A "Link details" button (`aria-expanded`, `aria-controls`) opens a small panel inside the HUD with these rows:
  - **Transport**: for example "RELAY: P2P timed out after 4.0 s (decided by desktop)".
  - **ICE state at fallback**.
  - **Candidates**: for example "desktop host 2 · srflx 1 · relay 0 / phone host 1 (mDNS) · srflx 0 · relay 0".
  - **ICE servers**: for example "1 STUN · 0 TURN".
  - **Errors**: for example "701 × 2 (stun:stun.l.google.com:19302)".
  - **Hint**.
  - **Latency**: p50, p95, min and the sample count.
- For a P2P link, the transport row reads "P2P · direct (host ↔ srflx, udp)" or "P2P · via TURN (relay, udp)".
- The panel updates at most once per second, as HUD state does today.

### Latency statistics

- The host keeps `samples: number[]`, the last 60 RTT/2 values for the current link. `HostState.latencyStats = { p50, p95, min, n }` is updated once per second in `tick()`.
- Both the samples and `latencyMs` reset when `transport` changes (Req 6.4).

## 4. ICE servers and TURN

### `VITE_ICE_SERVERS` (Req 7)

`parseIceServers` is rewritten as a total, validating parser. Each entry must have:
- `urls`: a string, or a non-empty array of at most 10 strings, each at most 256 characters and matching `^(stun|turn|turns):`;
- optionally `username` and `credential`: strings of at most 512 characters.

Everything else is dropped. If any entry is invalid, the parser logs one warning and returns `undefined`, so the default list is used.

### TURN options (D3)

| Option | How | Secret exposure | Effort |
| --- | --- | --- | --- |
| A. Static TURN credentials in `VITE_ICE_SERVERS` | What `DEPLOYMENT.md` says today | **Public.** Anyone can extract them from the bundle and spend the TURN quota. This conflicts with the steering rule "never put secrets in `VITE_*`" | none |
| **B. Relay-minted short-lived credentials (recommended)** | The relay holds the provider secret, mints a per-session credential, and sends `iceServers` with `room_created` and `joined` | The secret never leaves the relay. Leaked credentials expire within the TTL | Medium: one relay module, one optional signaling field, the docs |

Providers for B:
- **Cloudflare Realtime TURN.** The relay calls `POST https://rtc.live.cloudflare.com/v1/turn/keys/$TURN_KEY_ID/credentials/generate-ice-servers` with `Authorization: Bearer $TURN_KEY_API_TOKEN` and `{"ttl": 3600}`, and forwards the returned `iceServers`. Cloudflare says to keep the TURN key on a back end and hand browsers only expiring credentials, and notes that port-53 URLs time out in browsers, so those are filtered out ([Cloudflare docs](https://developers.cloudflare.com/realtime/turn/generate-credentials/)). Its anycast edge also puts the TURN hop close to users in Indonesia.
- **coturn with `use-auth-secret`** (the TURN REST API scheme). `username = "<expiry>:<roomId>"` and `credential = base64(HMAC-SHA1(secret, username))`, computed locally. No API call is needed.

Relay module `signaling-relay/src/turn.ts`:
- `mintIceServers(roomId): Promise<RTCIceServer[] | null>`.
- Environment: `TURN_PROVIDER=cloudflare|coturn`, `TURN_KEY_ID`, `TURN_KEY_API_TOKEN` or `TURN_URLS` + `TURN_SHARED_SECRET`, and `TURN_TTL_SEC` (default 3600, maximum 86 400).
- For each room, one credential set is cached until 5 minutes before it expires.
- It uses a 2 s timeout. Any failure returns null and logs the status code, never the secret.

Signaling, specified in the tether-protocol spec first:
- `room_created` and `joined` gain an optional `iceServers?: RTCIceServer[]`, validated by the same parser on the client.
- The host and the controller build each `RTCPeerConnection` with `[...configured, ...relayIssued]`.

### Latency: what the numbers can be

These figures are estimates for the design, not measurements.

- **The relay path.** A relay link goes phone → relay → desktop, and HUD latency is RTT/2 of that whole path. With phone and desktop both in Indonesia and the relay in US West, the data crosses the Pacific twice in each direction.
  - At about 120–135 ms per one-way crossing on real routes, that gives the ~266 ms we saw.
  - A relay in US West therefore cannot meet the 110 ms target for users in Indonesia, whatever the code does.
- **What would meet it.**
  - **TURN on an anycast network.** With option B on Cloudflare, the TURN hop stays in the region, for example Jakarta or Singapore.
  - **A relay near the users.** Railway offers US West, US East, EU West and Southeast Asia (Singapore) ([Railway docs](https://docs.railway.com/reference/deployment-regions)). Moving the relay helps Indonesia but adds latency for judges in the US.
- **Recommendation (D4).** Keep the relay in US West for judges, add TURN (option B) for everyone else, and record the demo video on P2P.

## Correctness properties

These are new and extended rows for the tether-protocol design's table, in `tetherkit-core/tests`. Numbering follows P12–P15 from `pairing-security`.

| # | Property | Validates | Test file |
| --- | --- | --- | --- |
| P2 (extended) | Calibration identity for θ ∈ {0, 90, 180, 270}. Also, after `setScreenAngle(θ')` with θ' ≠ θ, the next `process(s)` is (0, 0, 0) | Req 3.4, 3.5 | `sensor-math.pbt.test.ts` |
| P16 | **Action queue**: for any command sequence (enqueue, advance the clock, link up with a flaky `send`, link down, clear):<br>• delivered ids are increasing (order kept);<br>• no id is delivered twice;<br>• every delivered item has `sentAt < expiresAt`;<br>• `size ≤ max` after every step;<br>• every accepted id resolves exactly once (sent, expired or dropped).<br>Non-vacuity: some runs expire, some flush, some hit `queue-full` | Req 1 | `action-queue.pbt.test.ts` |
| P17 | **Orientation remap**: for each θ, base heading α₀, yaw turn δ ∈ [−20°, 20°] and tilt ε ∈ [−20°, 20°] (phone flat, screen up, with closed-form Euler angles for each θ: tilt is β = ε at 0°, γ = −ε at 90°, β = −ε at 180°, γ = ε at 270°): `nx = −δ/35` and `ny = ε/35` within 1e-6. `normalizeScreenAngle` maps any input into {0, 90, 180, 270} | Req 3.1, 3.3, 3.6 | `sensor-math.pbt.test.ts` |
| P18 | **Diagnostics and ICE config**: for any candidate-like string (generated with real IPv4 and IPv6 addresses, ports and `.local` names), `summarizeCandidate` never throws and its output contains none of them. For any JSON value, `parseIceServers` never throws and returns `undefined` or servers that satisfy the Req 7.2 rules | Req 5.4, 7.2 | `diagnostics.pbt.test.ts` |

## Testing strategy

| Check | Command | Covers |
| --- | --- | --- |
| Properties and units | `pnpm test` | P2, P16, P17, P18, plus examples: the `linked` and `status` gap, hint rules, latency stats reset, `turn.ts` minting with a mocked `fetch` (no secret in errors or logs) |
| Layout | `pnpm test:layout` | Six portrait and three landscape sizes, for both apps, in the lobby and in a hunt, with the P2P, RELAY and RECONNECTING… badges |
| Link e2e | `pnpm test:link` (new `e2e/tests/link.spec.ts`) | With P2P blocked, NEXT during "Linking…" arrives once (host 1/5 → 2/5), and the phone shows "1 tap queued" then "Sent". An expired-TTL case uses a 300 ms TTL and a blocked relay (via `routeWebSocket`) and must show "not sent". The HUD details show a fallback reason within 1 s |
| Playwright MCP | MCP calls (`@playwright/mcp` 0.0.86 from `.kiro/settings/mcp.json`, or the stdio client if the IDE doesn't expose its tools) | The same NEXT-during-Linking flow, with screenshots of the phone while linking, the host after the link, and the HUD details |
| Own latency numbers | `e2e/scripts/measure-latency.ts --app <url> [--block-p2p] --seconds 60` | Links two browser contexts on this machine and reads p50 and p95 from the HUD details. Used for the relay row from Indonesia to US West (production relay) and for one-machine lower-bound rows |

`test:link` joins `test:layout` and `test:pairing` in CI.

## Size

The core gains the queue (about 0.4 KB gzip), the screen angle and remap (about 0.2 KB), the diagnostics (about 0.7 KB) and the stricter parser (about 0.1 KB). That is about 1.4 KB, on roughly 13 KB after `pairing-security`, well under 25 KB. `tetherkit-core/react` grows by `LinkNotice`, `ActionButton`, `RotateHint` and the HUD panel, and both sizes are reported.

## Decisions to confirm

| # | Decision | Why | Alternative |
| --- | --- | --- | --- |
| D1 | Queue discrete actions (8 max, 6 s TTL) with visible outcomes | Taps made just before the link are meant to happen, and 6 s covers a relay fallback | Refuse with feedback (`actionQueue: false`), which remains available per app |
| D2 | For `zoom`, a new queued zoom replaces the queued one instead of adding to it | Pinches produce bursts, and only the final zoom matters | Queue every zoom step (bursts would fill the queue) |
| D3 | TURN credentials are minted by the relay (option B: Cloudflare or coturn). `VITE_ICE_SERVERS` stays for STUN only | Static TURN credentials in a public bundle can be extracted and abused, and the steering rules forbid secrets in `VITE_*` | Option A with a loud warning in the docs (no code, but public credentials) |
| D4 | Keep the relay in US West, use TURN for regional latency, and record the video on P2P | Judges are likely in the US. A US West relay physically can't meet 110 ms from Indonesia | Move the relay to Singapore |
| D5 | Both apps get real landscape layouts. `RotateHint` ships unused | Both have a natural sideways grip: a remote and a flashlight | Use the overlay for phantom-beam and save layout work |
| D6 | Phone-side ICE errors are not sent to the host | The host already sees the phone's candidates, which explain most cases, and a protocol change would cost a validator and a property | Add an optional diagnostics field to `StatusMessage` |
