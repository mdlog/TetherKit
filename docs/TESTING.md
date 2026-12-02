# Testing

Every result below names the command that reproduces it. Results that no repo command reproduces yet are in the last two sections, labelled **manual**.

CI (`.github/workflows/ci.yml`) runs `pnpm install --frozen-lockfile`, `typecheck`, `test`, `build`, `size`, `test:layout`, `test:pairing`, `test:link`, `test:phantom` and the relay Docker build on every push to `main` and every pull request.

## Automated

```bash
pnpm test           # 129 core tests (P1–P11, P16–P18, host and controller link, synth context) + 103 relay tests (P12–P15, TURN, examples) + 3 deck tests (queued zoom) + 48 phantom-beam tests (game rules, haunting)
pnpm typecheck      # all 5 packages (core, relay, both apps, e2e)
pnpm build          # production builds + core bundle budget (fails above 25 KB gzip)
pnpm size           # core 16.3 KB gzip against the 25 KB budget
pnpm test:layout    # Playwright: phone layout at nine sizes, six upright and three sideways (below)
pnpm test:pairing   # Playwright: single-use pairing end to end (below)
pnpm test:link      # Playwright: taps made while linking, delivered once or expired, and the HUD's Link details (below)
pnpm test:phantom   # Playwright: phantom-beam's jar capture, scroll-free scares, the EMF panel at every size, the final wave, the hand voice's loudness (below)
pnpm --filter e2e shots:phantom [--quality high|low]   # 9 review screenshots of a hunt (not a test; exits 1 on a render error)
pnpm --filter e2e measure:latency …   # latency numbers for the table below (not a test)
```

