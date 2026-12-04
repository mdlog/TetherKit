# Devpost submission text

Copy each block into the matching Devpost field. Fill in the URLs once the apps are deployed.

## Project name

TetherKit

## Elevator pitch (max 200 characters)

Turn any phone into a motion controller, touchpad and haptic unit for a desktop web app. Scan a QR code: no install, no webcam. One lean skeleton, two very different apps.

## Category

Skeleton Crew

## Links

- Repository: https://github.com/mdlog/TetherKit
- tether-deck (app 1): https://tetherkit.pages.dev
- phantom-beam (app 2): https://phantom-beam.pages.dev
- Demo video: https://youtu.be/VAzbgKqxOU0

## Built with

typescript, react, vite, three.js, webrtc, websockets, node.js, fast-check, vitest, kiro, claude-code, railway, cloudflare-pages

---

## About the project (paste from here)

### Inspiration

Interactive web demos, 3D viewers and browser games are still stuck with a mouse. The usual way out, webcam gesture tracking, fails in a dark room, burns CPU, and asks people to switch on a camera. Meanwhile everyone already holds a gyroscope, a touchscreen, a speaker and a vibration motor in their pocket.

Wiring a phone to a desktop page by hand is a lot of plumbing: QR pairing, WebRTC and ICE, a relay for when peer-to-peer fails, sensor calibration, iOS permission rules, and wake locks. TetherKit is that plumbing packaged as a small skeleton, so a new phone-controlled app starts from working code instead of a blank page.

### What it does

You scan a QR code and the phone becomes a 60 Hz controller for the desktop page. Nothing is installed, and there is no webcam tracking: the phone's own sensors do the work. To show the skeleton is flexible, two apps with opposite moods are built on it:

- **tether-deck** (productivity): a gyroscopic laser pointer, a presenter remote that shows speaker notes and a timer on the phone, and a wrist-controlled orbit tool for 3D models. You can load your own Markdown slides or `.glb` model, and they are parsed in the browser without being uploaded.
- **phantom-beam** (Kiroween horror): a 90-second haunted-corridor game in three waves, six entities in all, with the Matron last. The phone is your flashlight and EMF meter. The beam is narrow and the corridor dark, so you have to sweep to find them: a pale woman with wet hair over her face, a gaunt hunched figure, a widow behind a lace veil. Each is lit only where your light falls, holds still, then twitches. As a ghost gets closer, the meter clicks and buzzes faster and whispers come from the ghost's side. Lock onto it and its whisper moves into your hand, from the phone's own speaker. Hold UV Surge and in a dark room the phone screen blazes purple and lights up the room; the banished ghost streams out of the desktop toward you and is sealed in a jar on your phone. The Matron takes twice the UV and, halfway through, blinks to the other side of the corridor. Jump scares can be turned off.

**No phone handy?** Both apps have **Try Virtual Phone (Split-View)**. The real controller page opens beside the desktop view and links over `BroadcastChannel` with the same protocol, so every feature can be tested on one laptop.

### How I built it

