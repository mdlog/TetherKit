# Design Document — tether-protocol

## Overview

The core is split into five layers. Each layer depends only on the layers below it:

```
react/      hooks + UI kit (PairingCard, VirtualPhoneEmulator, TelemetryHud, ConnectScreen, TouchPad, HoldButton, EdgeGlow, PoseDot)
host.ts / controller.ts   session state machines
transport/  SignalingClient · RtcSession · BroadcastLink · signal-types (shared with relay)
protocol/   types · codec · FrameOrderGuard          sensors/  math · pipeline · touch · environment · orientation-source
                                                     feedback/ vibration · synth · dispatcher · wake-lock · throttle
```

Sensor frames never pass through React state. Apps read `host.getLatestFrame()` in their own `requestAnimationFrame` loop.

## Architecture

### Topology

```mermaid
flowchart LR
  subgraph Desktop
    H[TetherHost] -->|BroadcastChannel| E[Emulator iframe /control?emu=]
  end
  subgraph Phone
    C[TetherController]
  end
  H <-->|WSS signaling + relay_frame| R[(signaling-relay)]
  C <-->|WSS| R
  H <-.->|WebRTC: tether-sensor unordered / tether-control ordered| C
```

### Connection state machine

```mermaid
stateDiagram-v2
  [*] --> connecting: start()
  connecting --> waiting: room_created
  waiting --> negotiating: peer_ready (offer + 2 DataChannels)
  negotiating --> connected: channels open + hello/ack (P2P)
  negotiating --> connected: 4000 ms timeout → use_relay + hello/ack (RELAY)
  connected --> connected: ICE failed → use_relay
  connected --> waiting: peer_left / 6 s silence
  waiting --> connected: emulator hello (EMULATOR)
```

The Controller mirrors it: `connecting → negotiating → connected`, plus `reconnecting` (WS dropped, backoff 1→8 s), `host-left` and `error` (fatal codes `ROOM_NOT_FOUND`, `BAD_TOKEN`, `ROOM_FULL`, `REPLACED`, `ROOM_EXPIRED`, `ROOM_CLAIMED`, `UNPAIRED`).

`ControllerState.linked` is true exactly while the current `hello` is acknowledged. When an acknowledged link loses its `ack` (the relay switch after a P2P failure), the Controller goes `connected → negotiating` until the next `ack`, so the badge says LINKING… instead of claiming a link. Reliable actions made while linking go into a bounded action queue (8, 6 s TTL) that is drained in order on `ack`, before the forced sensor pump; see `.kiro/specs/controller-reliability/design.md`.

### Active link selection (Host)

The Host tracks two sources, `remote` (P2P or relay) and `emulator`. A `hello` always makes its source active and resets the seq guard. Messages from a non-active source are ignored while the active source is fresh (seen < 6 s ago). When the active source goes stale or closes, the other live source takes over.

## Components and Interfaces

| Module | Responsibility |
| --- | --- |
| `protocol/types.ts` | `SensorFrame`, `ControlAction`, `FeedbackEvent`, `HelloMessage`, `HelloAck`, `Ping/Pong`, `StatusMessage` |
| `protocol/codec.ts` | `encodeMessage`, `decodeMessage` (never throws, clamps, 4096-char cap) |
| `protocol/seq-guard.ts` | `FrameOrderGuard.accept(seq)` |
| `sensors/math.ts` | `wrapDeltaDegrees`, `orientationToPose`, `AxisSmoother`, clamps |
| `sensors/pipeline.ts` | `SensorPipeline.calibrate/process` |
| `sensors/touch.ts` | `TouchTrackpad.move/set/reset` |
| `sensors/environment.ts` | platform / in-app browser detection, `requestOrientationPermission()` |
| `feedback/*` | `sanitizeVibrationPattern`, `TactileSynth`, `FeedbackDispatcher`, `WakeLockManager`, `FeedbackThrottle` |
| `transport/*` | `SignalingClient`, `RtcSession`, `BroadcastLink`, relay wire types |
| `react/LinkedBurst.tsx`, `react/LinkedFlash.tsx` | Link-confirmation moment on desktop and phone (Req 12). UI only: no protocol change |
| `react/ControllerStatusBar.tsx` | Phone status bar: full status badge plus 44 px SVG icon buttons (haptic test, mute, gyro/touch, recenter), fits 320–430 px (Req 13). UI only: no protocol change |
| `host.ts` | `TetherHost` (room, negotiation, fallback, emulator, latency/Hz metrics) |
| `controller.ts` | `TetherController` (gesture-bound connect, 60 Hz pump, hello/ack, feedback) |

