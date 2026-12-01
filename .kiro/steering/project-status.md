# Project status & session handoff

> Read this first in every session, together with `hackathon-goals.md`. **Agent: update this file at the end of each working session** (what changed, what is verified, what is next). Keep it short and factual.

Last updated: **2026-12-01 (WITA)**. Deadline: **Fri Dec 4, 2026, 2:00 PM PT = Sat Dec 5, 06:00 WITA**. Submit target: **Fri Dec 4, 18:00 WITA**.

## Where we are

| Area | Status |
| --- | --- |
| Code: core, relay, tether-deck, phantom-beam | `main` after this session's push. 33 unit/property tests, typecheck and production builds green. Core 12.6 KB gzip (react bundle 25.0 KB) |
| Phone layout | **Done in Kiro, test-first** (plan step 1). `pnpm test:layout`: red 6/30 → green 30/30 (`docs/layout-guard-red.txt`, `-green.txt`). `check-phone-layout` hook. Design review in `docs/DESIGN_REVIEW.md` |
| Specs written, not implemented | `pairing-security` (step 2), `controller-reliability` (step 3), `tetherkit-mcp` (step 4). Each has open decisions (D1–D7, D1–D6, D1–D6) waiting for the owner |
| Playtester agent | **Done** (plan step 5). `.kiro/agents/playtester.json` (universal format, validated). `pnpm playtest <app>` runs it headless via Kiro CLI. Reports in `docs/playtests/`; comparison in `docs/KIRO_CLI_VS_IDE.md` |
| Workspace MCP config | **Missing.** `.kiro/settings/mcp.json` (Playwright, later `tetherkit`) is blocked for the agent by a permission rule. The owner must add it |
| Public GitHub repo | Done: https://github.com/mdlog/TetherKit (MIT detected, `/.kiro` visible) |
| Production deployment | **Done.** Apps: https://tetherkit.pages.dev and https://phantom-beam.pages.dev (Cloudflare Pages). Relay: `relay-production-87ec0386.up.railway.app` (Railway), `ALLOWED_ORIGINS` enforced. The phone layout fix is not yet verified on production (layout plan step 8) |
| Production judge flow | Verified 2026-12-01 with Playwright: room code in 1.6 s / 3.2 s, Virtual Phone works, P2P pairing works, forced ICE failure → RELAY in about 6 s, no page errors |
| Devpost text and Kiro write-up | Drafted in `docs/DEVPOST.md` and `docs/KIRO_WRITEUP.md`. The video link is still the `youtu.be/<id>` placeholder. Not yet updated with hooks/PBT/custom agent/CLI evidence from this session |
| Real-device testing | **Partial.** Pairing and 3D orbit tried on a real phone. Lock haptics only verified with a `navigator.vibrate` spy |
| Demo video | **Not done** |
| Devpost form | **Not submitted** |

## Session log (newest first)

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
| P0 | The QR token can be reused, so anyone who photographs the QR or the code can take over the presenter's slides. A second join with the same token replaced the first phone, and a code-only join worked while the phone slot was free | 2 (`pairing-security`) |
| P0 | The "one-time token" claim is false, and it is also in the built-in deck slide "How the link works" (`tether-deck/src/assets/tetherkit-deck.md:13`; found by the playtester), README and DEVPOST | 2 (`pairing-security` task 12.1) |
| P0 | No demo video yet | Recorded outside Kiro; script in step 9 |
| P1 | A button pressed while the phone shows "Linking…" is lost silently (seen on the relay path) | 3 (`controller-reliability`) |
| P1 | The relay rate limit can be bypassed with a spoofed `X-Forwarded-For` or `Fly-Client-IP` header. On a local relay with `TRUST_PROXY=1`, 40 of 40 spoofed connections passed the 30/min limit with either header; without spoofing, 5 of 35 were limited | 2 |
| P1 | No relay tests, the browser checks are not in the repo, no CI | 2 |
| P1 | Real-device testing incomplete (Android haptics, iPhone Safari, 4G/5G relay path), and no screen-orientation handling | 3, plus the user's own device tests |
| P1 | Relay latency from Indonesia is about 266 ms one way via Railway, against the PRD target of 110 ms | 3; record the video on P2P |
| P2 | Three r187 warns "PCFSoftShadowMap has been removed" (`phantom-beam/src/host/CorridorEngine.ts:102`), so soft shadows fall back to PCF. Found by the playtester | 8 |
| P2 | 9 remaining phone design issues (tap targets under 44 px on tether-deck, 8.8 px stat labels, and so on) | `docs/DESIGN_REVIEW.md`, step 8 |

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
2. Pairing security and relay hardening: implement `pairing-security` (tasks 1–8 first).
3. Controller reliability: implement `controller-reliability` tasks 2–3 first.
4. `tetherkit-mcp`: implement after step 2.
5. ~~`playtester` custom agent, IDE and CLI.~~ Done. The owner can still try the IDE chat-picker path.
6. Starter template and `pnpm create-app`, to prove the skeleton is lean.
7. TetherKit Kiro Power (optional).
8. Design polish pass (optional; `docs/DESIGN_REVIEW.md`, the shadow warning).
9. Write-up, README, Devpost text and demo script, including the new evidence (hooks, PBT, specs, custom agent, CLI vs IDE).