| Suite | Properties |
| --- | --- |
| `tetherkit-core/tests/sensor-math.pbt.test.ts` | P1 angle wrapping, P2 calibration identity (for every screen angle, and after the angle changes), P3 output clamp (NaN/∞ inputs), P4 no jump across 0/360, P11 One Euro filter (bounded, settles, less lag than the old EMA), P17 pointing follows the screen angle (0/90/180/270) |
| `tetherkit-core/tests/action-queue.pbt.test.ts` | P16 queued actions: order kept, never delivered twice, never after expiry, bounded, every action resolved exactly once (`fc.commands` with a flaky link) |
| `tetherkit-core/tests/diagnostics.pbt.test.ts` | P18 candidate summaries never contain an address, port or `.local` name; `parseIceServers` never throws and returns only valid servers, with one warning for a bad config |
| `tetherkit-core/tests/{controller-link,host-link,rtc-diagnostics,link-details,latency,screen-angle,controller-orientation,rotate-hint}.test.ts` | The phone's queue and notices, the `RATE_LIMITED` retry, the host's link record and latency samples, ICE diagnostics with a fake peer connection, the Link details text and hints, relay-issued ICE servers, the screen-angle watcher, `RotateHint` CSS |
| `tetherkit-core/tests/protocol.pbt.test.ts` | P5 sensor round-trip, P6 decoder robustness (2000 runs), P7 normalization stability, P8 monotonic seq guard |
| `tetherkit-core/tests/feedback.pbt.test.ts` | P9 vibration sanitizer, P10 throttle interval + heartbeat |
| `tetherkit-core/tests/host.test.ts` | The host's pairing states driven with a fake signaling socket: open, claimed, reopened, resumed with and without a saved token, and a relay from before single-use pairing (the QR still shows) |
| `phantom-beam/tests/game.pbt.test.ts` | G1 EMF bounds + monotonicity, G3/G4 banish invariants and single ending under random play, G6 auto-walk, G7 precise 10° acquire / 14° hold lock cone |
| `phantom-beam/tests/realism.test.ts` (the realism pass, written outside Kiro) | R1: an entity is revealed at 8°, only glimpsed between 14° and 17°, and dark past 17°. Nothing is revealed past 18°. A lock holds anywhere inside its 14° hold cone. The SpotLight's cone matches the rules. R3: twitches stay within each kind's tilt, 0.15 m aside and 0.08 m up or down. They snap more than 2.5° in one frame, the Mimic most often, and hold still for a full second between snaps. Only the Mimic stutters, and only part of the time. |
| `phantom-beam/tests/{haunting,geiger,quality}.test.ts` (phantom-haunting, written outside Kiro) | Captured kinds and the jar shelf, the capture path's endpoints and swirl, every flicker and the Geiger glow at most 3 flashes a second, candles, the three waves (deadlines, the 2.5 s lull, a clock jump starting two waves in one step), the Matron (4 s of UV, one blink at half progress, no early win), the phone's wave cards (wave 1 announced again after PLAY AGAIN), a new phone's shelf with a desktop from the previous deploy (`caughtKinds`), the hand voice (`handVoiceOf`, `parseHandVoice` over `fc.anything()`, `handVoiceGain`) and each kind's voice on both screens, the banish pulse (at most 3 swells a second), and the adaptive quality governor (including a hidden tab that must not step it down) |
| `signaling-relay/tests/pairing.pbt.test.ts` | P12 single-use pairing, P13 a resume secret admits only its phone, P14 reopening invalidates the old code, token and secret. One model-based `fc.commands` test (300 runs of up to 40 joins, disconnects, host reloads and reopens) against the real `RoomManager` |
| `signaling-relay/tests/client-ip.pbt.test.ts` | P15 the rate-limit address can't be forged: any header prefix, every client IP mode (1000 runs each) |
| `signaling-relay/tests/room-manager.test.ts` | One example per row of the join decision table, host resume, the 30 s host grace, the 15 min expiry, signaling keepalives keeping a paired room alive through a 20-minute P2P talk, the retired-code cap, hashed secrets |
| `signaling-relay/tests/relay.test.ts` | Real sockets on a random port: `/healthz`, the origin check, the 4096-character frame cap, the 12 KB signal cap, claim → refuse → reopen over the wire, and **40 connections with forged `X-Forwarded-For` / `X-Real-IP` / `Fly-Client-IP` headers in each client IP mode: connections 31–40 get HTTP 429** |
| `signaling-relay/tests/{client-ip,config,rate-limiter}.test.ts` | Client IP examples and the IPv6 /64 key, config validation (`TRUST_PROXY` alone refuses to start; a bad `TURN_*` turns TURN off with a warning that names no secret), sliding window and token bucket with a fake clock |
| `signaling-relay/tests/turn.test.ts` | TURN minting with a mocked `fetch`: Cloudflare request shape, port-53 filter, coturn HMAC credential, per-room cache and refresh, one request for concurrent asks, 2 s timeout, error status and failure logged without the token or secret |

Three properties include **non-vacuity guards**: they assert that the random inputs really exercised the interesting case (throttle repeat sends, ghost banishes, and for P12–P14 claims, `ROOM_CLAIMED`, `BAD_TOKEN`, resume admits, reopens and retired-code refusals). The first version of the game property passed while never banishing a single ghost. See `docs/KIRO_WRITEUP.md`.

The relay tests were checked against the bugs they guard: putting back "a claimed room admits a join without credentials" fails P12–P14 with a two-step counterexample, and putting back "read the leftmost `X-Forwarded-For` entry" fails P15 and the `x-forwarded-for` 40-connection test.

Kiro hooks run these on save (`.kiro/hooks/run-core-pbt-on-edit.json`, `run-game-pbt-on-edit.json`).

## Pairing end to end (`pnpm test:pairing`)

Playwright (`e2e/tests/pairing.spec.ts`) starts the relay and the apps on free ports and walks tether-deck, where a QR on a projector is the real risk:

1. A phone scans the QR and links; the host then shows **no QR, no code, no "Show QR" and no "Copy link"**, only the link state and "Pair a different phone".
2. A second phone opens the same QR URL and is refused with "This desktop is already paired with another phone…"; the host shows "1 device was refused · just now". The first phone stays linked.
3. The first phone leaves (the host stays compact: "Phone disconnected, waiting for it to reconnect"), comes back and reloads, and rejoins each time without scanning (its resume secret).
4. "Pair a different phone" → confirm: the first phone shows "The desktop paired a different phone…", a new phone links with the new QR, and the old QR gets "Room not found or expired" while the host shows the refusal.

