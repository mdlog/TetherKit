# Playtest: phantom-beam

**Verdict:** PASS. The phone linked over P2P in 356 ms and the scripted hunt banished 4/4 phantoms. The host overlay showed "AREA PURIFIED", and neither tab logged a console error.

| Metric | Value |
| --- | --- |
| Link time (Connect tap → linked) | 356 ms |
| Transport (phone / desktop HUD) | p2p / P2P |
| Desktop HUD | P2P 0.9 ms 4 Hz 7 fps TOUCH 100% |
| Feedback events received | 254 (EMF 248, max 0.693; vibration 6; audio cues click 1, banish 4; sync updates 248) |
| Game result | Won, no lost reason. Banished 4/4, first banish at 2672 ms. maxEmf 0.693, 4 lock acquisitions, 11559 ms hold. Sanity 100%, score 962, time left 32.1 s. The host overlay confirms it: "AREA PURIFIED … PURIFIED 4/4 SCORE 962 SANITY 100%". |
| Console errors | host 0, phone 0 |

## What worked
- The room code (LXH NWF) and `joinUrl` were ready on the first `host-room.js` call.
- The phone connected over P2P in 356 ms. The status log ran idle, connecting, negotiating, p2p, connected.
- The phone showed "EMF LINKED" and then cleared it. START HUNT started the hunt.
- The seek loop ended with `hunt-ended` after 18491 ms (1155 ticks). The phone's win state matches the host overlay.
- Phone feedback arrived: 6 vibration patterns, the last being [80,60,80,60,300], and 4 `banish` audio cues.
- The host showed "Controller connected" with a P2P badge.

## What broke
- Nothing observed. Notes that are not failures:
  - The host HUD showed 7 fps and 4 Hz at the end of the run. I did not check what the HUD shows during play, and I did not test whether 7 fps is normal for this headless browser.
  - The host screenshot showed "Click anywhere to enable sound". Audio on the desktop was not tested.
  - The host console had 6 warnings, which I did not inspect.
  - The harness saved snapshots and screenshots under `e2e/screenshots/playtest/`. These are tool output, not files I wrote.

## Session log
1. Open host: `http://localhost:35973/` (URL given in the request). `host-room.js` returned ready on the first call, with room LXHNWF.
2. Open phone: new isolated tab "phone" with the `joinUrl`. I resized to 390×844 and "Connect & Enable Sensors" appeared. The first resize ran on the host tab, before the phone tab existed. I resized the phone tab again.
3. Connect: `phone-connect.js` returned started. `phone-state.js` showed connected on the first poll, with linkMs 356 and transport p2p.
4. Session: "EMF LINKED" went away. I tapped START HUNT, waited 1 s, then ran `phone-seek.js`. After 20 s, `phone-state.js` showed `seek.running` false, phase won, banished 4/4.
5. Collect: `host-state.js` returned HUD "P2P 0.9 ms 4 Hz 7 fps TOUCH 100%" and the overlay "AREA PURIFIED". Console errors were 0 on both tabs. I took one host screenshot.

---

<sub>Run by `pnpm playtest phantom-beam` on 2026-12-01: Kiro CLI 3.8.0, engine v3, headless (`--no-interactive`), custom agent `playtester`. Local relay and `phantom-beam` dev server on free ports. Wall time 108 s, 31 tool calls (9 of them Kiro CLI 3.8.0's "Tool Load" schema fetches), 2.78 credits, run status `success` (exit 0). The kiro-cli binary was replaced with 3.8.0 at 13:37 WITA, just as the tether-deck run started (that run had already read 3.4.0). The update was automatic; nobody ran `kiro-cli update`. Errors reported by Kiro (an unrelated user-level MCP server, not used by this agent): MCP server "pencil" failed to connect: spawn /tmp/.mount_Pencil0zMt2N/resources/app.asar.unpacked/out/mcp-server-linux-x64 ENOENT.</sub>