### Signaling contract (`transport/signal-types.ts`)

Client → server: `register_host {app, resume?: {roomId, hostKey}}`, `join_room {roomId, token?, resume?}`, `reopen_pairing` (host only), `signal_offer|signal_answer|signal_ice {data}`, `use_relay {reason?}`, `relay_frame {ch, d}`, `ping`.
Server → client: `room_created {roomId, hostKey, token?, app, resumed, ttlSec, pairing, iceServers?}`, `joined {roomId, app, resume?, iceServers?}`, `pairing_opened {roomId, token}`, `pairing_claimed`, `pairing_refused {reason: 'claimed' | 'bad_token' | 'retired_code'}`, `peer_ready`, `peer_left {role}`, forwarded signals, `use_relay`, `relay_frame`, `pong`, `error {code, message}`.

Error codes add `ROOM_CLAIMED` (the room already has its phone) and `UNPAIRED` (the host paired a different phone). `ROOM_FULL` is no longer sent but stays in the union for old relays.

`iceServers` is optional: a relay with a TURN provider sends short-lived TURN credentials there, and clients validate them with `parseIceServers` and add them to their configured servers. Old clients ignore it, and without it pairing works as before.

Pairing is single-use: the first join of a pairing window claims the room and gets a resume secret; afterwards only that secret admits anyone. The full decision table, threat model and compatibility matrix are in `.kiro/specs/pairing-security/design.md`.

## Data Models

### Wire formats
- SensorFrame (60 Hz, about 50 bytes): `[1,"s",seq,ts,src(0 gyro|1 touch),nx,ny,roll,held(0|1)]`. Angles are quantized to 1e-4 and `ts` to 0.1 ms.
- Every other message is a JSON object with `v: 1` and `type`.

### Sensor math
- W3C Euler `(α, β, γ)`, Z-X'-Y''. The device +Y (top edge) in world space is `f = (−sinα·cosβ, cosα·cosβ, sinβ)`.
- `yaw = atan2(fx, fy)`, `pitch = asin(fz)`. Roll is the signed angle of the device +X axis around `f`, measured against the horizontal reference `h = normalize(fy, −fx, 0)`.
- `nx = clamp(wrap(yaw − yaw0)/35°)`, `ny = clamp((pitch − pitch0)/35°)`, `roll = clamp(wrap(roll − roll0)/45°)`, then a One Euro filter per axis.
- One Euro: `a(fc, dt) = 1 / (1 + 1/(2π·fc·dt))`, speed `ẋ` smoothed at 1 Hz, cutoff `fc = 1 Hz + 8·|ẋ|`, output `x̂ = a·x + (1 − a)·x̂`, and `dt` from `event.timeStamp` clamped to [1, 100] ms. Each output is a convex combination, so the [-1, 1] bound holds by construction.
- Measured at 60 Hz (offline comparison, `docs/TESTING.md`): a step reaches 90 % in 33 ms (the old EMA needed 100 ms), the lag following a 90°/s turn is 6 ms (old: 31 ms), and still-hand jitter is about half.
- Gyro frames are sent from the `deviceorientation` handler itself. The 60 Hz timer only covers touch input and keepalives, and unforced sends are capped at 60 Hz.

## Correctness Properties

*A property is a characteristic that should hold for all valid executions. Each one below is implemented with fast-check in the test file named in its row.*