Every e2e spec fails on any uncaught page error or console error (`e2e/src/fixtures.ts`). Result: 1 passed in about 8 s.

## Taps while linking (`pnpm test:link`)

`e2e/tests/link.spec.ts` runs tether-deck with P2P blocked on the phone, so the link has to fall back to the relay:
1. NEXT tapped while the phone shows LINKING… is queued ("Linking… 1 tap queued"), is sent once when the relay link comes up ("Sent 1 queued tap"), and moves the desktop exactly one slide. HOLD TO LASER is disabled until then.
2. Within 1 s of the fallback, the desktop's **details** says `RELAY: <reason> (decided by desktop|phone)`.
3. With every relay frame also dropped, the queued tap expires after the real 6 s TTL ("1 tap was not sent: the link took too long"), and the desktop never moves. A 60 s TTL mutant fails this test.

Each run saves `link-phone-queued.png`, `link-host-details.png` and `link-phone-expired.png` to `e2e/screenshots/` (git-ignored). Copies from the final run are in [`docs/screenshots/`](screenshots/). Result: 2 passed in about 10 s.

## Browser checks with a repo command

| Scenario | Command |
| --- | --- |
| deck and phantom-beam: open host → room code shown; a phone joins with the QR link → `P2P` | `pnpm test:pairing`, `pnpm test:layout` |
| phantom-beam: a phone with ICE blocked links over `RELAY` and the badge says RELAY | `pnpm test:layout` |
| A second phone with the same QR is refused; the host shows the refusal (this replaces the old "previous phone shows *opened on another device*" row, which was the QR-reuse bug) | `pnpm test:pairing` |
| haptic capability: the status-bar haptic test is named "Test the vibration motor" when the Vibration API exists, otherwise "Test feedback: no vibration motor, audio and screen glow instead" (the second case with `navigator.vibrate` removed) | `pnpm test:layout` |
| no page errors / console errors in any run | every e2e spec (`e2e/src/fixtures.ts`) |
| Production: a reused QR token is refused and the host is told; 40 connections with forged headers are limited after 30 | `pnpm --filter signaling-relay probe --url wss://<relay>/tether-signal --origin <app origin>` (owner-run; results below) |

## Production acceptance (2026-12-01, after deploying `7a275a1`)

Run from one machine in Indonesia with the owner's go-ahead. Setup: Railway relay with `CLIENT_IP_SOURCE=x-real-ip` and `ALLOWED_ORIGINS` set to the two pages.dev origins; apps on Cloudflare Pages.

| Check | Command | Result |
| --- | --- | --- |
| Single-use pairing end to end on production (claim, second phone refused and shown on the host, leave and return, reload, "Pair a different phone", old QR refused) | `E2E_DECK_URL=https://tetherkit.pages.dev E2E_PHANTOM_URL=https://phantom-beam.pages.dev pnpm test:pairing` | **1 passed** (18.7 s); again after `TRUST_PROXY` was removed: **1 passed** (18.0 s) |
| A reused QR token on the production relay | `pnpm --filter signaling-relay probe --url wss://relay-production-87ec0386.up.railway.app/tether-signal --origin https://tetherkit.pages.dev` | Phone A claimed the room and got a resume secret. Phone B with the same token got `ROOM_CLAIMED`, and the host got `pairing_refused` `claimed`: **PASS** |
| 40 connections with random forged `X-Forwarded-For`, `X-Real-IP` and `Fly-Client-IP` (same command) | as above | **27 accepted, 13 refused with HTTP 429, the first at #28.** 3 connections were already used by the pairing check, so 30 per minute holds: **PASS** |

