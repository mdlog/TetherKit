# Playtest: tether-deck

**Verdict:** PASS. The phone linked over P2P, and slides, laser, 3D inspector and model switch all worked with no console errors. I made one test-procedure mistake in the slide step and redid it (see the session log).

| Metric | Value |
| --- | --- |
| Link time (Connect tap → linked) | 100 ms |
| Transport (phone / desktop HUD) | p2p / P2P |
| Desktop HUD | P2P 0.9 ms 3 Hz 60 fps TOUCH 100% (from the final screenshot; the same HUD read 0.4 ms 4 Hz earlier in the run) |
| Feedback events received | 142 (EMF 0, max not measured; vibration 10; audio cues 0; sync updates 132) |
| Game result | Slides reached 3/5. The laser drew 2534 lit pixels. The inspector and model switch worked: `sync.mode` was "inspector" and `modelIndex` went 0 → 1 ("Mechanical Gyro Artifact"). After Laser & Slides and one PREV, the host showed 2/5. |
| Console errors | host 0, phone 0 |

## What worked
- The host room code was ready at once (`G34JVV`). The phone page loaded with the "Connect & Enable Sensors" button.
- The phone went idle → connecting → negotiating → connected, and the transport was p2p at 100 ms.
- Phone NEXT ×2 moved the host to 3/5.
- With the phone's trackpad at (0.3, 0.2) and primary held, the host laser overlay had 2534 lit pixels.
- 3D Inspector and Next model switched `sync.mode` to "inspector" and `modelIndex` to 1.
- Laser & Slides then PREV left the host at 2/5, and the phone's `sync.slideIndex` was 1.
- The host HUD showed P2P, 60 fps and a 100% reading in the final screenshot. The host reported "Controller connected".

## What broke
- Nothing failed in the app.
- The slide "How the link works" says "The QR code carries a 6-character room code and a one-time token". `project-status` lists the one-time-token claim as false (P0, the token can be reused). The slide text is visible in the screenshot, and I did not test token reuse in this run.
- The host timer showed "Pause 2:13", so it was running. I never tapped Start on the phone. The first phone `sync` snapshot had `timerRunning: false`. I did not find out what started it. My mistaken click on the host's own NEXT button (see the session log) is one possible cause.
- The host console had 8 warnings (not inspected). The phone had 0 warnings.
- Feedback counts show 0 audio cues and 0 EMF samples. That is expected for tether-deck, but I did not test vibration on a real device.

## Session log
1. Open host `http://localhost:35811/` (URL given): room `G34JVV`, ready at the first poll.
2. Open the phone in the isolated context "phone" and resize to 390×844: the Connect button appeared.
3. Run `phone-connect.js`, then `phone-state.js`: connected over p2p, `linkMs` 100.
4. NEXT ×2: I made a mistake here. I issued the second NEXT click in parallel with the tab switch, so it landed on the host tab's own NEXT button, and the host then read 3/5.
5. I redid the step cleanly from the phone: PREV ×2, then NEXT ×2. The host read 3/5, and the earlier mix-up did not change the result.
6. Laser: `trackpad.set(0.3, 0.2)` and `setPrimaryHeld(true)`, then I read `laserPixels` from the host canvas. It was 2534, which is above 0. I released after switching the mode. I did not wait the full second the procedure asks for, but the pixels were already drawn.
7. Phone: 3D Inspector, then Next model. `sync.mode` was "inspector" and `modelIndex` was 1.
8. Phone: Laser & Slides, then PREV once. The host showed 2/5.
9. Collect: phone state (142 events, status connected), host state, console errors (0 on both), and one host screenshot.

> **Reviewer note (main Kiro session, after the run):**
> - The running timer is by design. `step()` in `tether-deck/src/host/HostApp.tsx` calls `timer.start()` on the first slide change.
> - The "one-time token" slide text is a real finding. It is the same false claim as in README and DEVPOST, and it is in the built-in deck (`tether-deck/src/assets`). Fix it in `pairing-security` task 12.1.

---

<sub>Run by `pnpm playtest tether-deck` on 2026-12-01: Kiro CLI 3.4.0, engine v3, headless (`--no-interactive`), custom agent `playtester`. Local relay and `tether-deck` dev server on free ports. Wall time 212 s, 46 tool calls, 4.83 credits, run status `success` (exit 0). Errors reported by Kiro (an unrelated user-level MCP server, not used by this agent): MCP server "pencil" failed to connect: spawn /tmp/.mount_Pencil0zMt2N/resources/app.asar.unpacked/out/mcp-server-linux-x64 ENOENT.</sub>