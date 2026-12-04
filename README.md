<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/tetherkit-logo-dark.svg">
    <img alt="TetherKit" src="docs/brand/tetherkit-logo-light.svg" width="360">
  </picture>
</h1>

<p align="center">
  <strong>Turn any phone into a motion controller, touchpad and haptic unit for your desktop web app.</strong><br>
  Scan a QR code and go: no install, no camera, no app store.
</p>

<p align="center">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white">
  <img alt="React" src="https://img.shields.io/badge/React-20232A?style=for-the-badge&logo=react&logoColor=61DAFB">
  <img alt="Vite" src="https://img.shields.io/badge/Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white">
  <img alt="three.js" src="https://img.shields.io/badge/three.js-000000?style=for-the-badge&logo=threedotjs&logoColor=white">
  <img alt="WebRTC" src="https://img.shields.io/badge/WebRTC-333333?style=for-the-badge&logo=webrtc&logoColor=white">
  <img alt="WebSockets" src="https://img.shields.io/badge/WebSockets-4A5568?style=for-the-badge">
  <br>
  <img alt="Node.js" src="https://img.shields.io/badge/Node.js-5FA04E?style=for-the-badge&logo=nodedotjs&logoColor=white">
  <img alt="pnpm" src="https://img.shields.io/badge/pnpm-F69220?style=for-the-badge&logo=pnpm&logoColor=white">
  <img alt="Vitest" src="https://img.shields.io/badge/Vitest-6E9F18?style=for-the-badge&logo=vitest&logoColor=white">
  <img alt="fast-check" src="https://img.shields.io/badge/fast--check-2D3748?style=for-the-badge">
  <img alt="Playwright" src="https://img.shields.io/badge/Playwright-2EAD33?style=for-the-badge">
  <br>
  <img alt="Cloudflare Pages" src="https://img.shields.io/badge/Cloudflare%20Pages-F38020?style=for-the-badge&logo=cloudflarepages&logoColor=white">
  <img alt="Railway" src="https://img.shields.io/badge/Railway-0B0D0E?style=for-the-badge&logo=railway&logoColor=white">
  <img alt="Docker" src="https://img.shields.io/badge/Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white">
  <img alt="GitHub Actions" src="https://img.shields.io/badge/GitHub%20Actions-2088FF?style=for-the-badge&logo=githubactions&logoColor=white">
  <img alt="Kiro" src="https://img.shields.io/badge/Kiro-7B3FE4?style=for-the-badge">
  <img alt="Claude Code" src="https://img.shields.io/badge/Claude%20Code-D97757?style=for-the-badge&logo=claude&logoColor=white">
</p>

<p align="center">
  <a href="https://github.com/mdlog/TetherKit/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/mdlog/TetherKit/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue"></a>
  <img alt="Core bundle: 16.3 KB gzip" src="https://img.shields.io/badge/core-16.3%20KB%20gzip-5ce1e6">
  <a href="https://kiroween.devpost.com/"><img alt="Kiroween 2026: Skeleton Crew" src="https://img.shields.io/badge/Kiroween%202026-Skeleton%20Crew-7B3FE4"></a>
</p>

<p align="center">
  <a href="https://tetherkit.pages.dev"><b>Live: tether-deck</b></a> ·
  <a href="https://phantom-beam.pages.dev"><b>Live: phantom-beam</b></a> ·
  <a href="https://youtu.be/VAzbgKqxOU0"><b>Demo video (2:40)</b></a> ·
  <a href="https://devpost.com/software/tetherkit"><b>Devpost</b></a>
  <br><sub>No login needed.</sub>
</p>

---

TetherKit is a lean, MIT-licensed skeleton (`tetherkit-core`) plus two very different apps built on it. It is my entry for the **Kiroween 2026, Skeleton Crew** category.

| | App | What your phone becomes |
| --- | --- | --- |
| 🎤 | **[tether-deck](tether-deck/)** | A gyroscopic laser pointer, a presenter remote with notes and timer, and a wrist-controlled orbit tool for 3D models |
| 👻 | **[phantom-beam](phantom-beam/)** | The flashlight and EMF meter in a 90-second haunted-corridor game: three waves, six entities, and the Matron last. The beam is narrow and the corridor dark, so you sweep to find them. You walk deeper on your own while the meter clicks faster and whispers come from the ghost's side. Lock on and the whisper moves into your hand, from the phone's own speaker. Banish a ghost and it streams out of the desktop toward you and lands in a jar on your phone. Jump scares can be turned off |