Because the forged `X-Real-IP` didn't get around the limit, Railway's edge does overwrite that header, so `x-real-ip` stays the source. Before this change, a local relay with `TRUST_PROXY=1` let 40 of 40 forged connections through.

## Manual: scripted browser run before submission

**Manual.** This run used Playwright driving system Chrome against the dev servers with scripts that are not in the repo, so no repo command reproduces it yet.

| Scenario | Result |
| --- | --- |
| deck: Virtual Phone → HUD `EMULATOR` | ✅ |
| deck: drag pad → laser drawn on canvas (≈2 100 lit pixels) | ✅ |
| deck: NEXT on phone → desktop `2/5`, phone shows the new title + notes | ✅ |
| deck: mode switch from phone → 3D inspector, orbit drag | ✅ |
| deck: a context with ICE blocked → `RELAY` after ≈4.9 s, NEXT works | ✅ |
| phantom: Virtual Phone → START HUNT from phone → scripted aim → reveal, LOCKED, UV Surge → **AREA PURIFIED** on both screens (≈20 s) | ✅ |
| phantom: EMF events received on phone ≤ 15/s (max 11/s observed) | ✅ |
| phantom: PLAY AGAIN on phone restarts desktop | ✅ |
| v2 — "Linked!" burst on desktop + full-screen flash on phone (both apps) | ✅ |
| v2 — auto-walk: ~1.45 m in the first 2.5 s, DEPTH HUD, **0 m** while UV Surge is held | ✅ |
| v2 — phone light: `is-uv is-locked` at opacity ≈ 0.85 while surging; `is-touch` red throb on contact | ✅ |
| v2 — jump scare on desktop and phone after ~23 s of idling (ghost reached the player) | ✅ |
| lock precision — acquisition inside 10°, retained to 14°; 74 px reticle and 140 px progress bar (the cone itself is property G7 in `pnpm test`) | ✅ |
| lock haptic — browser vibration spy recorded `[35,35,95]` on acquisition and `28`/`38`/`48` ms at 25/50/75% charge | ✅ |
| positional voice for an active ghost (pan/proximity from `ghostVoices`): needs ears | ✅ |

**Manual.** Balance after auto-walk (a one-off headless simulation of `stepGame`, UV pressed only when LOCKED; the script is not in the repo):

| Player | Result | Time | Walked |
| --- | --- | --- | --- |
| Perfect aim, 0.6 s reaction | won 4/4 | 18.9 s | 8.3 m |
| 3 s reaction | won 4/4 | 24.7 s | 12.7 m |
| 5 s reaction, ±6° wobble | won 4/4 | 32.4 s | 18.5 m |
| Idle | lost (sanity) | 26.1 s | 15.1 m |
| Random sweep with UV held | lost (sanity) | ≈ 51 s | 0 m |

**Manual, after the realism pass (2026-12-02).** The beam was narrowed, so a one-off simulation (not in the repo) tested players who have to *find* each entity. Each player sweeps ±40° until an entity is revealed, waits out a reaction time, then aims at it and holds UV while it is locked. 20 seeds per player type, at the new cones (14° and 17°) and the old ones (26° and 37°):

| Player | New cones | Old cones |
| --- | --- | --- |
| Sweep 60°/s, 0.6 s reaction | won 20/20, 42.3 s | won 20/20, 39.4 s |
| Sweep 30°/s, 1.5 s reaction, ±6° wobble | won 20/20, 44.4 s | won 20/20, 42.7 s |
| Sweep 15°/s, 3 s reaction, ±6° wobble | won 20/20, 54.4 s | won 20/20, 52.0 s |

Dev-only hooks used by the scripted run (stripped from production builds): `window.__tetherController` (phone page) and `window.__phantomEngine` (phantom host).

## Orbit responsiveness (after real-phone feedback)

**Manual.** A one-off offline filter comparison at 60 Hz (normalized units, 1 unit = 35°; the script is not in the repo; the bounds and the lag claim are property P11 in `pnpm test`):

