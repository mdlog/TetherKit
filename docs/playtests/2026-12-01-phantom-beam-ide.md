# Playtest: phantom-beam

**Verdict:** PASS. The phone linked over P2P in 372 ms, and the hunt was won with all 4 spirits purified. The host's end screen shows the same result.

| Metric | Value |
| --- | --- |
| Link time (Connect tap → linked) | 372 ms |
| Transport (phone / desktop HUD) | p2p / P2P |
| Desktop HUD | P2P 2.0 ms 4 Hz 6 fps TOUCH 100% (read after the hunt ended) |
| Feedback events received | 393 (EMF 386, max 0.948; vibration 7; audio cues click 1, warning 1, banish 4; sync updates 386) |
| Game result | won (lost reason: none); banished 4/4, firstBanishMs 3809; maxEmf 0.948, lockAcquisitions 4, holdMs 14912; sanity 28 %, score 761, time left 24.9 s. Host overlay matches: "AREA PURIFIED The corridor falls silent. PURIFIED 4/4 SCORE 761 SANITY 28% PLAY AGAIN" |
| Console errors | host 0, phone 0 |

## What worked
- Host room 9HPWPB (code "9HP WPB") was ready on the first `host-room.js` call.
- The phone went idle → connecting (56 ms) → negotiating (93 ms) → p2p chosen (303 ms) → connected (372 ms), with no errors.
- Phone and host both reported P2P. The host pairing card said "Controller connected".
- EMF feedback reached the phone (386 samples, 0 to 0.948) and drove the seek loop to 4 lock acquisitions.
- Downstream haptics and audio arrived: 7 vibration patterns (for example `[60,40,140]` and `[80,60,80,60,300]`) and the audio cues click 1, warning 1, banish 4.
- The hunt was won 23,793 ms after the seek loop started. The first banish came at 3,809 ms and UV Surge was held for 14,912 ms in total.
- The phone's final syncState (phase won, banished 4/4, score 761, sanity 28) matches the host overlay exactly.

## What broke
- No step failed in this run.
- Host console warning: "THREE.WebGLShadowMap: PCFSoftShadowMap has been removed. Using PCFShadowMap instead." This comes from `phantom-beam/src/host/CorridorEngine.ts:102` (`renderer.shadowMap.type = THREE.PCFSoftShadowMap;`). Three r187 falls back to PCFShadowMap, so the soft shadows the code asks for are not rendered.
- Host console warning at 531 ms: "WebSocket connection to 'ws://localhost:35415/tether-signal' failed: WebSocket is closed before the connection is established" (`tetherkit-core/src/transport/signaling-client.ts:63`). Pairing still worked. The cause was not checked; a dev-mode double mount is possible.
- The host HUD showed 6 fps, and the screenshot showed 4 fps, in this headless Chrome. The log also has 4 "GL Driver Message … GPU stall due to ReadPixels" warnings between 1,190 and 1,591 ms. This is probably headless software rendering. Frame rate on real hardware was not measured.

## Session log
1. Open host: navigated to http://localhost:35415/. `host-room.js` returned ready on the first try, with room 9HPWPB and joinUrl `http://localhost:35415/control?room=9HPWPB&token=<redacted>`.
2. Open phone: opened a new tab in isolated context "phone", resized it to 390 × 844, and "Connect & Enable Sensors" appeared.
3. Connect: `phone-connect.js` returned ok. On the first `phone-state.js` call, status was connected, transport p2p, linkMs 372.
4. Waited for "EMF LINKED" to disappear, which it did. The phone showed TIME 1:00, SANITY 100%, PURIFIED 0/4, SCORE 0. Tapped START HUNT.
5. Waited 1 s and ran `phone-seek.js`, which returned started. Tool-call latency put about 11 s of hunt time before the seek loop started: game time used was 35.1 s (60 − 24.9), but the seek loop ran for 23.8 s. So firstBanishMs counts from the start of the seek loop, not from START HUNT.
6. Polled after 5 s: `seek.running` was false, reason "hunt-ended", phase "won".
7. Collected results. Phone console had 0 errors. `host-state.js` returned hudBadge "P2P" and the overlay text quoted above. Host console had 0 errors and 6 warnings (listed above). Host screenshot: `e2e/screenshots/playtest/page-2026-12-01T05-51-54-447Z.png` (local only, git-ignored).

---

<sub>Run from the Kiro IDE on 2026-12-01: the main Kiro chat session invoked the workspace custom agent `playtester` as a sub-agent (`invoke_sub_agent`). Servers came from `pnpm playtest phantom-beam --serve 15` (local relay and `phantom-beam` dev server on free ports). The agent's report was returned to the chat, and the main session saved it to this file, redacting the pairing token. Duration about 3 min, from the first host console log (05:48:53 UTC) to the screenshot (05:51:54 UTC). The tool-call count and credits were not shown to the calling session.</sub>
