# Project status & session handoff

> Read this first in every session, together with `hackathon-goals.md`. **Agent: update this file at the end of each working session** (what changed, what is verified, what is next). Keep it short and factual.

Last updated: **2026-12-01 (WITA)**. Deadline: **Fri Dec 4, 2026, 2:00 PM PT = Sat Dec 5, 06:00 WITA**. Submit target: **Fri Dec 4, 18:00 WITA**.

## Where we are

| Area | Status |
| --- | --- |
| Code: core, relay, tether-deck, phantom-beam | `d8a8072` on `main`. 33 tests, typecheck and production builds green. Core 12.6 KB gzip |
| Public GitHub repo | Done: https://github.com/mdlog/TetherKit (MIT detected, `/.kiro` visible) |
| Production deployment | **Done.** Apps: https://tetherkit.pages.dev and https://phantom-beam.pages.dev (Cloudflare Pages). Relay: `relay-production-87ec0386.up.railway.app` (Railway), `ALLOWED_ORIGINS` enforced |
| Production judge flow | Verified 2026-12-01 with Playwright: room code in 1.6 s / 3.2 s, Virtual Phone works, P2P pairing works, forced ICE failure → RELAY in about 6 s, no page errors |
| Devpost text and Kiro write-up | Drafted in `docs/DEVPOST.md` and `docs/KIRO_WRITEUP.md`. The video link is still the `youtu.be/<id>` placeholder |
| Real-device testing | **Partial.** Pairing and 3D orbit tried on a real phone. Lock haptics only verified with a `navigator.vibrate` spy |
| Demo video | **Not done** |
| Devpost form | **Not submitted** |

## Session log (newest first)

- **2026-12-01, Kiro:** submission audit (session artifact), then the steering setup (`hackathon-goals.md`, this file). No code changed.
- **2026-12-01, outside Kiro:** the deployment (Railway relay, Cloudflare Pages) was done with Claude Code, outside Kiro. A quick fix for the phone status-bar overflow was also made there (commit `d8a8072`). It will be reverted and redone in Kiro in the next session.
- **2026-11-26, outside Kiro:** the PRD and architecture docs were translated to English (`ARCHITECTURE.md`), `docs/DEVPOST.md` was added, and the repo was pushed.
- **Earlier Kiro sessions:** lock precision (10° acquire / 14° hold) and lock haptics; phantom-beam auto-walk, positional voices, phone-as-light and jump scares; the "Linked!" moment; the One Euro filter; real-phone access through tunnels; the initial build of the whole monorepo.

## Known issues (verified in review, 2026-12-01)

| Priority | Issue | Fixed in plan step |
| --- | --- | --- |
| P0 | The QR token can be reused, so anyone who photographs the QR or the code can take over the presenter's slides. A second join with the same token replaced the first phone, and a code-only join worked while the phone slot was free | 2 |
| P0 | No demo video yet | Recorded outside Kiro; script in step 9 |
| P1 | A button pressed while the phone shows "Linking…" is lost silently (seen on the relay path) | 3 |
| P1 | The relay rate limit can be bypassed with a spoofed `X-Forwarded-For` or `Fly-Client-IP` header. On a local relay with `TRUST_PROXY=1`, 40 of 40 spoofed connections passed the 30/min limit with either header; without spoofing, 5 of 35 were limited | 2 |
| P1 | No relay tests, the browser checks are not in the repo, no CI | 1 and 2 |
| P1 | Real-device testing incomplete (Android haptics, iPhone Safari, 4G/5G relay path), and no screen-orientation handling | 3, plus the user's own device tests |
| P1 | Relay latency from Indonesia is about 266 ms one way via Railway, against the PRD target of 110 ms | 3; record the video on P2P |

## Running locally on this machine

- Port **5173** belongs to another project, so don't run root `pnpm dev` here. Port **8787** is taken by another local service, so run the relay on **8797**.
- Commands (each in its own terminal):

```bash
PORT=8797 pnpm --filter signaling-relay dev
RELAY_URL=http://localhost:8797 DEV_HTTPS=0 DEV_ALLOWED_HOSTS=tetherkit.mdloglabs.org pnpm --filter tether-deck exec vite --port 5183
RELAY_URL=http://localhost:8797 DEV_HTTPS=0 DEV_ALLOWED_HOSTS=phantom-beam.mdloglabs.org pnpm --filter phantom-beam exec vite --port 5174
```

- The `*.mdloglabs.org` tunnels are dev-only. On 2026-12-01, `tetherkit.mdloglabs.org` pointed to port 5173 (wrong). Use the `pages.dev` URLs for judging.
- Pushing to `main` redeploys Cloudflare Pages. The relay redeploys only when watched paths change (`docs/DEPLOYMENT.md`), and every relay redeploy clears its in-memory rooms.
- The relay's 30 connections/min limit applies per IP, so local probe scripts can lock you out for a minute.

## Decisions to keep (don't undo without a reason)

- Lock: acquire 10°, hold 14° (`LOCK_ACQUIRE_DEG` / `LOCK_HOLD_DEG` in `phantom-beam/src/host/game/session.ts`).
- Gyro smoothing: One Euro filter (min cutoff 1 Hz, β 8). ORBIT grabs call `recenter({ quiet: true })`.
- On iPhone Safari, showing that there is no vibration motor (audio fallback) is correct behaviour, not a bug.
- The phone status bar must fit 360 px with the RELAY badge and the gyro toggle.
- Jump scares are toggled on the desktop and default to off under reduced motion.
- Dev-only hooks `window.__tetherController` and `window.__phantomEngine` must stay stripped from production builds (re-verified 2026-12-01).
- Balance numbers live in `docs/TESTING.md`. Re-run the simulation after changing speeds, ranges or the lock cone.

## Plan (in order; details and guardrails in `hackathon-goals.md`)

1. Phone layout, redone in Kiro test-first: revert `d8a8072`, add an EARS requirement, write a failing Playwright test, fix the layout until it passes, guard it with a hook and the Playwright MCP.
2. Pairing security and relay hardening: single-use pairing, trusted client IP, relay tests, CI.
3. Controller reliability: actions pressed while linking, screen orientation, P2P diagnostics, honest latency numbers.
4. `tetherkit-mcp`: an MCP server that lets an AI agent act as the phone.
5. `playtester` custom agent, run from both the IDE and Kiro CLI.
6. Starter template and `pnpm create-app`, to prove the skeleton is lean.
7. TetherKit Kiro Power (optional).
8. Design polish pass (optional).
9. Write-up, README, Devpost text and demo script.