- **tetherkit-core** is the skeleton: pairing, transports, the sensor pipeline, feedback, and a small React UI kit. It is 16.3 KB gzipped against a 25 KB budget.
- **Two DataChannels.** `tether-sensor` is unordered with no retransmits, so a lost frame never delays a newer one. `tether-control` is reliable and carries actions, haptics and state sync.
- **Fallbacks at every layer.** If WebRTC doesn't connect within 4 s, traffic goes through a WebSocket relay. If gyro permission is denied, or the page runs in an in-app browser, a touch trackpad takes over. On phones without the Vibration API (iOS), a Web Audio click and an edge glow stand in for it.
- **Sensor math.** Pointing comes from the device's direction vector instead of raw Euler angles, so steep tilts don't flip. Deltas are wrapped to ±180° and smoothed by a One Euro filter: steady when the hand is still, nearly lag-free on a fast turn.
- **signaling-relay** is a small Node WebSocket server with in-memory rooms, **single-use pairing** (the first phone claims the room and gets a resume secret; anyone else is refused and the host is told; "Pair a different phone" hands it over), hashed secrets, per-client rate limits keyed on one trusted client-IP source, and a 4 KB frame cap. Property tests back each of these claims (P12–P14 as one model-based test against the real room manager, P15 for the client address), along with a socket-level suite.
- All 3D models, textures, ghost figures and sounds are generated in code. The apps ship no image, model, font or audio files; the only images in the repo are documentation screenshots and the README logo.
- **The haunting look.** The entities are painted in code and lit only by the flashlight, with its cone and distance fall-off, so a ghost outside the beam stays dark. They hold still, then snap to a new pose in a single frame. UV burns them away from the hem up. Candles gutter as they pass, and a film look adds bloom, grain, a vignette and an aberration that grows as sanity falls. No light on either screen flashes more than 3 times a second. A slow machine steps the effects down by itself (below 30 fps for 2 s).

I built it in the Kiro IDE, starting from an EARS-style PRD and architecture doc. Kiro specs, steering, hooks and property-based tests kept it honest as it changed. The details are in the "How I used Kiro" section.

**Built outside Kiro.** My Kiroween Kiro credits ran out on 2026-12-01, and I continued in Claude Code: the deployment, the implementation of the `pairing-security` and `controller-reliability` specs that Kiro had written, and the whole `phantom-haunting` upgrade of phantom-beam (the jar capture, shader entities and film look, waves and the Matron, the voice in the phone, adaptive quality), the realism pass on 2026-12-02 (the narrow flashlight and the painted, beam-lit entities), and the aim tuning on 2026-12-04 (the flashlight now follows a smaller wrist turn). Their design (with a task list for the upgrade, and an addendum for the realism pass) was written in Claude Code as well; it lives in `.kiro/specs/phantom-haunting/` headed "Written outside Kiro", and the git history shows every commit.

### Challenges I ran into

- **iOS permissions.** Motion sensors, audio and the wake lock must all be requested inside the same tap. That forced a single `connectFromGesture()` entry point.
- **Euler angles flip** when the phone tilts steeply, so pointing had to be rebuilt on direction vectors.
- **P2P is not guaranteed.** Some networks block it, so the relay fallback had to be automatic and fast. In a local test, a forced ICE failure fell back to the relay in about 4.9 s.
- **A test that proved nothing.** The first game-rule property passed 150 runs, but none of those runs ever banished a ghost. The generators had to be redesigned, and the property now asserts its own coverage.
- **Making the horror game fair.** A headless simulation across 5 seeds and 4 player strategies tuned walking speed, ghost speed and fog so that good aim wins and idling loses.

### Accomplishments that I'm proud of

- A 16.3 KB (gzipped) core that carries two very different apps.
- Every feature can be tested on a single laptop through the Virtual Phone, which matters because judges may not pick up a phone.
- 57 fast-check properties over the protocol, sensor math, feedback, the relay and the game rules. The decoder is fuzzed with 2,000 runs per property and never throws.
- Feedback goes both ways: the phone steers the desktop, and the desktop pushes EMF readings, haptics, audio and even a screen flash back into your hand.

### What I learned

- A property-based test can pass for the wrong reason. Each property now checks that its interesting case actually happened.
- Scoping steering with `fileMatch` keeps strict rules precise. The sensor rules only load when sensor code is open.
- Specs earn their keep after the first build: they stopped the code from drifting while I changed things based on real-phone testing.

### What's next for TetherKit

- Several phones in one room, for party games and multiplayer.
- Upload and keep your own slide decks and 3D models, instead of only loading them locally in the browser.

---

## How I used Kiro

Paste the contents of [KIRO_WRITEUP.md](KIRO_WRITEUP.md) here, or into a separate field if the form has one.
