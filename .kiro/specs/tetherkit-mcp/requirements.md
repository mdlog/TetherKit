# Requirements Document — tetherkit-mcp

## Introduction

`tetherkit-mcp` is an MCP server that lets an AI agent be the phone. It joins a TetherKit room as the controller and sends orientation, touch, button and action input. It also records what the host sends back: `syncState`, vibration patterns, audio cues and `emfIntensity`.

What it is for:
- Kiro can play-test any app built on the skeleton without a human holding a phone.
- Developers get automated end-to-end tests.
- It makes a memorable demo: an agent hunting ghosts in phantom-beam with only the phone-side signals a human feels.

Verified facts this spec relies on:
- **`TetherController` already runs unmodified in Node 22.** It linked to a local relay over `ws-relay` in 101 ms, sent an action and a held pose, and the host received both (probe run 2026-12-01, `/tmp/tk-e2e/node-peer-probe.ts`).
- **No P2P wait for a controller without WebRTC.** `isWebRtcSupported()` is false in Node. On `peer_ready`, the controller sends `use_relay {reason: 'webrtc-unsupported'}`, and the host switches to the relay at once, so the link doesn't wait for the 4 s P2P timeout. This is today's behaviour and needs no protocol change.
- **The production relay checks `ALLOWED_ORIGINS`.** Core's `SignalingClient` uses the global `WebSocket`, which cannot set an `Origin` header.
- **Single-use pairing.** After `pairing-security`, the first join claims the room and gets a resume secret that the controller stores. Core then reads `sessionStorage`, which Node doesn't have.
- **No secrets in feedback.** The host's `FeedbackEvent` carries `emfIntensity`, `vibratePattern`, `audioCue` and `syncState`.

Depends on: `pairing-security` (claimed rooms and the resume secret). It works with or without `controller-reliability`. Without that spec, actions made while not linked are reported as not sent.

## Glossary

- **Agent controller**: the `TetherController` instance that the MCP server runs.
- **Signal**: a value the host sends back: `emfIntensity`, a vibration pattern, an audio cue, or a field of the merged `syncState`.
- **Signal path**: a dotted name for a signal. `emfIntensity`, `sync.locked` and `sync.slideIndex` are examples. See Requirement 7.
- **Motion tool**: a time-bounded tool that drives the pose locally at up to 60 Hz and returns a summary (`sweep_pose`, `seek_signal`).
- **Box**: the allowed aim range `{ nx: [min, max], ny: [min, max] }`, a subset of [−1, 1]².
- **Trace**: a downsampled list of `{ t, nx, ny, values }` points recorded during a motion tool.

## Requirements

### Requirement 1 — Package and runtime

#### Acceptance Criteria

1. THE server SHALL be a new workspace package `tetherkit-mcp/`, written in TypeScript, running on Node ≥ 22.12 over stdio.
2. IT SHALL use the official MCP TypeScript SDK (`@modelcontextprotocol/server` 2.x, with `zod` 4 for schemas).
3. IT SHALL reuse `tetherkit-core` for the protocol codec, the signaling client and `TetherController`. It SHALL NOT re-implement the TetherProtocol or the signaling wire format.
4. `pnpm build` SHALL produce one runnable file, `tetherkit-mcp/dist/server.mjs`.
5. THE server SHALL write only JSON-RPC to stdout. All logging SHALL go to stderr.
6. THE server SHALL NOT open any listening socket. It only connects out to the configured relay.

### Requirement 2 — Core runs headless

**User Story:** As a developer, I want `tetherkit-core`'s controller to run outside a browser, so that tools and tests can be the phone.

#### Acceptance Criteria

1. `TetherControllerOptions` SHALL accept `createWebSocket?: (url: string) => WebSocketLike`, and `SignalingClient` SHALL use it when given. This is how a Node client sets the `Origin` header.
2. `TetherControllerOptions` SHALL accept `storage?: KeyValueStore | null` for the resume secret. It defaults to `sessionStorage` when that exists, and to memory otherwise.
3. EVERY use of `window`, `document`, `screen`, `navigator`, `sessionStorage` or `AudioContext` in the controller path SHALL be guarded, so constructing the controller, connecting, linking, sending and disconnecting in Node never throws.
4. `TetherControllerOptions` SHALL accept `relayOnly?: boolean`. When it is set, the controller SHALL request the relay on `peer_ready` with `use_relay {reason: 'relay-only'}`, exactly as it does when WebRTC is missing.
5. A `tetherkit-core` test SHALL run the controller in Node's test environment against a fake signaling socket, and check that it links over the relay and sends one action.
6. THE `tetherkit-core` entry SHALL stay below 25 KB gzip.

