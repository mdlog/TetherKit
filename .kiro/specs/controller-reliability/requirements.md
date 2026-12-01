# Requirements Document — controller-reliability

## Introduction

A review verified three reliability bugs in the phone controller and the link.

1. **(P1) A button pressed while the phone shows "Linking…" is lost without any feedback.**
   - `TetherController.sendAction()` returns false while the host hasn't acknowledged the link (`send()` drops everything but `hello` until `ack`). No caller checks the return value. For example, a NEXT tap during relay negotiation never reaches tether-deck.
   - A related gap: when an acknowledged P2P link fails and the controller switches to the relay, `acked` drops to false but `status` stays `connected`. Actions sent in that window are dropped while the UI says the phone is linked.
2. **(P1) Screen orientation is not handled.**
   - `screen.orientation`, `orientationchange` and `window.orientation` appear nowhere in the code, and no stylesheet has an orientation media query.
   - `orientationToPose` always aims with the device's top edge. In landscape, the gyro axes no longer match what the user sees.
   - The landscape layouts are untested.
3. **(P1) Latency on the relay is high, and fallbacks are unexplained.**
   - Over the relay from Indonesia to the US West relay, the production HUD showed about 266 ms, against the PRD target of ≤ 110 ms in relay mode (PRD.md:131).
   - A real phone fell back to the relay instead of P2P, and nothing recorded why. The host and controller keep only `relay: true`, and the fallback reason is discarded.
   - Only one public STUN server is configured (`tetherkit-core/src/config.ts:2`), and there is no TURN.
   - The HUD latency is an EMA that is not reset when P2P switches to the relay, so the first relay readings are mixed with P2P ones.

Scope: `tetherkit-core` (the controller, host, sensors, transport and UI kit), the two controller UIs, the relay only if TURN credentials are minted there (decision D3 in the design), the e2e checks, and `docs/TESTING.md` and `docs/DEPLOYMENT.md`.

## Glossary

- **Linked**: the host has acknowledged this controller's current `hello` with `ack`. Only then can messages other than `hello` be sent.
- **Linking**: running and expecting a link soon, but not linked. The statuses are `connecting`, `negotiating` and `reconnecting`, and the relinking that follows a P2P failure.
- **Reliable action**: a `ControlAction` message, such as NEXT, PREV, a mode switch, START HUNT or PLAY AGAIN, sent on the ordered and reliable control channel.
- **Hold input**: the primary button's held state, carried inside sensor frames. It is not an action.
- **Action queue**: a bounded, in-memory list of reliable actions made while linking.
- **TTL**: the time-to-live of a queued action. After it, the action is never sent.
- **Screen angle**: the screen's rotation from its natural orientation, one of 0, 90, 180 or 270. The W3C defines it as counter-clockwise.
- **Fallback**: switching a phone link from P2P to the WebSocket relay.
- **ICE candidate types**: `host` (local address, possibly an mDNS `.local` name), `srflx` (public address learned from STUN), `prflx` (learned from the peer during checks) and `relay` (allocated on a TURN server).
- **STUN / TURN**: STUN tells a browser its public address. TURN relays media and data when no direct path exists.

## Requirements

### Requirement 1 — Reliable actions made while linking are queued

**User Story:** As a presenter, I want a NEXT tap made while my phone is still linking to take effect once it links, so that taps are never silently lost.

#### Acceptance Criteria

1. WHILE the controller is linked, `sendAction()` SHALL send the action at once and report `sent`.
2. WHILE the controller is linking, `sendAction()` SHALL add the action to the action queue and report `queued`. The queue holds at most 8 actions by default, each with a TTL of 6000 ms by default. Both values are app-configurable.
3. IF the queue is full, THEN `sendAction()` SHALL refuse the new action and report `rejected` with the reason `queue-full`. Queued actions SHALL NOT be dropped to make room.
4. IF the controller is not running (`idle`) or has stopped after a fatal error, THEN `sendAction()` SHALL report `rejected` with the reason `not-connected`, and SHALL NOT queue.
5. WHEN the controller becomes linked, THE controller SHALL first discard queued actions whose TTL has passed, then send the rest in the order they were made, each at most once.
6. WHEN an action's TTL passes while it is still queued, THE controller SHALL remove it and SHALL NOT send it later.
7. EVERY queued action SHALL end in exactly one of these outcomes: `sent`, `expired`, or `dropped`. `dropped` covers `disconnect()`, a fatal error, and an action replaced by a newer one of the same kind (decision D2: zoom). THE controller SHALL emit an event for each outcome.
8. IF sending fails while the queue is flushed, THEN THE controller SHALL stop flushing and keep the unsent actions in order, still subject to their TTL.
9. Sensor frames and the hold input SHALL NOT be queued. When the link comes up, the next forced pump sends the current pose and held state, as it does today.
10. An app SHALL be able to turn the queue off (`actionQueue: false`). `sendAction()` then reports `rejected` with the reason `not-linked` while linking.