| # | Property | Validates | Test file |
| --- | --- | --- | --- |
| P1 | **Angle wrapping bounds**: for any a, b in [0, 360), `wrapDeltaDegrees(a, b)` ∈ [−180, 180), `wrap(a, a) = 0`, `b + wrap(a, b) ≡ a (mod 360)`, and it stays finite for any input | 5.2 | sensor-math |
| P2 | **Calibration identity**: after `calibrate(s)`, `process(s)` = (0, 0, 0) for every screen angle (0, 90, 180, 270). Recentering after arbitrary motion re-zeroes, and the first sample after a screen-angle change is (0, 0, 0) | 5.1, 5.8 | sensor-math |
| P3 | **Normalized output clamp**: for any sample stream (NaN, ±∞, 1e308…), the gyro pipeline and touch trackpad outputs are finite and in [−1, 1] | 5.4 | sensor-math |
| P4 | **No boundary jump**: a real rotation of δ ∈ [−20°, 20°] from any α₀ gives `nx = −δ/35` even when α wraps | 5.2 | sensor-math |
| P5 | **Sensor frame round-trip**: `decode(encode(f))` keeps seq/source/held exact and nx/ny/roll within 5e-5. Frames are ≤ 80 chars | 6.1 | protocol |
| P6 | **Decoder robustness**: for any string / JSON / near-miss envelope, `decodeMessage` returns null or a well-formed message | 6.4 | protocol |
| P7 | **Normalization stability**: after one encode/decode cycle, further cycles are the identity | 6.4 | protocol |
| P8 | **Monotonic sequence guard**: accepted seqs strictly increase and stale frames are always rejected | 6.2 | protocol |
| P9 | **Vibration sanitizer**: output ≤ 10 integer entries in [0, 1000] with sum ≤ 10 000, idempotent, valid patterns unchanged | 8.1 | feedback |
| P10 | **Feedback throttle**: accepted offers are ≥ 66 ms apart, and a 60 Hz caller always gets a send within heartbeat + 1 frame | 8.4 | feedback |
| P11 | **One Euro filter**: the output stays within the range of its inputs for any timestamps (NaN, duplicate, backwards), settles on a held value within 1 s, and lags a fast turn (≥ 1.5 units/s) less than the old EMA | 5.3, 5.4 | sensor-math |
| P12 | **Single-use pairing**: in any random sequence of joins (current or old token, code only, guessed tokens), disconnects, host reloads and reopens, each pairing window admits at most one device by claim; after the claim only that device's resume secret admits anyone | 1.4, 1.5 | `signaling-relay/tests/pairing.pbt.test.ts` |
| P13 | **Resume secret binds to its device**: tokens, host keys, codes, revoked secrets, other rooms' secrets and random strings never admit to a claimed room | 1.3, 1.5 | `signaling-relay/tests/pairing.pbt.test.ts` |
| P14 | **Reopen invalidates**: after `reopen_pairing` the old code gives `ROOM_NOT_FOUND`, the old token with the new code gives `BAD_TOKEN`, the revoked secret never admits, and the attached phone got `UNPAIRED` | 1.6, 1.7 | `signaling-relay/tests/pairing.pbt.test.ts` |
| P15 | **Client IP**: for any client-controlled prefix followed by `n` proxy-appended addresses, `x-forwarded-for` with `n` hops derives the first appended address; `x-real-ip` and `fly-client-ip` derive their header whatever else is sent; `socket` always derives the socket address; the result is always a valid IP | 10.2 | `signaling-relay/tests/client-ip.pbt.test.ts` |
| P16 | **Action queue**: for any sequence of enqueues, clock advances, link up with a flaky send, link down and clears: delivered actions keep their order, none is delivered twice or after its TTL, the queue never exceeds its bound, and every accepted action resolves exactly once (sent, expired or dropped) | 6.6 | `tetherkit-core/tests/action-queue.pbt.test.ts` |
| P17 | **Orientation remap**: for each screen angle, turning by δ about the vertical gives `nx = −δ/35` and tilting the screen's top edge up by ε gives `ny = ε/35`; `normalizeScreenAngle` returns only 0, 90, 180 or 270 for any input | 5.7 | sensor-math |
| P18 | **Diagnostics and ICE config**: `summarizeCandidate` never throws and its output never contains an IP address, port or `.local` name from its input; `parseIceServers` never throws and returns only well-formed servers | 3.6, 3.8 | `tetherkit-core/tests/diagnostics.pbt.test.ts` |