### Requirement 3 — Transport

#### Acceptance Criteria

1. THE agent controller SHALL use only the `ws-relay` transport.
2. WHEN the host is present, THE agent controller SHALL be linked within 1 s of joining on a local relay. The e2e test SHALL measure and report this.
3. THE tether-protocol spec SHALL describe the existing behaviour (a controller without WebRTC, or with `relayOnly`, requests the relay on `peer_ready`) before the `relayOnly` option is added. No TetherProtocol or signaling message SHALL change in this spec.

### Requirement 4 — Joining and pairing

**User Story:** As an agent, I want to join with what the host page shows, and get a clear answer when I can't.

#### Acceptance Criteria

1. `join_room` SHALL accept either `url` (the pairing URL, `…/control?room=…&token=…`), or `code` with an optional `token`. It also takes optional `relayUrl`, `origin` and `timeoutMs` (1–30 s, default 10 s).
2. THE relay URL SHALL be chosen in this order: the `relayUrl` argument, the `TETHERKIT_RELAY_URL` variable, then `ws://localhost:8797/tether-signal`. Only `ws:` and `wss:` SHALL be accepted.
3. THE Origin header SHALL be chosen in this order: the `origin` argument, the `TETHERKIT_ORIGIN` variable, then the origin of the given pairing `url`. Without any of these, no Origin is sent.
4. ON success, `join_room` SHALL return the app id, the room code, the transport, the milliseconds to link, and whether a resume secret is held. It SHALL never return or log the pairing token or the resume secret.
5. THE server SHALL keep the resume secret in memory only, and use it to rejoin automatically after a dropped socket for as long as the server runs.
6. IF the relay refuses the join, THEN `join_room` SHALL return a readable tool error:
   - `ROOM_CLAIMED`: "This room is already paired with another phone. On the desktop, choose 'Pair a different phone' on the pairing card, then pass the new link or code."
   - `BAD_TOKEN`: the token is wrong or from an old QR; read the link again.
   - `ROOM_NOT_FOUND`: the code is wrong, retired or expired.
   - HTTP 403: the relay rejected the Origin; set `origin` to an allowed app origin.
   - HTTP 429 and `RATE_LIMITED`: wait a minute.
   - Timeout: the host page is not open, or the relay URL is wrong.
7. THE `join_room` tool description SHALL state the single-use rule: the first phone claims the room, a second join is refused, and the host reopens pairing with "Pair a different phone".
8. THE server SHALL hold at most one room at a time. `join_room` while joined SHALL return an error that names the current room and says to call `leave_room` first.

### Requirement 5 — Low-level tools

#### Acceptance Criteria

1. `get_status` SHALL return:
   - the link state, transport, app, room code and current pose;
   - whether primary is held and whether a motion tool is running;
   - the latest value and age of each recorded signal kind;
   - a compact copy of the merged `syncState`.
2. `set_pose {nx, ny}` SHALL set the aim, each value in [−1, 1]. The agent controller keeps sending it at the normal rate, including keepalives every 250 ms.
3. `set_primary {held, forMs?}` SHALL hold or release primary. With `forMs` (50–10 000 ms), it holds for that long, then releases and returns.
4. `send_action {action, payload?}` SHALL send a `ControlAction`. `action` must match the protocol's action-name rule, and `payload` must be JSON of at most 2 KB. It SHALL report whether the action was sent, queued (if `controller-reliability` is present) or not sent, and why.
5. `recenter {}` SHALL zero the pose and send the `recenter` action.
6. `leave_room {}` SHALL disconnect, forget the resume secret, release primary, and keep the feedback log until the next join.
7. `get_feedback {since?, limit?, kinds?, sync?}` SHALL return recorded events after sequence number `since` (default: all), oldest first, at most `limit` (1–200, default 50). Each event lists only what changed. It SHALL also return a summary: counts by kind, emf min/max/last, the last vibration pattern and the last audio cue.

### Requirement 6 — Recording feedback

#### Acceptance Criteria

