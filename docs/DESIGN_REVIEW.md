# Design review

Two passes on 2026-12-01:
- **Pass 2, the judge's path** (below): both apps as a first-time visitor without a phone, end to end, plus the error paths. It produces a ranked list of 12 issues, waiting for approval.
- **Pass 1, the phone controller layout** (further down): the status-bar fix and the phone pages only.

## Pass 2: the judge's path

### Method

- **Tool.** The Playwright MCP server (`@playwright/mcp` 0.0.86, headless Chrome), driven over MCP stdio by a client script: about 230 tool calls over six runs, mostly `browser_run_code_unsafe`, `browser_take_screenshot`, `browser_resize`, `browser_navigate`, `browser_tabs` and `browser_console_messages`. The workspace `mcp.json` entry still doesn't exist, so the agent ran the client itself.
- **Where.** Production (https://tetherkit.pages.dev, https://phantom-beam.pages.dev) for the landings, the deck run, the phantom-beam loss and the error paths. A local dev server for the phantom-beam win, because that run plays through the dev-only hooks (`scripts/playtest/phone-seek.js`, phone-side signals only).
- **Paths walked:**
  - Landing at 1440×900 and 1280×720, with a screenshot 1.5 s after load.
  - The Virtual Phone paired; deck: laser, 3D inspector and orbit, NEXT to the last slide and once more.
  - phantom-beam: a loss (START HUNT, then no input) and a win (4/4).
  - Errors: relay unreachable (all signaling sockets refused), wrong room code, a second phone opening the same QR link, host tab closed, phone in landscape (844×390).
- **Screenshots:** `docs/design/before/`.

### What already works

- The room code appeared about 3 s after navigation on production (4.3 s and 4.5 s including the 1.5 s screenshot).
- The Virtual Phone links at once, also with the relay unreachable. The pairing card then says "Signaling offline — retrying. The emulator still works."
- Both apps played to the end:
  - deck: 5/5, and NEXT at the end stays on 5/5;
  - phantom-beam: a win, 4/4, score 1002, sanity 100 %, 21 s;
  - phantom-beam: an idle loss, SANITY LOST at about 34 s.
- A wrong code shows "Room not found or expired. Check the code on the desktop screen." A closed host tab shows DESKTOP AWAY plus "The desktop page is gone. Reopen it — this phone reconnects automatically."
- No page scrolls at 1440×900 or 1280×720. Console errors: deck 2 (not inspected yet), phantom-beam 0.

### Ranked issues (proposed, not yet approved)

Effort: S under an hour, M a few hours, L most of a day.

| # | Issue | Evidence | Proposed fix | Effort |
| --- | --- | --- | --- | --- |
| 1 | **phantom-beam: the biggest button starts a hunt nobody can control.** With no phone linked, START HUNT (and Enter) starts the game in attract mode. A first-time visitor clicks it, watches the beam sweep by itself, and loses after about 34 s with no idea why. This breaks the 5-second test | `phantom-landing-1440x900.jpg`, `phantom-idle-14s.jpg`, `phantom-loss.jpg` | While no controller is linked, the lobby's primary button is **OPEN VIRTUAL PHONE** (it opens the emulator), with a small "or scan the QR code" line, and Enter does the same. Once a phone links, it becomes START HUNT as today | S |
| 2 | **phantom-beam at 1280×720: the lobby collides with the pairing card.** On landing, the card covers the "P" of the title. With the Virtual Phone open, the title wraps to two lines, the tether-deck link drops to a second row, and START HUNT is half hidden behind the slim pairing bar | `phantom-landing-1280x720.jpg`, `phantom-vp-1280x720.jpg` | Size the title from the stage width and height (`clamp()` with `vw` and `vh`) so it stays on one line. Cap the how-to steps at one line each, so steps 2–4 get shorter. Reserve the pairing dock's height at the bottom of the lobby, so the CTA never sits under it. Keep the header on one row | M |
| 3 | **tether-deck Virtual Phone at 1280×720: the laser pad slides under HOLD TO LASER.** The emulator's phone is about 335×520, below the smallest size the layout check measures (320×568). The pad's frame and "Drag to aim the laser" overlap the hold button, and the notes are cut mid-line. The layout check can't see overlaps between controls | `deck-vp-linked-1280x720.jpg` | Below 600 px of height: notes clamp to 3 lines with a fade; the timer row gets tighter; the hold button and pad each get a 64 px minimum. Add a new layout-check code **X** (two controls overlap) and the emulator size (335×520) to `pnpm test:layout` | M |
| 4 | **Phone landscape is broken in both apps.** deck: HOLD TO LASER covers the notes and pad, and the pad hint lands on PREV/NEXT. phantom-beam: the EMF gauge collapses, and the LEDs and readout overlap the stats row | `deck-phone-landscape.jpg`, `phantom-phone-landscape.jpg` | CSS-only landscape layouts from the `controller-reliability` design: status bar on top, then two columns (`@media (orientation: landscape) and (max-height: 500px)`), with safe-area padding. Add 640×360, 844×390 and 932×430 to `pnpm test:layout`. The gyro-axis remap stays in `controller-reliability` | L |
| 5 | **phantom-beam loss screen: the result fights the ghost.** The ghost that touched you stays full-size behind the result, and the grey line "They got too close." sits on its red eyes. On the phone, SANITY LOST is the same green as a win | `phantom-loss.jpg`, `phantom-loss-phone.jpg`, `phantom-win-phone.jpg` | Add a dark radial scrim behind the result block. Fade the scene to about 30 % while the result shows (an instant change under reduced motion). On the phone, show a lost result in blood red and keep the win green. The horror tone stays | S |
| 6 | **The QR area is a pale grey slab while loading and while offline.** For the first 1–3 s, and forever when the relay is unreachable, a light box with a tiny spinner is the brightest thing on the page, next to "··· ···" and a disabled "Copy link" | `deck-landing-1440x900-1s5.jpg`, `err-relay-unreachable-host.jpg` | Use a dark skeleton for the QR while connecting. After about 6 s offline, replace the QR with a short offline panel ("Can't reach the pairing server. Real phones can't join right now; the Virtual Phone still works"), keep the Virtual Phone button as the primary action, and hide the code and Copy link. Shared `PairingCard` | S |
| 7 | **The most important judge button wraps.** "Try Virtual Phone (Split-View)" breaks as "(Split- / View)" in both pairing cards | `deck-landing-1280x720.jpg`, `phantom-landing-1440x900.jpg` | Label it "Try Virtual Phone", with a caption "Split view, no phone needed" under the button. Shared `PairingCard` | S |
| 8 | **tether-deck phone tap targets under 44 px** (Pass 1 items 1–2): the mode tabs are 38 px tall; Start, Reset and Next model are 29 px | `deck-vp-linked-1440x900.jpg`, `deck-inspector.jpg` | `min-height: 44px` on the segmented tabs and the deck's small phone buttons, checked at 320×568 by the layout check | S |
| 9 | **Phone controls look live when they can't act.** With the desktop tab gone, NEXT stays bright cyan, and a tap does nothing | `err-host-closed-phone.jpg` | While the phone isn't linked, dim the action buttons in both apps (0.55 opacity plus a dashed outline, so it isn't colour alone) and keep the existing banner. This is the visual half of `controller-reliability` Req 2.3; the action queue stays in that spec | S |
| 10 | **Slide 2 makes a false claim** that a judge reads while trying the deck: "The QR code carries a 6-character room code and a one-time token" | `deck-slide-2.jpg`, `tether-deck/src/assets/tetherkit-deck.md:13` | Say what's true today: "a 6-character room code and a random token". `pairing-security` changes it again once tokens really are single-use | S |
| 11 | **phantom-beam desktop uses emoji as icons.** The mute button and the "🔊 Click anywhere to enable sound" toast use 🔊/🔇, unlike the SVG icons on the phone (Pass 1 item 9) | `phantom-landing-1440x900.jpg` | Export `SpeakerIcon` from the UI kit and use it in both places. Style the toast like the HUD | S |
| 12 | **phantom-beam phone stat labels are 8.8 px** (TIME, SANITY, PURIFIED, SCORE; Pass 1 item 4), the smallest text in either app | `phantom-loss-phone.jpg` | 10.5 px labels, keeping the narrow-screen letter spacing, checked at 320×568 | S |

### Found, but fixed elsewhere

- **A second phone takes over silently.** It opened the same QR link and replaced the first phone ("This room was opened on another device."). The desktop kept saying "Controller connected" and gave no notice. This is the P0 pairing bug: the fix is `pairing-security` (single-use pairing, refusal notices, "Pair a different phone"). Evidence: `err-phoneA-replaced.jpg`, `err-host-after-second-phone.jpg`.
- **Gyro axes in landscape** are wrong until `controller-reliability` task 3 remaps them. Issue 4 only fixes the layout.

## Pass 1: phone controller layout

Scope: the `/control` phone pages of both apps after the status-bar fix (phantom-beam Req 10, tether-deck Req 6, tether-protocol Req 13).

### Method

- Tool: the Playwright MCP server, run as `npx -y @playwright/mcp@0.0.86 --browser chrome --headless --isolated --device "Pixel 7" --snapshot-boxes`.
- The server was driven over MCP stdio by a small client script, 62 tool calls in total: `browser_navigate`, `browser_tabs`, `browser_click`, `browser_resize`, `browser_take_screenshot`, `browser_snapshot` and `browser_evaluate`.
- The planned workspace entry in `.kiro/settings/mcp.json` doesn't exist yet: a permission rule blocks the agent from writing that path. So the agent ran the MCP client itself instead of calling the server's tools from chat.
- Each app ran against a local relay. A desktop tab created the room, and the phone joined in its own isolated browser context.
- Captured at 360×640 and 430×932:
  - phantom-beam in the lobby and during a hunt.
  - tether-deck in Laser & Slides and in 3D Inspector.
- At each capture, a script measured tap targets under 44 px and text under 11 px. Contrast ratios were computed from the CSS colours.
- Results: no page overflow at any capture, and no console errors.

### Fixed in this pass

| Problem | Fix |
| --- | --- |
| The phantom-beam status bar needed 437–567 px, so the whole page scrolled and Recenter, mute and the haptic test fell off the screen | Shared `ControllerStatusBar`: the badge is the only link indicator, all controls are 44 px SVG icon buttons (40 px below 340 px), and the haptic test and mute are built in |
| Emoji (🔊 / 🔇) and a 0.55 rem text pill as status-bar controls, each with a different size and baseline | One icon set (`tetherkit-core/src/react/icons.tsx`), one button size, `aria-label` on every button, `aria-pressed` on the mute and gyro toggles |
| HOLD: UV SURGE was below the fold at 320×568 to 375×667 during a hunt | The EMF gauge gives up height on short screens; spacing, the trackpad and the UV button shrink below 700 px of height |
| Screenshots taken in the first 1.3 s after linking showed only the full-screen "Linked" flash | The layout check waits for the flash to end before it measures (test harness, not a UI bug) |

### Remaining problems

None of these blocks use or judging. Pass 2 folds items 1, 2, 4 and 9 into its ranked list (issues 8, 12 and 11).

| # | App | Where | Problem | Measured | Suggested fix |
| --- | --- | --- | --- | --- | --- |
| 1 | tether-deck | Mode switch (3D Inspector / Laser & Slides) | Tap targets are under 44 px tall | 161×38 at 360 px, 196×38 at 430 px | `min-height: 44px` on the segmented buttons |
| 2 | tether-deck | Timer Start / Reset, Next model | Tap targets are well under 44 px tall | 54×29, 58×29, 97×29 | Use full-size `tk-btn` (44 px) in the controller; check the 320×568 fit afterwards |
| 3 | tether-deck | Notes card at 430×932 | The card is about 340 px tall for four lines of notes, which leaves a large empty block above the trackpad | Visual | Cap the notes height and give the trackpad the spare space |
| 4 | phantom-beam | TIME / SANITY / PURIFIED / SCORE labels | The smallest text in either app. Below 375 px the letter spacing is reduced to fit PURIFIED, which looks cramped | 8.8 px; contrast 5.4:1 (passes AA) | 10–10.5 px labels with the narrow-screen spacing kept |
| 5 | phantom-beam | HOLD: UV SURGE on short screens | The 104 px progress ring crosses the label and sub-label when the button is 112 px tall | Visual, 360×640 | Scale the ring with the button height, or draw it as an outline of the button |
| 6 | both | Status bar | Icon-only buttons have accessible names but no visible text. A first-time user may not recognise the tilt and crosshair icons. The gyro toggle in touch mode is grey and can read as disabled | Visual | A one-time hint row after linking ("tilt icon: gyro on/off · crosshair: recenter") |
| 7 | phantom-beam | Status-bar button outlines | The button borders are faint against the dark background. The icons carry the contrast, so this is cosmetic. The dashed border on the audio-fallback haptic button is hard to see | Border ≈ 1.4:1; icon 12.6:1 | Raise the border alpha inside the status bar |
| 8 | phantom-beam | Banner while the badge shows RECONNECTING… | The banner says "Linking with the corridor…" while the badge says RECONNECTING…, so the two labels disagree | Visual | Derive the banner text from the same status as the badge |
| 9 | phantom-beam | Desktop HUD (not the phone) | The desktop mute control still uses the 🔊 / 🔇 emoji, unlike the phone | Code: `phantom-beam/src/host/HostApp.tsx` | Export `SpeakerIcon` from the UI kit and use it here |

### Not checked here

- Real devices. Emulation does not cover iOS safe areas, the Android URL bar resizing the viewport, or the system font on each phone. This is covered by the manual device matrix in `docs/TESTING.md`.
- Landscape orientation, which is part of plan step 3.