> **No phone handy?** Click **"Try Virtual Phone (Split-View)"** in either app. The real controller page opens beside the desktop view in an iframe, linked over `BroadcastChannel` with the same protocol. Every feature can be tested on one laptop.


### One ghost, two screens

| The Matron, last of three waves | A banished ghost streams toward you… | …and is caught in a jar on your phone |
| --- | --- | --- |
| ![The Matron in the flashlight beam on the desktop](docs/screenshots/phantom-hunt.png) | ![A banished entity's light streaming out of the corridor toward the player](docs/screenshots/phantom-stream.png) | ![The phone's EMF panel showing the entity sealed in a jar](docs/screenshots/phantom-capture-phone.png) |

The entities are painted in code: a pale woman with wet hair over her face, a gaunt hunched figure, a widow behind a lace veil. Nothing glows. The flashlight lights them with the same cone and fall-off as the walls, so only the part your beam touches is visible and the rest stays dark. They hold still, then snap to a new pose in a single frame. UV burns them away from the hem up. Candles gutter as they pass. On top sits a film look: bloom, grain, a vignette and a slight chromatic aberration that grows as sanity falls. No light on either screen flashes more than 3 times a second. A slow machine steps the film look and shadows down by itself (below 30 fps for 2 s); `?quality=high` or `?quality=low`, or the **FX** button, overrides it.

---

## How it works

```
 Phone (/control)                                  Desktop (/)
 ┌──────────────────────────┐   WebRTC P2P      ┌──────────────────────────┐
 │ TetherController         │ ─ tether-sensor ▶ │ TetherHost               │
 │  gyro → pointing vector  │   unordered 60 Hz │  seq guard → latest frame│
 │  recenter · 1€ · touch   │ ◀ tether-control ▶│  actions · feedback/sync │
 │  vibrate · audio · glow  │   ordered         │  QR · HUD · emulator     │
 └────────────┬─────────────┘                   └────────────┬─────────────┘
              │      WSS signaling (+ relay if P2P fails in 4 s)     │
              └──────────────►  signaling-relay  ◄────────────────────┘
```