1. THE server SHALL record every `FeedbackEvent` the agent controller receives, with a sequence number and the time since the join.
2. `syncState` patches SHALL be merged in arrival order, the same way the phone UI kit merges them (`useSyncState`).
3. THE log SHALL keep the last 1000 events. Counters and the emf min/max SHALL cover the whole session.
4. THE server SHALL NOT interpret app-specific fields. It records and returns them as received.

### Requirement 7 — Signal paths

#### Acceptance Criteria

1. A signal path SHALL be one of:
   - `emfIntensity`;
   - `vibration.count`, `vibration.lastTotalMs`, `audio.count`;
   - `sync.<key>` with up to 3 more `.<key>` segments.
   Each key matches `[A-Za-z_][A-Za-z0-9_]{0,63}`.
2. RESOLVING a path SHALL never throw. A missing value SHALL resolve to `undefined`. A tool that needs a number or a boolean SHALL report a readable error when the value has the wrong type for 2 s or more.
3. THE server SHALL contain no app-specific names. Field and action names are always arguments.

### Requirement 8 — `sweep_pose`

**User Story:** As an agent, I want to scan an area in real time and see where a signal peaks.

#### Acceptance Criteria

1. `sweep_pose {from, to, durationMs, hold?, trace?, easing?}` SHALL move the pose from `from` to `to` over `durationMs` (100–15 000 ms) at up to 60 Hz.
   - `easing` is `linear` (default) or `smooth`.
   - `hold` holds primary during the sweep.
   - `trace` lists up to 4 signal paths to record.
2. IT SHALL return:
   - the trace, downsampled to at most 120 points;
   - for each numeric traced path, its maximum and the pose where it occurred;
   - the frames planned, the duration achieved and the stop reason.
3. THE planned frames SHALL have strictly increasing timestamps at most 60 per second, start at `from`, end at `to`, and stay within the rectangle spanned by `from` and `to`.

### Requirement 9 — `seek_signal`

**User Story:** As an agent, I want to steer toward a stronger signal at 60 Hz between my slow tool calls, and hold the button while a condition is true.

#### Acceptance Criteria

1. `seek_signal` SHALL climb a numeric signal (`maximize: <path>`) inside a `box` (default [−1, 1]²), starting from the current pose or from `start`.
2. IT SHALL take:
   - `holdWhile`: a boolean path, held while true, released after `releaseAfterMs` (default 300) of false;
   - `until`: `{ path, op: 'changed' | 'eq' | 'gte' | 'lte', value? }`;
   - `timeoutMs`: 500–20 000;
   - `step`: `{ initial, min }`;
   - `settleMs`: 50–1000.
3. IT SHALL only compare signal samples received at least `settleMs` after the pose they are attributed to.
4. EVERY pose it commands SHALL lie inside the box.
5. WHILE `holdWhile` is true, IT SHALL keep the pose steady (the target is being acted on) and hold primary.
6. IT SHALL stop on the `until` condition, the timeout, the link being lost, or cancellation. It SHALL then release primary unless the last hold rule says to keep holding, and say which happened.
7. IT SHALL return:
   - the stop reason and the time;
   - the frames sent and the samples used;
   - the best value and its pose, and the final pose;
   - the total hold time and the number of holds;
   - when `until` fired;
   - the final values of the paths it used;
   - a trace of at most 60 points.

### Requirement 10 — Motion rules

#### Acceptance Criteria

1. AT most one motion tool SHALL run at a time.
   - Another motion call, `set_pose`, `set_primary` or `recenter` during a motion SHALL return "busy" with the remaining time.
   - `get_status`, `get_feedback` and `send_action` SHALL still work during a motion.
2. A motion tool SHALL stop within 100 ms when the MCP client cancels the request.
3. IF the link drops during a motion, THEN the tool SHALL stop, release primary and report `link-lost`.
4. No tool call SHALL block for more than 21 s, which stays under Kiro's 120 s default request timeout.

### Requirement 11 — Validation and errors

#### Acceptance Criteria

1. EVERY tool SHALL validate its arguments: types, ranges, string lengths, URL schemes, path syntax and the exactly-one-of rules. Unknown arguments SHALL be rejected.
2. A validation failure, a relay refusal and any internal exception SHALL be returned as a tool result with `isError: true` and a readable message saying what to change. No tool SHALL throw to the client. This follows MCP SEP-1303, so the model can correct itself.
3. NO tool result, error message or log line SHALL contain a pairing token or a resume secret.