| Filter | Step to 90 % | Lag at 45°/s | Lag at 90°/s | Still-hand jitter (σ) |
| --- | --- | --- | --- | --- |
| EMA α 0.35 (before) | 100 ms | 31 ms | 31 ms | 0.00106 |
| **One Euro 1 Hz / β 8 (now)** | **33 ms** | **9 ms** | **6 ms** | **0.00055** |

**Manual.** The browser check used synthetic `deviceorientation` events at 60 Hz, P2P on one machine:
- A 20° turn reached 90 % on the desktop in about 25 ms.
- Pressing ORBIT re-zeroed the pose (`nx` went 0.571 → 0).
- Turning another 20° while holding gave the full range again (`nx` 0.571).

The host slerp went from τ ≈ 55 ms to ≈ 33 ms.

## Phone layout check (`pnpm test:layout`)

Playwright (`e2e/`) starts the relay and both apps on free ports, pairs a mobile browser context with each desktop page, and measures the phone page at 320×568, 360×640, 375×667, 390×844, 412×915 and 430×932, and sideways at 640×360, 844×390 and 932×430. It fails on page scrolling, a status bar wider than the screen, a status-bar button off-screen, a cut-off badge, a hidden main action or a button without an accessible name. phantom-beam runs in the lobby, in a hunt, over RELAY (P2P blocked), during a jar capture, on the result screen when the hunt ends and with the RECONNECTING… badge; tether-deck runs on the slides screen and in the 3D inspector. The hunt clock moves at most 0.1 s per rendered frame, so on a CI runner with software WebGL the 90 s hunt takes minutes: against the e2e stack (Vite dev builds) the test jumps the clock to the last 2 s through the dev-only engine hook; against production it waits.

| Run | Result |
| --- | --- |
| Before the fix (`a6b61c5`, revert of the outside quick fix) | 6/30 cells ok. Every phantom-beam cell failed; the page was 437–567 px wide ([`layout-guard-red.txt`](layout-guard-red.txt)) |
| After the fix | 30/30 cells ok in 26.4 s ([`layout-guard-green.txt`](layout-guard-green.txt)) |
| Sideways sizes, deck inspector and phantom result added, before the landscape CSS (controller-reliability) | 58/63 cells ok. The deck overlapped its notes and hid NEXT and ZOOM +; the phantom hunt scrolled at 640×360 ([`layout-landscape-red.txt`](layout-landscape-red.txt)) |
| After the landscape layouts | 63/63 cells ok in 68.4 s; most of the time is the full 60 s hunt ([`layout-landscape-green.txt`](layout-landscape-green.txt)) |
| After the CI fix (hunt clock jump, 30 s for the inspector's first switch) | 63/63 cells ok in 43.0 s; on 2 CPUs (`CI=1 taskset -c 0,1 pnpm test:layout`), which reproduced CI's two timeouts before the fix, 63/63 in 162.4 s |
| phantom-haunting (capture replay run added, 90 s hunt, wave cards) | 72/72 cells ok in 65.0 s; on 2 CPUs 72/72 in 200.1 s. One earlier 2-CPU run timed out opening the first host page (pairing code after 20 s while a second WebGL host page started beside it); the unchanged rerun passed |
| After the final review's fixes (the Matron's large capture jar) | 72/72 cells ok in 64.1 s; on 2 CPUs 72/72 in 207.8 s |

## phantom-beam end to end (`pnpm test:phantom`)

Five Playwright tests against the local stack, one worker, each closing its pages when done (a WebGL page left rendering starves the next test on a 2-CPU runner):