- **Pairing is single-use:** the QR code carries a 6-character room code and a random token, and you can also type the code by hand. The first phone to join claims the room. It gets a private resume secret, so a reload, a locked screen or a dropped network brings it back without rescanning. Every other device is refused, and the host shows "1 device was refused", until the presenter chooses **Pair a different phone**, which unpairs the phone and shows a new code. Once a phone is paired, the QR and the code leave the screen, so a photo of the projector is useless. (Properties P12–P14, `pnpm test:pairing`.)
- **Two DataChannels:** `tether-sensor` is unordered with no retransmits, so a lost frame never delays newer ones. `tether-control` is reliable and carries actions, haptics and state sync.
- **Fallbacks at every layer:**
  - If WebRTC doesn't connect within 4 s, traffic goes through the WebSocket relay.
  - If the gyro permission is denied, or the page runs in an in-app browser, the touch trackpad takes over.
  - If the phone has no vibration API (iOS), a Web Audio click and an edge glow stand in for it.
  - A button pressed while the phone is still linking is queued and sent once when the link comes up, or reported as not sent after 6 s. The phone says which (`ActionButton`, `LinkNotice`).
  - For networks where P2P fails, the relay can mint short-lived TURN credentials per room (Cloudflare Realtime TURN or coturn), so no TURN secret ships in the app bundle ([docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#optional-turn)).
- **The desktop explains its link.** **details** in the HUD shows the transport and why it was chosen. For a relay link, that is the fallback reason, who decided it and after how long, the ICE state, the candidate types on each side, ICE errors and a plain-words hint (for example "probably a strict NAT, add TURN"). For a P2P link, it is the selected pair ("direct" or "via TURN"). It also shows the latency p50 and p95 over the last 60 pings. No IP address is shown or stored.
- **Turn the phone sideways.** Pointing follows the screen's orientation, so a phone held in landscape still moves the cursor the way you turn it. Both controllers have two-column landscape layouts; `RotateHint` is available for apps that need portrait.
- **Sensor math:** pointing is computed from the device's direction vector, not raw Euler angles, so steep tilts don't flip. Deltas are wrapped to ±180°, then smoothed by an adaptive One Euro filter: steady when your hand is still, nearly lag-free when you turn fast. **Recenter** stores your comfortable pose as zero, and in 3D mode every ORBIT grab re-zeroes automatically.
- **Measured locally** (Chrome, same machine): one-way latency of about 1–3 ms on P2P and relay, and a forced ICE failure falls back to RELAY in about 4.9 s. Core bundle: **16.3 KB gzip** (budget 25 KB).

## Quick start

Requires Node.js ≥ 22.12 and pnpm (`corepack enable`).

```bash
pnpm install
pnpm dev            # relay :8787 + tether-deck https://localhost:5173 + phantom-beam https://localhost:5174
```

1. Open `https://localhost:5173`. Accept the self-signed certificate (phone sensors require HTTPS).
2. Click **Try Virtual Phone (Split-View)** and drag on the phone pad. Hold the big button, or press Space.
3. To use a real phone on the same Wi-Fi, open the **Network** URL that Vite prints (for example `https://192.168.1.20:5173`) on the desktop, then scan the QR code. Accept the certificate on the phone too. If the phone can't open it, a firewall (for example `ufw`) is probably blocking the port, so use a tunnel instead.

**Real phone through an HTTPS tunnel** (valid certificate, works on mobile data). Point a Cloudflare Tunnel / ngrok hostname at `http://localhost:<port>` and run the app in plain-HTTP mode:

```bash
DEV_HTTPS=0 DEV_ALLOWED_HOSTS=my-app.example.com pnpm --filter tether-deck exec vite --port 5183
```

Open `https://my-app.example.com` **on the desktop**, so the QR code carries the tunnel address, then scan it. The signaling socket (`/tether-signal`) goes through the same tunnel.

| Command | What it does |
| --- | --- |
| `pnpm dev` / `pnpm dev:deck` / `pnpm dev:phantom` | Run the relay plus both apps, or one of them |
| `pnpm test` | All unit and property tests: core, relay (P12–P15, real sockets) and game rules |
| `pnpm test:pbt` | Core properties only |
| `pnpm typecheck` | TypeScript across the workspace |
| `pnpm build` | Production builds + core size check |
| `pnpm size` | Core bundle size report |
| `pnpm test:layout` / `pnpm test:pairing` | Playwright: phone layout at six sizes / single-use pairing end to end |
| `pnpm test:link` / `pnpm test:phantom` | Playwright: taps queued while linking and the relay's link details / a phantom-beam ghost caught in a jar on the phone |
| `pnpm playtest <app>` | The Kiro CLI playtester agent plays a session and writes a report to `docs/playtests/` |

If port 5173 or 5174 is taken, run an app on another port with `pnpm --filter tether-deck exec vite --port 5183`.

## Repository layout

```
.kiro/            specs (EARS requirements → design → tasks), steering, hooks
tetherkit-core/   the skeleton SDK (protocol, transport, sensors, feedback, React UI kit) + fast-check tests
signaling-relay/  WebSocket signaling + relay (in-memory rooms, rate limits) + Dockerfile + fly.toml
tether-deck/      app 1: presenter remote, laser, 3D inspector
phantom-beam/     app 2: horror flashlight / EMF game + game-rule property tests
e2e/              Playwright suites (layout, pairing, link, phantom)
scripts/          the Kiro CLI playtest runner
docs/             deployment, testing, demo script, Kiro write-up, Devpost text
video/            the demo video pipeline (no media committed)
PRD.md            the product requirements (EARS) written before any code
ARCHITECTURE.md   the system design written alongside the PRD
```

## Build your own controller in 10 minutes

```tsx
// Desktop
import { useEffect } from 'react';
import { PairingCard, VirtualPhoneEmulator, useAnimationFrame, useTetherHost } from 'tetherkit-core/react';

function Host() {
  const { host, state } = useTetherHost({ app: 'my-app' });
  useAnimationFrame(() => {
    const { nx, ny, roll, primaryHeld } = host.getLatestFrame(); // [-1, 1], read every frame
    moveCursor(nx, ny, roll, primaryHeld);
  });
  useEffect(
    () => host.onAction((a) => {
      if (a.action === 'fire') host.sendFeedback({ vibratePattern: [30], audioCue: 'click' });
    }),
    [host],
  );
  return <>
    <PairingCard state={state} emulatorOpen={!!state.emulatorUrl}
      onToggleEmulator={() => (state.emulatorUrl ? host.stopEmulator() : host.startEmulator())} />
    <VirtualPhoneEmulator src={state.emulatorUrl} onClose={() => host.stopEmulator()} />
  </>;
}

// Phone (/control)
import { TetherController } from 'tetherkit-core';
import { ConnectScreen, HoldButton, useTetherController } from 'tetherkit-core/react';

function Controller() {
  const { controller, state } = useTetherController();
  if (state.status === 'idle') return <ConnectScreen controller={controller} state={state}
    target={TetherController.targetFromSearch()} appName="my-app" />;
  return <>
    <HoldButton label="AIM" onHoldChange={(h) => controller.setPrimaryHeld(h)} hotkey=" " />
    <button onClick={() => controller.sendAction('fire')}>FIRE</button>
  </>;
}
```

`controller.sendAction()` returns what happened to the action: `sent`, `queued` (made while the phone is still linking; it goes out once, in order, when the link comes up, or expires after 6 s), or `rejected` with a reason. `controller.onActionOutcome()` reports the final outcome of each queued action. `ActionButton` and `LinkNotice` in `tetherkit-core/react` show this on the phone.

Copy `tether-deck/` or `phantom-beam/` for a working starting point. Each one is a single Vite build in which `/` is the desktop host and `/control` is the phone.

## Privacy & security

- Only orientation, touch deltas and button states leave the phone. The camera is never used.
- Rooms live in memory and expire after 15 minutes of inactivity.
- Pairing is single-use (see *How it works*). The QR token, the phone's resume secret and the desktop's host key are three separate random secrets (144 bits each). The relay stores only their SHA-256 hashes and compares them in constant time. Tests: P12–P14 in `signaling-relay/tests/pairing.pbt.test.ts`, and `pnpm test:pairing`.
- The relay enforces per-client rate limits for connections and room operations. The client address comes from one configured source (`CLIENT_IP_SOURCE`), so forged `X-Forwarded-For` or `Fly-Client-IP` headers don't get around them, and IPv6 clients are limited per /64. Tests: P15 and the 40-connection test in `signaling-relay/tests/relay.test.ts`.
- The relay also has a per-connection message budget, a 4 KB frame cap, a cap on active rooms, and an optional origin allow-list.
- Local `.glb` and Markdown files are parsed in the browser and never uploaded.
- Every inbound message is validated and clamped (`decodeMessage`, property-tested against arbitrary input).

## Built with Kiro

The `/.kiro` folder holds the full trail:

- **Specs** in EARS notation for the protocol and for each app, with correctness properties linked to tests.
- **Steering** for product, tech, structure, plus two file-scoped rules: browser sensor safety and the protocol contract.
- **Hooks:**
  - Saving protocol, sensor or feedback code runs the core property tests.
  - Saving game rules runs the game properties.
  - Saving the protocol spec asks the agent to reconcile the types.
  - Saving controller UI or app styles runs the phone-layout check at six sizes.
  - A guard fails if `/.kiro` ever becomes git-ignored.
- **A custom agent:** `.kiro/agents/playtester.json`, a read-only QA agent with the Playwright MCP server, run headless by Kiro CLI (`pnpm playtest <app>`) and as a sub-agent in the IDE.

Details are in [docs/KIRO_WRITEUP.md](docs/KIRO_WRITEUP.md).

**Work done outside Kiro.** The Kiroween Kiro credits ran out on 2026-12-01. The rest of the work was done in Claude Code, and the git history shows each commit:
- the deployment (Railway relay, Cloudflare Pages);
- the `pairing-security` and `controller-reliability` specs. Kiro wrote their requirements, designs and task lists; Claude Code then implemented the tasks and kept the protocol spec in sync.
- the `phantom-haunting` upgrade of phantom-beam (the jar capture, the shader entities and film look, three waves and the Matron, the voice in the phone, adaptive quality). Its design and task list were written in Claude Code too, not Kiro, and both are headed "Written outside Kiro" in [`.kiro/specs/phantom-haunting/`](.kiro/specs/phantom-haunting/). The phantom-beam requirements it changed (90 s, 6 entities, the 3-flashes-a-second rule) are marked "changed outside Kiro".
- the realism pass on 2026-12-02: the narrow flashlight and the painted entities lit only by it, with twitching movement. It is an addendum to the `phantom-haunting` design, and the two phantom-beam criteria it changed are marked "changed outside Kiro".
- the aim tuning on 2026-12-04: the flashlight follows a smaller wrist turn (±25° yaw and ±20° pitch for the full range, was ±40° and ±30°).
- the demo video and its pipeline in [`video/`](video/).

## License

[MIT](LICENSE). Third-party components are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