### Requirement 2 — The phone shows when the link isn't ready

**User Story:** As a phone user, I want to see when my taps can't take effect yet and what happened to them.

#### Acceptance Criteria

1. `ControllerState` SHALL expose `linked: boolean`, which is true exactly when the host has acknowledged the current link, and `queuedActions: number`.
2. WHEN a link that was acknowledged stops being acknowledged, for example during the relay switch after a P2P failure, THE controller SHALL set `status` to `negotiating` until the new `ack` arrives.
3. WHILE the controller is not linked, both controllers SHALL mark their action buttons as waiting for the link with a visible style that does not rely on colour alone. They SHALL keep the buttons operable, so that taps can be queued.
4. WHILE the controller is not linked, hold buttons (HOLD TO LASER, HOLD TO ORBIT, HOLD: UV SURGE) SHALL be disabled, with a sub-label saying they are waiting for the link.
5. WHEN an action is queued, sent from the queue, expired or rejected, THE UI kit SHALL show a short notice with `role="status"`. Examples: "Linking… 1 tap queued", "Sent 2 queued taps", "1 tap was not sent: the link took too long", "Too many taps queued". A refusal or expiry SHALL also give a short haptic or audio cue through `FeedbackDispatcher`.
6. THE notice SHALL NOT change the layout, so it never causes page scrolling or hides a main action.

### Requirement 3 — Aiming follows the screen orientation

**User Story:** As a player holding the phone sideways, I want the beam to move the way I tilt and turn, as it does upright.

#### Acceptance Criteria

1. THE controller SHALL read the screen angle from `screen.orientation.angle`. Where that is missing, it SHALL use `window.orientation`, mapping −90 to 270, which covers iOS Safari before 16.4. It SHALL normalise the result to 0, 90, 180 or 270.
2. THE controller SHALL update the angle on `screen.orientation` `change`, with `orientationchange` as the fallback.
3. THE sensor pipeline SHALL aim with the screen's top edge and measure roll against the screen's right edge, both derived from the device axes and the screen angle.
4. WHEN the screen angle changes, THE pipeline SHALL recenter quietly on the next sample (no haptic, no `recenter` action) and reset its filters, so that rotating the phone never makes the aim jump.
5. FOR every screen angle, recentering SHALL make the next frame with the same orientation exactly (0, 0, 0). This extends property P2 to all four angles.
6. FOR every screen angle, turning the phone about the vertical by δ SHALL give `nx = −δ/35°`, and tilting the screen's top edge up by ε SHALL give `ny = +ε/35°`, within the clamp. This is the same convention as portrait.
7. Touch-trackpad input SHALL keep using screen coordinates, which already follow the orientation.

### Requirement 4 — Landscape layouts

**User Story:** As a phone user, I want both controllers to work when my phone is sideways.

#### Acceptance Criteria

1. tether-deck and phantom-beam SHALL each have a landscape layout for phone-sized landscape viewports (height ≤ 500 px). Both modes of tether-deck and every game phase of phantom-beam SHALL be usable.
2. `pnpm test:layout` SHALL also check 640×360, 844×390 and 932×430. It SHALL pass at those sizes with the same rules as portrait: no page scroll, the status bar fits, every status-bar button is on screen, the badge is not cut off, the main actions are fully visible, and every icon button has a name.
3. Landscape layouts SHALL respect `env(safe-area-inset-left)` and `env(safe-area-inset-right)`.
4. IF a future app cannot offer a usable landscape layout, THEN THE UI kit SHALL provide a "Turn your phone upright" overlay that the app can switch on. Neither current app uses it (decision D5).

