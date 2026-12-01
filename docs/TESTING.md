# Testing

Every result below names the command that reproduces it. Results that no repo command reproduces yet are in the last two sections, labelled **manual**.

CI (`.github/workflows/ci.yml`) runs `pnpm install --frozen-lockfile`, `typecheck`, `test`, `build`, `size`, `test:layout`, `test:pairing` and the relay Docker build on every push to `main` and every pull request.

## Automated

```bash
pnpm test           # 32 core tests (P1–P11 + host pairing states) + 84 relay tests (P12–P15 and examples) + 6 game-rule tests
pnpm typecheck      # all 5 packages (core, relay, both apps, e2e)
pnpm build          # production builds + core bundle budget (fails above 25 KB gzip)
pnpm size           # core 13.2 KB gzip against the 25 KB budget
pnpm test:layout    # Playwright: phone layout at nine sizes, six upright and three sideways (below)
pnpm test:pairing   # Playwright: single-use pairing end to end (below)
```

| Suite | Properties |
| --- | --- |
| `tetherkit-core/tests/sensor-math.pbt.test.ts` | P1 angle wrapping, P2 calibration identity, P3 output clamp (NaN/∞ inputs), P4 no jump across 0/360, P11 One Euro filter (bounded, settles, less lag than the old EMA) |
| `tetherkit-core/tests/protocol.pbt.test.ts` | P5 sensor round-trip, P6 decoder robustness (2000 runs), P7 normalization stability, P8 monotonic seq guard |
| `tetherkit-core/tests/feedback.pbt.test.ts` | P9 vibration sanitizer, P10 throttle interval + heartbeat |
| `tetherkit-core/tests/host.test.ts` | The host's pairing states driven with a fake signaling socket: open, claimed, reopened, resumed with and without a saved token, and a relay from before single-use pairing (the QR still shows) |
| `phantom-beam/tests/game.pbt.test.ts` | G1 EMF bounds + monotonicity, G3/G4 banish invariants and single ending under random play, G6 auto-walk, G7 precise 10° acquire / 14° hold lock cone |
| `signaling-relay/tests/pairing.pbt.test.ts` | P12 single-use pairing, P13 a resume secret admits only its phone, P14 reopening invalidates the old code, token and secret. One model-based `fc.commands` test (300 runs of up to 40 joins, disconnects, host reloads and reopens) against the real `RoomManager` |
| `signaling-relay/tests/client-ip.pbt.test.ts` | P15 the rate-limit address can't be forged: any header prefix, every client IP mode (1000 runs each) |
| `signaling-relay/tests/room-manager.test.ts` | One example per row of the join decision table, host resume, the 30 s host grace, the 15 min expiry, signaling keepalives keeping a paired room alive through a 20-minute P2P talk, the retired-code cap, hashed secrets |
| `signaling-relay/tests/relay.test.ts` | Real sockets on a random port: `/healthz`, the origin check, the 4096-character frame cap, the 12 KB signal cap, claim → refuse → reopen over the wire, and **40 connections with forged `X-Forwarded-For` / `X-Real-IP` / `Fly-Client-IP` headers in each client IP mode: connections 31–40 get HTTP 429** |
| `signaling-relay/tests/{client-ip,config,rate-limiter}.test.ts` | Client IP examples and the IPv6 /64 key, config validation (`TRUST_PROXY` alone refuses to start), sliding window and token bucket with a fake clock |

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

Playwright (`e2e/`) starts the relay and both apps on free ports, pairs a mobile browser context with each desktop page, and measures the phone page at 320×568, 360×640, 375×667, 390×844, 412×915 and 430×932, and sideways at 640×360, 844×390 and 932×430. It fails on page scrolling, a status bar wider than the screen, a status-bar button off-screen, a cut-off badge, a hidden main action or a button without an accessible name. phantom-beam runs in the lobby, in a hunt, over RELAY (P2P blocked), on the result screen after the 60 s hunt and with the RECONNECTING… badge; tether-deck runs on the slides screen and in the 3D inspector.

| Run | Result |
| --- | --- |
| Before the fix (`a6b61c5`, revert of the outside quick fix) | 6/30 cells ok. Every phantom-beam cell failed; the page was 437–567 px wide ([`layout-guard-red.txt`](layout-guard-red.txt)) |
| After the fix | 30/30 cells ok in 26.4 s ([`layout-guard-green.txt`](layout-guard-green.txt)) |
| Sideways sizes, deck inspector and phantom result added, before the landscape CSS (controller-reliability) | 58/63 cells ok. The deck overlapped its notes and hid NEXT and ZOOM +; the phantom hunt scrolled at 640×360 ([`layout-landscape-red.txt`](layout-landscape-red.txt)) |
| After the landscape layouts | 63/63 cells ok in 68.4 s; most of the time is the full 60 s hunt ([`layout-landscape-green.txt`](layout-landscape-green.txt)) |

## Manual device matrix (to do on real hardware before the deadline)

- [ ] Android Chrome: gyro, **tap the green vibrate icon (first status-bar button) and confirm vibration**, confirm the distinct lock double-pulse plus 25/50/75% charge pulses, Wake Lock, P2P on Wi-Fi, P2P/relay on 4G/5G
- [ ] iPhone Safari: permission prompt in the Connect tap, the **yellow dashed audio-pulse icon** is expected (Safari has no Vibration API), audio + edge-glow fallback, Wake Lock (iOS 18.4+)
- [ ] In-app browser (WhatsApp / Instagram): banner + touch trackpad
- [ ] One-laptop judge flow in incognito: a deck round + a phantom hunt in < 90 s
- [ ] Pairing on real phones: scan, lock the screen for a minute, unlock (rejoins by itself); a second phone scanning the projector QR is refused