### Requirement 12 — Correctness properties

#### Acceptance Criteria

The following SHALL be implemented with fast-check in `tetherkit-mcp/tests` and run by `pnpm test`:

1. **P19 Sweep plan**: for any `from`, `to`, `durationMs` and rate ≤ 60 Hz:
   - frame timestamps strictly increase, at least 1000/60 ms apart;
   - the first frame is `from` and the last is `to`;
   - every frame lies within the rectangle spanned by `from` and `to`, and within [−1, 1]²;
   - the frame count is at most `durationMs · 60 / 1000 + 1`.
2. **P20 Seek safety**: for any valid box and settings, and any sequence of observations (including missing, NaN, stale, out-of-order and wrongly typed values):
   - every commanded pose is inside the box;
   - primary is held only while the `holdWhile` value was true within `releaseAfterMs`;
   - the controller stops by the timeout.
3. **P21 Input validation**: for every tool:
   - any argument object that breaks its schema (wrong types, NaN or ±∞, out-of-range values, oversized strings, bad paths, bad schemes, extra keys, both or neither of the one-of fields) is rejected with a message;
   - every valid object is accepted;
   - validation never throws.
   - Also: no error message ever contains a token or secret given in the input.
4. **P22 Feedback log**: for any sequence of feedback events:
   - the log holds at most 1000 events;
   - `get_feedback since=s` returns exactly the retained events with a sequence number greater than `s`, in order;
   - the merged `syncState` equals a left-to-right merge of the patches.

### Requirement 13 — Registration in Kiro

#### Acceptance Criteria

1. `.kiro/settings/mcp.json` SHALL register the server as `tetherkit`, next to `playwright`:
   - `command: node`;
   - `args: ["tetherkit-mcp/dist/server.mjs"]`, resolved from the workspace root, which is where Kiro launches servers;
   - `env.TETHERKIT_RELAY_URL = ws://localhost:8797/tether-signal`.
2. THE committed config SHALL contain no secrets.

### Requirement 14 — End-to-end test and CI

#### Acceptance Criteria

1. `pnpm test:mcp` SHALL run a Playwright test that does the following:
   1. Opens the tether-deck host.
   2. Starts `tetherkit-mcp` over stdio with the MCP client SDK.
   3. Calls `join_room` with the host's pairing URL.
   4. Checks that the link happened within 1 s.
   5. Calls `send_action slide_next`, checks that the host shows 2/5, and checks that `get_feedback` holds the new `slideIndex` and the host's vibration pattern.
   6. Checks one invalid call (`isError: true`).
   7. Calls `leave_room`.
2. CI SHALL run `pnpm test:mcp` after `pnpm build`.

### Requirement 15 — Documentation

#### Acceptance Criteria

1. `docs/MCP.md` SHALL explain the setup, the tools, and the two acceptance runs with their numbers, in under one printed page.
2. `THIRD_PARTY_NOTICES.md` SHALL list every new dependency (`@modelcontextprotocol/server`, `zod`, `ws` for this package).
3. README.md SHALL link to `docs/MCP.md`.

### Requirement 16 — Acceptance runs (done last)

#### Acceptance Criteria

1. **phantom-beam.** With the relay and phantom-beam dev servers running locally:
   1. The Playwright MCP opens the host page and reads the pairing URL.
   2. `tetherkit-mcp` joins with it.
   3. The agent starts a hunt with `send_action`.
   4. The agent banishes at least one ghost. A full win is a bonus, not required.
   - During the hunt, the agent SHALL use only phone-side signals: `emfIntensity`, the `syncState` lock and progress fields, and the vibration and audio log. It SHALL NOT read the host page.
   - The host page SHALL be read again only afterwards, to confirm the result.
   - THE report SHALL give numbers: time to the first banish, the number banished, the maximum EMF, lock acquisitions, total hold time, vibration events, final sanity and score, and the result.
2. **tether-deck.** The agent SHALL join, go to slide 3 with actions, then aim the laser (set the pose and hold primary). The Playwright MCP SHALL confirm on the host page that the slide counter shows 3 and that the laser is drawn.
3. **Docs.** The numbers from 16.1 and 16.2 SHALL appear in `docs/MCP.md`.