### Requirement 5 — The fallback reason is recorded

**User Story:** As a developer, I want to know why a phone didn't get P2P, so that I can fix the network setup instead of guessing.

#### Acceptance Criteria

1. EACH WebRTC session SHALL record, from its start:
   - the ICE gathering state and the time gathering completed;
   - the local candidate counts by type and protocol, and how many local candidates are mDNS names;
   - the remote candidate counts by type and protocol, from trickled candidates and from the remote description;
   - up to 5 ICE candidate errors (error code and STUN or TURN server URL);
   - the latest `iceConnectionState` and `connectionState`.
2. WHEN the host's link falls back, THE host SHALL record:
   - the reason (`p2p-timeout`, `ice-failed`, `ice-disconnected`, `offer-failed`, `signaling-error`, `webrtc-unsupported`, or a channel close);
   - who decided (`host`, or `phone` through `use_relay`);
   - the time from the start of negotiation to the fallback;
   - the session record from 5.1;
   - how many STUN and TURN servers are configured.
3. WHEN P2P succeeds, THE host SHALL record the selected candidate pair's local and remote candidate types and protocol (from `getStats()`), so that a TURN-relayed P2P link is distinguishable from a direct one.
4. THE records SHALL NOT contain IP addresses, ports, mDNS names, candidate foundations or credentials. Only types, protocols, counts, states, times, error codes and configured server URLs (without credentials) may be stored.
5. THE host SHALL keep the last 5 link records for the page session.

### Requirement 6 — The HUD explains the link

**User Story:** As a developer or judge, I want the desktop HUD to say why the link is on the relay, and to give honest latency numbers.

#### Acceptance Criteria

1. THE `TelemetryHud` SHALL have a "Link details" control (`aria-expanded`). When opened, it SHALL show:
   - the transport and, for a relay link, the fallback reason in plain words and who decided it;
   - the time to fallback;
   - the ICE state at fallback;
   - the local and remote candidate counts by type;
   - the configured STUN and TURN counts;
   - any ICE errors;
   - one hint line, chosen from the rules in the design.
2. FOR a P2P link, the details SHALL show the selected pair's candidate types, for example "direct (host ↔ host)" or "via TURN (relay)".
3. THE host SHALL keep the last 60 RTT/2 latency samples of the current link. The details SHALL show their median (p50), p95, minimum and count next to the smoothed HUD value.
4. WHEN the transport of the active link changes, THE host SHALL reset the smoothed latency and the samples.
5. WHEN the relay is forced with the e2e P2P block, THE details SHALL show a fallback reason within 1 s of the fallback.

### Requirement 7 — ICE servers from the environment

**User Story:** As an operator, I want to add STUN or TURN servers without editing code.

#### Acceptance Criteria

1. BOTH apps SHALL read `VITE_ICE_SERVERS` (a JSON array of `RTCIceServer`) at build time, as today, and pass it to the host and the controller.
2. `parseIceServers` SHALL never throw. It SHALL accept only entries whose `urls` is a string or a non-empty array of strings using the `stun:`, `turn:` or `turns:` scheme. `username` and `credential` SHALL be strings of at most 512 characters, and other fields SHALL be dropped. IF anything is invalid, THEN it SHALL log one warning and use the default list.
3. BECAUSE `VITE_*` values are public in the built bundle, the docs SHALL NOT tell operators to put long-lived TURN credentials in `VITE_ICE_SERVERS`.
4. NO credentials SHALL be committed. The `.env.example` files SHALL contain only placeholders.

### Requirement 8 — TURN with short-lived credentials (decision D3)

**User Story:** As an operator, I want TURN for networks where P2P fails, without publishing a TURN secret.

#### Acceptance Criteria

