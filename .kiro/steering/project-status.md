# Project status & session handoff

> Read this first in every session, together with `hackathon-goals.md`. **Agent: update this file at the end of each working session** (what changed, what is verified, what is next). Keep it short and factual.

Last updated: **2026-12-01 (WITA)**. Deadline: **Fri Dec 4, 2026, 2:00 PM PT = Sat Dec 5, 06:00 WITA**. Submit target: **Fri Dec 4, 18:00 WITA**.

## Where we are

| Area | Status |
| --- | --- |
| Code: core, relay, tether-deck, phantom-beam | `main` at `7a275a1` and later. 122 unit/property tests (core 32, relay 84, game 6), two Playwright suites (`test:layout`, `test:pairing`), typecheck and builds green in CI (`.github/workflows/ci.yml`). Core 13.2 KB gzip |
| Phone layout | **Done in Kiro, test-first** (plan step 1). `pnpm test:layout`: red 6/30 → green 30/30 (`docs/layout-guard-red.txt`, `-green.txt`). `check-phone-layout` hook. Design review in `docs/DESIGN_REVIEW.md` |
| Specs | `pairing-security` **implemented and deployed** (tasks 1–10, 12, 13; 11.1–11.2 deferred). `controller-reliability` **implemented and deployed** (`main` fast-forwarded to `d0055e3` on 2026-12-01; owner tasks 3.7, 5.5 and 6.6 open). `phantom-haunting` (**written outside Kiro**: design, tasks and code in Claude Code) **implemented and deployed** (tasks 1–10 plus the final review's fixes; `main` fast-forwarded to `3ef668b` and pushed 2026-12-01 20:03 UTC); owner checks open: the hand voice on a real phone, a full 90 s playthrough for balance. Not implemented: `tetherkit-mcp` (step 4), `tetherkit-starter` |
| Playtester agent | **Done** (plan step 5). `.kiro/agents/playtester.json` (universal format, validated). `pnpm playtest <app>` runs it headless via Kiro CLI. Reports in `docs/playtests/`; comparison in `docs/KIRO_CLI_VS_IDE.md` |
| Workspace MCP config | **Missing.** `.kiro/settings/mcp.json` (Playwright, later `tetherkit`) is blocked for the agent by a permission rule. The owner must add it |
| Public GitHub repo | Done: https://github.com/mdlog/TetherKit (MIT detected, `/.kiro` visible) |
| Production deployment | **Done.** Apps: https://tetherkit.pages.dev and https://phantom-beam.pages.dev (Cloudflare Pages). Relay: `relay-production-87ec0386.up.railway.app` (Railway), `ALLOWED_ORIGINS` enforced, `CLIENT_IP_SOURCE=x-real-ip`, no `TRUST_PROXY`. Single-use pairing and the rate limit verified on production (`docs/TESTING.md`, Production acceptance). The phone layout fix is not yet verified on production (layout plan step 8) |
| Production judge flow | Verified 2026-12-01 with Playwright: room code in 1.6 s / 3.2 s, Virtual Phone works, P2P pairing works, forced ICE failure → RELAY in about 6 s, no page errors |
| Devpost text and Kiro write-up | **Done.** `docs/DEVPOST.md` and `docs/KIRO_WRITEUP.md` match the Devpost draft (updated 2026-12-04), video link included |
| Real-device testing | **Partial.** Pairing and 3D orbit tried on a real phone. Lock haptics only verified with a `navigator.vibrate` spy |
| Demo video | **Done.** https://youtu.be/VAzbgKqxOU0 (2:40, public, on the owner's channel). Pipeline in `video/` |
| Devpost form | **Not submitted** |

## Session log (newest first)

- **2026-12-04, outside Kiro (Claude Code), aim sensitivity:** on a real iPhone (P2P), the owner found the beam "kurang sensitif": it moved too little for the hand. The phantom-beam phone now maps ±25° of yaw and ±20° of pitch to the beam's full range (was ±40° and ±30°), so a 15° wrist turn moves the beam 28.8° instead of 18.0°. The beam's inertia on the desktop is lighter (time constant 45 ms, was 71 ms). The beam's own range (±48°, ±28°) and the game rules did not change. Typecheck, 291 unit tests, build, `test:phantom` and `test:layout` passed.
  - Earlier the same day the owner saw about 1000 ms on the HUD: the link had fallen back to the relay (us-west2). Measured from here, the relay gives about 230 ms one-way and P2P about 1 ms. Same Wi-Fi, or the laptop on the iPhone's hotspot, gives P2P.
- **2026-12-02, outside Kiro (Claude Code), the realism pass deployed:** with the owner's go-ahead ("push ke main dan deploy"), `main` was fast-forwarded to `21a9d72` and pushed. Cloudflare Pages served the new ghost shader 40 s later. The relay did not change, so Railway skipped it (`/healthz` 200). CI then failed twice, both times in tests this pass did not touch:
  - `haunting.test.ts`, the hand-voice gain property (added in `af32c30`): fast-check seed -1179608352 drew volume = +Infinity. The core's clamp makes that 1, but the test's reference made every non-finite volume 0. The reference now clamps as the core does, and ±Infinity and NaN are fixed examples (`3d21904`).
  - `game.pbt.test.ts`, G3/G4 random play: 150 games of up to 1500 steps took 2.3–4.3 s on earlier CI runs and 5.1 s on this one, over vitest's 5 s default. Locally it takes 2.6 s before and after the pass. It now has a 30 s limit (`133df5a`).
  - CI then passed every step at `133df5a`. On the live site, a scripted phone linked P2P with the room code in 2.0 s, the hunt ran at 60 fps on a GPU, and neither page logged an error.
- **2026-12-02, outside Kiro (Claude Code), the realism pass:** the owner asked for ghosts that look like real ghosts rather than flying shadows, and for a flashlight narrow enough that they have to be found. Built test-first on branch `phantom-realism` (deployed on 2026-12-02, entry above):
  - R1: the reveal cone is 14° and the edge 17° (was 26° and 37°), and the SpotLight is derived from them. Ambient light is down to 0.07 and 0.05, and dust shows only in the beam.
  - R2: three painted figures, lit by the flashlight in the ghost shader; the UV burns them from the hem up.
  - R3: still-then-snap twitches, and the Mimic's stutter.
  - The phantom-beam criteria 2.4 and 2.5 are marked "changed outside Kiro"; the design is an addendum to the phantom-haunting design. New `tests/realism.test.ts` (8 tests).
  - Gate: phantom-beam 56 unit tests, all workspace tests green, `test:phantom` 5/5, `test:layout` 3/3.
  - A one-off sweep simulation still wins 20/20 per player type (42.3 s mean, from 39.4 s).
  - The paintings raster on the CPU: 0.33 s, against 11.6 s on CI's emulated GPU.
- **2026-12-02, outside Kiro (Claude Code), the hand voice was inaudible on a real phone:** the owner heard no ghost voice from the phone. It was built and playing, but at about −46 dBFS above 300 Hz for a Wraith locked 14 m ahead, some 25 dB under the Geiger clicks: the phone copied the desktop's levels (a Q 7 band-pass with no make-up gain, `proximity^1.6`, at most 0.35 × volume), and the Mimic's growl sat below 300 Hz. `HandVoice` now keeps a locked voice at 0.5–1 × the volume, adds make-up gain after each shape's filter (whisper ×3, growl ×0.3) and opens the growl's low-pass at 700 Hz. The protocol and the desktop are unchanged. New e2e test in `test:phantom` (RED −46.5 dBFS, now −17.6 to −23.2 at 14 m, no clipping); gate green, `test:phantom` 5/5 (2 CPUs: 2.4 min).
- **2026-12-01, outside Kiro (Claude Code), `phantom-haunting` deployed:** with the owner's go-ahead ("Push ke main"), `main` was fast-forwarded to `3ef668b` and pushed. CI passed every step on the first run, `test:phantom` included. Cloudflare Pages deployed both apps and Railway redeployed the relay (`/healthz` 200). The live phantom-beam chunks carry the wave cards, the 90 s lobby text, the ghost shader, bloom and the Matron's large capture jar. Production e2e (`test:pairing`, `test:link`) was not re-run.
- **2026-12-01, outside Kiro (Claude Code), `phantom-haunting`:** the owner judged phantom-beam too simple, with no "wow", and chose option A, "one ghost, two screens". Claude Code wrote the design (`.kiro/specs/phantom-haunting/design.md`) and the 10-task plan (`tasks.md`), both headed "Written outside Kiro", and implemented them test-first on branch `phantom-haunting` (not merged, not deployed):
  - the jar capture on the phone and the stream toward the player on the desktop;
  - every light at most 3 flashes a second (the Geiger glow is steady above 3 clicks a second);
  - the ghost shader with wisps (replaced on 2026-12-02 by the realism pass's painted, beam-lit figures), the film look with adaptive quality (`?quality=`, the **FX** button), candles that gutter;
  - three waves in 90 s with 6 entities and the Matron; the locked voice in the phone's speaker (`TactileSynth.context` in core);
  - a new e2e suite `pnpm test:phantom` (4 tests, in CI) and `pnpm --filter e2e shots:phantom` for review screenshots.
  - Gate on the branch: core 129, relay 103, deck 3, phantom-beam 48 unit tests (after the final review's fix pass); layout 72/72 (2 CPUs: 207.8 s); `test:phantom` 4/4 (2 CPUs: 1.8 min); core 16.3 KB gzip; phantom-beam `HostApp` chunk 169.28 KB gzip (from 159.08).
  - Requirements changed in `.kiro/specs/phantom-beam/requirements.md` (90 s, 6 entities, waves, the Matron, the flash rule) are marked "changed outside Kiro". Every decision taken during the build is listed in the branch's final report.
- **2026-12-01, outside Kiro (Claude Code), `controller-reliability` deployed:** with the owner's go-ahead, `main` was fast-forwarded to `d0055e3` and pushed. Cloudflare Pages (both apps) and the Railway relay deployed; the live chunks carry the new UI text.
  - On production: `test:pairing` 1 passed, `test:link` 2 passed, and the relay latency row was measured (p50 216 ms, p95 220.9 ms; a miss against 110 ms, as expected).
  - CI failed on `test:layout`: two checks new on this branch timed out on the runner's software WebGL (the 60 s hunt clock runs slower than real time; the inspector's first switch builds its lighting environment before the mode syncs). Reproduced locally on 2 CPUs (`taskset -c 0,1`) and fixed in the test: the dev-build engine hook jumps to the hunt's last 2 s, and the inspector check waits up to 30 s.
  - CI then ran `test:link` for the first time and failed: the phone's "Sent 1 queued tap" is up for 1.5 s, and the runner took longer than that on the desktop checks before it. Reproduced 3/3 on 2 CPUs; the test now records every status text the phone shows and checks the record (a mutated notice text still fails it). Every CI step was then green locally, e2e on 2 CPUs.
- **2026-12-01, outside Kiro (Claude Code), `controller-reliability`:** implemented Kiro's tasks.md on branch `controller-reliability` (not merged, not deployed):
  - queued actions while linking, `ActionButton`/`LinkNotice`, and the stuck `RATE_LIMITED` phone (task 2.7, added);
  - screen-angle-aware pointing (P17) and landscape layouts for both controllers;
  - ICE diagnostics, the link record and the HUD's **details** panel with a plain-words hint;
  - strict `VITE_ICE_SERVERS` parsing (P18), and relay-minted short-lived TURN (Cloudflare or coturn) sent with `room_created`/`joined`;
  - `pnpm test:link` (queued tap delivered once; queued tap expires) in CI, tether-deck's first unit tests (queued zoom), `e2e/scripts/measure-latency.ts`, and the latency table in `docs/TESTING.md`.
  - Owner tasks left:
    - 3.7: try landscape on a real phone.
    - 5.5: create the TURN key and set the relay variables.
    - 6.6: fill in the real-device latency rows.

- **2026-12-01, outside Kiro (Claude Code, after the Kiro credits ran out):**
  - **`pairing-security` implemented** from Kiro's tasks.md, branch `pairing-security`, PR #1, fast-forwarded to `main` (`7a275a1`):
    - single-use pairing with resume secrets and a separate host key;
    - "Pair a different phone", and refusals shown on the host;
    - one configured client IP source for rate limits;
    - the relay split into testable modules: 84 relay tests, including the model-based P12–P14 and P15;
    - the pairing e2e test, CI, the production probe, and corrected docs.
  - A fresh reviewer found no Critical issues. It found two Important ones, both fixed test-first:
    - a new host page showed no QR against the old relay;
    - a paired room expired after 15 minutes of P2P use.
  - **Rollout:** `CLIENT_IP_SOURCE=x-real-ip` was set first, then `main` deployed. Production `test:pairing` passed, and the probe passed both checks (27/13). `TRUST_PROXY` was removed and the relay redeployed.
  - Deferred: tasks 11.1–11.2 and the review's minor findings, now in Known issues below.

- **2026-12-01, Kiro (this session):**
  - **Phone layout (plan step 1).** Reverted `d8a8072` (`a6b61c5`). Added EARS requirements and the e2e package, ran it red, fixed the shared `ControllerStatusBar` and the phantom phone layout, ran it green, added the hook, and ran the MCP design review (`1c7a9d4`). The status bar is now Kiro's work.
  - **Specs.** Wrote `pairing-security`, `controller-reliability` and `tetherkit-mcp` (`a738582`).
  - **Playtester (plan step 5).** Ran it from both surfaces, all three runs PASS:
    - CLI, tether-deck (CLI 3.4.0): 3/5 slides, laser 2534 px, 212 s, 4.83 credits.
    - CLI, phantom-beam (CLI 3.8.0): won 4/4, first banish 2.7 s, 108 s, 2.78 credits.
    - IDE sub-agent, phantom-beam: won 4/4, sanity 28 %, about 3 min.
  - Kiro CLI updated itself from 3.4.0 to 3.8.0 during the session.
- **2026-12-01, outside Kiro:** the deployment (Railway relay, Cloudflare Pages) was done with Claude Code, outside Kiro. The status-bar quick fix made there (`d8a8072`) has been reverted and redone in Kiro (see above).
- **2026-11-26, outside Kiro:** the PRD and architecture docs were translated to English (`ARCHITECTURE.md`), `docs/DEVPOST.md` was added, and the repo was pushed.
- **Earlier Kiro sessions:** lock precision (10° acquire / 14° hold) and lock haptics; phantom-beam auto-walk, positional voices, phone-as-light and jump scares; the "Linked!" moment; the One Euro filter; real-phone access through tunnels; the initial build of the whole monorepo.

## Known issues (verified in review, 2026-12-01)

| Priority | Issue | Fixed in plan step |
| --- | --- | --- |
| ~~P0~~ | ~~The QR token can be reused~~ **Fixed and deployed** (`7a275a1`): single-use pairing; production `test:pairing` and probe PASS | 2 |
| ~~P0~~ | ~~The "one-time token" claim is false~~ **Fixed**: README, DEVPOST, ARCHITECTURE and the deck slide describe single-use pairing | 2 |
| P0 | No demo video yet | Recorded outside Kiro; script in step 9 |
| ~~P1~~ | ~~A button pressed while the phone shows "Linking…" is lost silently~~ **Fixed on the branch**: queued and sent once, or reported as not sent after 6 s (`pnpm test:link`) | 3 |
| ~~P1~~ | ~~The relay rate limit can be bypassed with spoofed headers~~ **Fixed and deployed**: production probe, 40 forged connections → 27 accepted, 13 refused (3 used by the pairing check) | 2 |
| ~~P1~~ | ~~No relay tests, no CI~~ **Fixed**: 84 relay tests, `test:pairing`, CI on every push and PR. Some older browser results are still manual (`docs/TESTING.md`; tasks 11.1–11.2 deferred) | 2 |
| P1 | Real-device testing incomplete (Android haptics, iPhone Safari, 4G/5G relay path). Screen orientation is now handled on the branch (P17, landscape layouts, 63/63 layout cells) | the user's own device tests |
| P1 | Relay latency from Indonesia is 216 ms one way (p50; p95 220.9 ms, measured 2026-12-01) via Railway, against the PRD target of 110 ms. Physics, not code: see `docs/TESTING.md`, Latency. The branch adds relay-minted TURN, which the owner must switch on (task 5.5) | 5.5; record the video on P2P |
| P2 | phantom-haunting: the hand voice (the locked entity's voice from the phone speaker, silent when the phone is muted) is checked by unit tests and a loudness check in Chrome (`test:phantom`); after the 2026-12-02 loudness fix it still needs a real phone (`docs/TESTING.md`, manual device matrix) | owner |
| P2 | phantom-haunting: one 2-CPU `test:layout` run timed out opening the first host page (20 s for the pairing code while a second WebGL host page started beside it); the rerun passed 72/72. If CI shows it, widen `openHost`'s wait under `CI` | e2e |
| P2 | Three r187 warns "PCFSoftShadowMap has been removed" (`phantom-beam/src/host/CorridorEngine.ts:102`), so soft shadows fall back to PCF. Found by the playtester | 8 |
| ~~P1~~ | ~~A phone that gets `RATE_LIMITED` on `join_room` stays stuck~~ **Fixed on the branch** (task 2.7): it says so and retries after at least 5 s | 3 |
| P2 | "Pair a different phone" fails silently when signaling is down. A `RATE_LIMITED` reply to `reopen_pairing` drops the host's signaling. The refusal count is lost on a host reload | `pairing-security` follow-up |
| P2 | Test gaps found in review: malformed `token`/`resume` over the wire, `reopen_pairing` from a non-host, no TTL step in the model test, the vacuous "never collides" test. Also a wrong comment on `room_created.token` in `signal-types.ts`, and `/healthz` reports no version | `pairing-security` follow-up |
| P2 | 9 remaining phone design issues (tap targets under 44 px on tether-deck, 8.8 px stat labels, and so on) | `docs/DESIGN_REVIEW.md`, step 8 |
| P2 | A signaling reconnect while P2P still works ends in `peer_ready` and drops the working P2P link for a relink. A stale `ack` can mark a new link as linked, because `sessionId` is constant per controller (found in the controller-reliability review; both are older) | follow-up |
| P2 | controller-reliability review, deferred minors: TURN mint failures are not cached; host-resume message order during a mint; HUD TURN counts after the credentials expire; landscape banners without a safe-area side inset; small doc and a11y nits (listed in the ledger) | follow-up |

## Running locally on this machine

- Port **5173** belongs to another project, so don't run root `pnpm dev` here. Port **8787** is taken by another local service, so run the relay on **8797**.
- Commands (each in its own terminal):

```bash
PORT=8797 pnpm --filter signaling-relay dev
RELAY_URL=http://localhost:8797 DEV_HTTPS=0 DEV_ALLOWED_HOSTS=tetherkit.mdloglabs.org pnpm --filter tether-deck exec vite --port 5183
RELAY_URL=http://localhost:8797 DEV_HTTPS=0 DEV_ALLOWED_HOSTS=phantom-beam.mdloglabs.org pnpm --filter phantom-beam exec vite --port 5174
```

- `pnpm test:layout` and `pnpm playtest <app>` start their own relay and apps on free ports, so they avoid those ports by themselves. `pnpm playtest <app> --serve` only serves (for the IDE run).
- Kiro CLI is logged in here (`kiro-cli whoami`). It auto-updates, so record its version with every result.
- The `*.mdloglabs.org` tunnels are dev-only. On 2026-12-01, `tetherkit.mdloglabs.org` pointed to port 5173 (wrong). Use the `pages.dev` URLs for judging.
- Pushing to `main` redeploys Cloudflare Pages. The relay redeploys only when watched paths change (`docs/DEPLOYMENT.md`), and every relay redeploy clears its in-memory rooms.
- The relay's 30 connections/min limit applies per IP, so local probe scripts can lock you out for a minute.
- Production checks that open many or spoofed connections are blocked by a Kiro safety check. Get the owner's go-ahead first.

## Decisions to keep (don't undo without a reason)

- Lock: acquire 10°, hold 14° (`LOCK_ACQUIRE_DEG` / `LOCK_HOLD_DEG` in `phantom-beam/src/host/game/session.ts`).
- Gyro smoothing: One Euro filter (min cutoff 1 Hz, β 8). ORBIT grabs call `recenter({ quiet: true })`.
- On iPhone Safari, showing that there is no vibration motor (audio fallback) is correct behaviour, not a bug.
- The phone status bar must fit 320–430 px with the RELAY badge and the gyro toggle. Icon buttons are 44 px (40 px below 340 px), and the badge is the only link indicator. Guarded by `pnpm test:layout`.
- Jump scares are toggled on the desktop and default to off under reduced motion.
- Dev-only hooks `window.__tetherController` and `window.__phantomEngine` must stay stripped from production builds (re-verified 2026-12-01). The playtester relies on them, so it runs against dev servers only.
- Balance numbers live in `docs/TESTING.md`. Re-run the simulation after changing speeds, ranges or the lock cone.
- `.kiro/agents/playtester.json` is generated by `kiro-cli agent upgrade`. Edit the V2 fields and re-run the upgrade; hand-editing `permissions` makes it "Out of Sync".

## Plan (in order; details and guardrails in `hackathon-goals.md`)

1. ~~Phone layout, test-first.~~ Done, except the owner's `mcp.json` and the production check after deploy.
2. ~~Pairing security and relay hardening.~~ Done and deployed (Claude Code, from Kiro's spec). Deferred: tasks 11.1–11.2 and the review minors.
3. Controller reliability: implement `controller-reliability` tasks 2–3 first.
4. `tetherkit-mcp`: implement after step 2.
5. ~~`playtester` custom agent, IDE and CLI.~~ Done. The owner can still try the IDE chat-picker path.
6. Starter template and `pnpm create-app`, to prove the skeleton is lean.
7. TetherKit Kiro Power (optional).
8. Design polish pass (optional; `docs/DESIGN_REVIEW.md`, the shadow warning).
9. Write-up, README, Devpost text and demo script, including the new evidence (hooks, PBT, specs, custom agent, CLI vs IDE).