- a banished entity is caught in a jar on the phone: the PURIFIED jar fills, and the jar and its label fit inside the capture overlay; the Matron's jar is at least 1.25× a Wraith's and still fits, also at 320×568 and 640×360;
- a jump scare never makes either page scroll, even on a landscape phone (932×430, 12 samples on both pages);
- the EMF panel and its readout stay whole at every phone size, beside the stats, in a hunt and on the result screen;
- the final wave reaches the phone: at 59.5 s, "FINAL WAVE · THE MATRON" shows on both screens;
- a locked entity's voice is clearly audible from the phone's speaker: every gain node that reaches the phone's speakers is tapped through a 300 Hz high-pass (where a phone speaker starts); a Wraith, a Mimic and the Matron locked 14 m ahead must each reach −30 dBFS RMS or more, and a Mimic 6 m ahead at banish 0.9 must peak below 0.9 (no clipping). Before the fix of 2026-12-02 the Wraith measured −46.5 dBFS there.

Measured after that fix (loudest 2048-sample window over about 2 s, above 300 Hz; the Geiger clicks measure −25 to −30 dBFS RMS the same way):

| Kind | 6 m | 14 m | 18 m |
| --- | --- | --- | --- |
| Wraith | −15.3 | −17.6 | −18.8 |
| Mimic | −19.4 | −23.2 | −22.9 |
| Matron | −19.2 | −20.7 | −22.3 |

The loudest peak was −4.7 dBFS.

| Run | Result |
| --- | --- |
| Local (`pnpm test:phantom`) | 5 passed in 1.2 min |
| 2 CPUs (`CI=1 taskset -c 0,1 pnpm test:phantom`) | 5 passed in 2.4 min |

## Latency (controller-reliability Req 9)

One-way latency is what the desktop HUD shows. Once a second, the desktop sends a ping over the link's control channel (the reliable DataChannel on P2P, a `relay_frame` on RELAY). The phone answers at once, and the latency is half the round trip. **details** in the HUD shows the nearest-rank p50 and p95 of the last 60 pings, plus the fastest one (`min`).

| Path | PRD target | p50 | p95 | Setup | Date | Method |
| --- | --- | --- | --- | --- | --- | --- |
| P2P, real phone on the same Wi-Fi | ≤ 35 ms | *owner* | *owner* | | | HUD procedure below |
| Relay, real phone on 4G/5G | ≤ 110 ms | *owner* | *owner* | | | HUD procedure below |
| Relay from Indonesia to US West (production relay) | ≤ 110 ms | **216 ms** (miss) | **220.9 ms** (miss) | both ends on the owner's dev machine in Indonesia (Asia/Makassar), production relay on Railway US West, after the controller-reliability deploy (d0055e3); min 213.3 ms | 2026-12-01 | `measure:latency relay --url …` (below): 1 ping/s as `relay_frame`, RTT/2 (n = 60) |
| *Lower bound:* P2P on one machine | — | 2.6 ms | 3.2 ms | tether-deck and a headless phone in Chrome on one Linux machine, local relay, link `P2P · direct (host ↔ host, udp)` | 2026-12-01 | `pnpm --filter e2e measure:latency app`: the HUD reading after 60 s still (n = 60) |
| *Lower bound:* relay on one machine, through the apps | — | 2.6 ms | 3.3 ms | as above, P2P blocked on the phone, link `RELAY: P2P timed out after 4.0 s (decided by desktop)` | 2026-12-01 | `pnpm --filter e2e measure:latency app --block-p2p` (n = 60) |
| *Lower bound:* relay on one machine, protocol only | — | 0.4 ms | 0.5 ms | two WebSocket clients and a relay in one Node process, no browsers | 2026-12-01 | `pnpm --filter e2e measure:latency relay`: 1 ping/s as `relay_frame`, RTT/2 (n = 60) |

The lower-bound rows run both ends on one machine. Through the apps, P2P and the relay both come to a p50 of 2.6 ms, against 0.4 ms for the bare relay protocol. So the browsers and the app add about 2 ms on top of the network. These rows are not what a phone gets. Only the rows marked *owner* need a real phone.

**The production row misses its target by about 2×.** It was measured with the owner's go-ahead, right after the deploy:

```bash
pnpm --filter e2e measure:latency relay --url wss://relay-production-87ec0386.up.railway.app/tether-signal --origin https://tetherkit.pages.dev
```

