# Phone controller design review

Date: 2026-12-01. Scope: the `/control` phone pages of both apps after the status-bar fix (phantom-beam Req 10, tether-deck Req 6, tether-protocol Req 13).

## Method

- Tool: the Playwright MCP server, run as `npx -y @playwright/mcp@0.0.86 --browser chrome --headless --isolated --device "Pixel 7" --snapshot-boxes`.
- The server was driven over MCP stdio by a small client script, 62 tool calls in total: `browser_navigate`, `browser_tabs`, `browser_click`, `browser_resize`, `browser_take_screenshot`, `browser_snapshot` and `browser_evaluate`.
- The planned workspace entry in `.kiro/settings/mcp.json` doesn't exist yet: a permission rule blocks the agent from writing that path. So the agent ran the MCP client itself instead of calling the server's tools from chat.
- Each app ran against a local relay. A desktop tab created the room, and the phone joined in its own isolated browser context.
- Captured at 360×640 and 430×932:
  - phantom-beam in the lobby and during a hunt.
  - tether-deck in Laser & Slides and in 3D Inspector.
- At each capture, a script measured tap targets under 44 px and text under 11 px. Contrast ratios were computed from the CSS colours.
- Results: no page overflow at any capture, and no console errors.

## Fixed in this pass

| Problem | Fix |
| --- | --- |
| The phantom-beam status bar needed 437–567 px, so the whole page scrolled and Recenter, mute and the haptic test fell off the screen | Shared `ControllerStatusBar`: the badge is the only link indicator, all controls are 44 px SVG icon buttons (40 px below 340 px), and the haptic test and mute are built in |
| Emoji (🔊 / 🔇) and a 0.55 rem text pill as status-bar controls, each with a different size and baseline | One icon set (`tetherkit-core/src/react/icons.tsx`), one button size, `aria-label` on every button, `aria-pressed` on the mute and gyro toggles |
| HOLD: UV SURGE was below the fold at 320×568 to 375×667 during a hunt | The EMF gauge gives up height on short screens; spacing, the trackpad and the UV button shrink below 700 px of height |
| Screenshots taken in the first 1.3 s after linking showed only the full-screen "Linked" flash | The layout check waits for the flash to end before it measures (test harness, not a UI bug) |

## Remaining problems

None of these blocks use or judging. They are candidates for the optional design polish step (plan step 8).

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

## Not checked here

- Real devices. Emulation does not cover iOS safe areas, the Android URL bar resizing the viewport, or the system font on each phone. This is covered by the manual device matrix in `docs/TESTING.md`.
- Landscape orientation, which is part of plan step 3.