P12–P15 were added on 2026-12-01 from the pairing-security spec, and P16–P18 (with P2 extended) from the controller-reliability spec; both edits were made by Claude Code after the Kiro credits ran out, following the Kiro-written specs. P1–P11 and P16–P18 live in `tetherkit-core/tests`, P12–P15 in `signaling-relay/tests`.

## Error Handling

- Malformed or oversized messages are dropped (`decodeMessage` → null). The relay answers `BAD_MESSAGE`.
- WebRTC setup errors → relay. ICE `failed`, or `disconnected` for more than 2.5 s → relay.
- Signaling socket loss: the Host reconnects with exponential backoff (1→10 s) and resumes the room with its host key. The Controller reconnects (1→8 s) with its resume secret (kept in `sessionStorage` under `tetherkit:pair:<roomId>`, and in memory), and again immediately on `visibilitychange → visible`.
- Fatal relay errors (`ROOM_NOT_FOUND`, `BAD_TOKEN`, `ROOM_CLAIMED`, `UNPAIRED`, `REPLACED`, `ROOM_EXPIRED`) stop Controller reconnects and show a human-readable message on the connect screen. `UNPAIRED`, `ROOM_NOT_FOUND` and `ROOM_EXPIRED` also delete the stored resume secret.
- Wake Lock, Vibration and Battery APIs are best-effort and never throw into app code.

## Testing Strategy

- **Property-based tests** (fast-check, ≥ 100 runs, 2000 for decoder and sanitizer): P1–P11. They run on every save of `tetherkit-core/src/{protocol,sensors,feedback}` through the `run-core-pbt-on-edit` hook.
- **Relay suite** (`pnpm test`, `signaling-relay/tests`): P12–P14 as one model-based `fc.commands` test (≥ 200 runs, with counters that prove claims, refusals and reopens happened), P15, room-manager examples for each decision-table row, the rate limiter, config, and a socket-level test on a random port (origin check, frame cap, `/healthz`, claim → refuse → reopen, and 40 spoofed connections per client IP mode, where 31–40 get HTTP 429).
- **Pairing end-to-end** (`pnpm test:pairing`, Playwright): a second phone with the same QR is refused and the host shows it, the first phone reloads and rejoins, and "Pair a different phone" unpairs it and makes the old QR useless.
- **CI** (`.github/workflows/ci.yml`): install, typecheck, test, build, size, `test:layout`, `test:pairing` and the relay Docker build on every push to `main` and every pull request.
- **Link end-to-end** (`pnpm test:link`, Playwright): with P2P blocked, a NEXT tap made while the phone shows "Linking…" reaches tether-deck exactly once, the phone shows the queued and sent notices, a short TTL with a blocked relay shows "not sent", and the host's Link details show a fallback reason.
- **Phone layout** (Req 13): `pnpm test:layout` (Playwright, `e2e/`) checks both controllers at six portrait and three landscape phone sizes for page overflow, status-bar overflow, buttons outside the viewport, a truncated badge, a hidden main action and missing accessible names. The `check-phone-layout` hook runs it when controller UI files are saved. Req 13 is UI only, so it has no protocol property.
- **End-to-end** (manual or Playwright, documented in `docs/TESTING.md`): emulator path, real P2P between two browser contexts, forced ICE failure → relay in about 4.9 s, and the phantom-beam full hunt.
- **Bundle budget**: `pnpm size`, where the core must stay below 25 KB gzip.