It opens two connections and one room for about a minute. The spread is small (min 213.3 ms, p95 220.9 ms), so the time is distance, not load: with the relay in US West, every frame between a phone and a desktop in Indonesia crosses the Pacific twice in each direction, so no code change can bring this row under 110 ms. An earlier HUD reading, from before this method existed, showed about 266 ms. TURN on Cloudflare's anycast network keeps the hop in the region instead (`docs/DEPLOYMENT.md`, TURN; design decision D4). P2P, when it connects, never touches the relay.

**Measuring from the HUD (real devices):**
1. Link the phone, then note the network: Wi-Fi or 4G/5G, and where the relay runs.
2. Hold the phone still for 60 s. The HUD keeps the last 60 pings, and changing the transport starts over.
3. Click **details** in the desktop HUD.
4. Read **Latency**: `p50 · p95 · min (n = …)`. Use it only when n is 60.
5. Note the **Transport** row: `P2P · direct (…)`, `P2P · via TURN (…)` or `RELAY: <reason>`. On P2P it also gives the pair types (for example `srflx ↔ host`). Add the date, then fill in a row above.

## Bundle size (controller-reliability Req 10.4)

`pnpm size` (esbuild, minified, gzip level 9). "Before" is `main` at `c08782a`, where this branch starts.

| Entry | Before | After | Change |
| --- | --- | --- | --- |
| `tetherkit-core` (budget 25 KB gzip) | 41.9 KB min / 13.2 KB gzip | 51.4 KB min / 16.3 KB gzip | +3.1 KB gzip |
| `tetherkit-core/react` (core + QR encoder, React external) | 79.7 KB min / 25.9 KB gzip | 95.1 KB min / 31.8 KB gzip | +5.9 KB gzip |

The design estimated about 1.4 KB for the core. The measured 3.1 KB also includes the host's link record and the TURN merge. The core stays well under the 25 KB budget.

phantom-haunting (written outside Kiro) adds only `TactileSynth.context` to the core: `tetherkit-core` stays at 51.4 KB min / 16.3 KB gzip, and `tetherkit-core/react` is 95.2 KB min / 31.8 KB gzip. The app grows: phantom-beam's desktop chunk (`HostApp`, three.js included) is 169.28 KB gzip, up from 159.08 KB before the upgrade (post-processing, the ghost shader, the Matron); the phone chunk (`ControllerApp`) is 8.97 KB gzip (`pnpm build`).

## Manual device matrix (to do on real hardware before the deadline)

- [ ] Android Chrome: gyro, **tap the green vibrate icon (first status-bar button) and confirm vibration**, confirm the distinct lock double-pulse plus 25/50/75% charge pulses, Wake Lock, P2P on Wi-Fi, P2P/relay on 4G/5G
- [ ] iPhone Safari: permission prompt in the Connect tap, the **yellow dashed audio-pulse icon** is expected (Safari has no Vibration API), audio + edge-glow fallback, Wake Lock (iOS 18.4+)
- [ ] In-app browser (WhatsApp / Instagram): banner + touch trackpad
- [ ] One-laptop judge flow in incognito: a deck round + a phantom hunt in < 90 s
- [ ] Pairing on real phones: scan, lock the screen for a minute, unlock (rejoins by itself); a second phone scanning the projector QR is refused
- [ ] *owner* — phantom-beam hand voice (phantom-haunting Task 9, written outside Kiro): on a real phone, lock the beam on each kind in turn and its whisper (Wraith, Matron) or growl (Mimic) moves into the phone speaker while the desktop voice drops to 30%; with the phone's mute toggle on, the phone goes silent. On 2026-12-02 the owner reported no voice at all from a real phone; it was there but about 25 dB under the Geiger clicks, and it is now louder than them (see the table under `pnpm test:phantom`). Listen for the Mimic especially: phone speakers roll off below about 300–500 Hz. Automated so far: unit tests for `handVoiceOf`, `parseHandVoice` and `handVoiceGain`, and the `test:phantom` loudness check in Chrome.