1. WHERE the relay is configured with a TURN provider (`TURN_PROVIDER` plus that provider's secret variables), THE relay SHALL mint short-lived TURN credentials (TTL ≤ 1 h by default) for each host that registers and each phone that joins, and send them as `iceServers` with `room_created` and `joined`.
2. THE host and the controller SHALL use the configured ICE servers plus the relay-issued ones for every WebRTC session.
3. THE TURN provider secret SHALL exist only in the relay's environment. It SHALL never appear in logs, responses, the client bundle or the repo.
4. IF minting fails or no provider is configured, THEN THE relay SHALL send no `iceServers`, and pairing SHALL work as today.
5. `docs/DEPLOYMENT.md` SHALL explain how to add a TURN service: which providers support short-lived credentials, the variables for each, and how to confirm in the HUD details that TURN is used ("via TURN").

### Requirement 9 — Honest latency numbers

#### Acceptance Criteria

1. `docs/TESTING.md` SHALL contain a latency table with these columns: path, PRD target, measured p50 and p95, setup (devices, network, relay region), date, and how it was measured.
2. THE table SHALL have rows for P2P on the same Wi-Fi (target ≤ 35 ms), relay over 4G/5G (target ≤ 110 ms) and relay from Indonesia to US West (target ≤ 110 ms).
3. ONLY cells measured by the agent itself SHALL be filled in, with the exact setup. Real-device cells SHALL stay empty for the owner. Extra rows measured on one machine SHALL be labelled as lower bounds, not real-device numbers.
4. `docs/TESTING.md` SHALL include a short procedure for measuring from the HUD:
   1. link;
   2. hold still for 60 s;
   3. open Link details;
   4. read p50 and p95;
   5. note the transport, the pair types and the network.
5. WHERE a measured number misses its PRD target, the doc SHALL say so and give the cause.

### Requirement 10 — Protocol, compatibility and size

#### Acceptance Criteria

1. THE requirement changes SHALL go into `.kiro/specs/tether-protocol/` before the code: orientation (Req 5), fallback diagnostics (Req 3), queued actions and the `linked` state (Req 6), landscape sizes (Req 13), and, for D3, `iceServers` in the signaling contract.
2. THE TetherProtocol DataChannel messages SHALL NOT change. The queue reuses `ControlAction`, and the diagnostics stay on the host.
3. A new signaling field (`iceServers`) SHALL be optional, so that old clients and old relays keep working.
4. THE minified, gzipped `tetherkit-core` entry SHALL stay below 25 KB (`pnpm size`). THE `tetherkit-core/react` size SHALL be reported before and after.

### Requirement 11 — Correctness properties

#### Acceptance Criteria

1. THE following properties SHALL be implemented with fast-check and pass under `pnpm test`:
   - **P2 (extended)**: calibration identity holds for screen angles 0, 90, 180 and 270, and the first sample after an angle change outputs (0, 0, 0).
   - **P16 Action queue**: for any sequence of enqueues, clock advances, link up and down, and failed sends:
     - delivered actions keep the order they were made in;
     - no action is delivered twice;
     - no action is delivered after its TTL;
     - the queue never holds more than its bound;
     - every accepted action resolves exactly once (sent, expired or dropped).
   - **P17 Orientation remap**: Req 3.6 holds for all four angles, and `normalizeScreenAngle` returns only 0, 90, 180 or 270 for any input.
   - **P18 Diagnostics and ICE config**: the candidate summariser never throws and its output never contains an IPv4 or IPv6 address, port or `.local` name from its input. `parseIceServers` never throws and returns only well-formed servers.
2. EACH property SHALL include a non-vacuity guard where the interesting case could be skipped, for example that some actions really expired and some were really flushed.

### Requirement 12 — Acceptance checks

#### Acceptance Criteria

1. `pnpm test` (including P2, P16, P17 and P18), `pnpm typecheck`, `pnpm build` and `pnpm size` SHALL pass.
2. `pnpm test:layout` SHALL pass in portrait and in landscape for both apps.
3. A new `pnpm test:link` (Playwright, `e2e/`) SHALL check two things:
   - With P2P blocked, a NEXT tap made while the phone shows "Linking…" reaches tether-deck exactly once after the link (the slide goes from 1/5 to 2/5), and the phone shows the queued and sent notices.
   - The host's Link details show a fallback reason.
4. THE same NEXT-during-Linking flow SHALL also be shown with the Playwright MCP, with screenshots of the phone while linking, the desktop after the link, and the HUD details.
5. THE agent's own latency measurements SHALL be recorded as in Requirement 9.
