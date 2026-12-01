# Demo video script (target 2:45, hard limit < 3:00)

Record at 1080p60, with a picture-in-picture of a hand holding a real phone. Use no copyrighted music. All in-app sounds are procedural and safe to keep.

| Time | Shot | Voice-over (suggested) |
| --- | --- | --- |
| 0:00–0:15 | tether-deck in **3D Inspector**. The hand scans the QR code. By 0:05 a wrist twist turns the Server Node | "No webcam, no app install. Scan the QR code and your phone becomes a 60 Hz spatial controller for any web page." |
| 0:15–0:50 | Switch to **Laser & Slides** from the phone. Hold the laser over "60 Hz", swipe to the next slide, show notes + timer on the phone, press Recenter | "For presenters: a laser pointer, slide remote, speaker notes and a timer, all in the browser." |
| 0:50–1:35 | Click "phantom-beam ↗" and **turn the room lights off**. Scan: the phone flashes "EMF LINKED" and the desktop shows the linked burst. Start the hunt: "WAVE 1 · THE CORRIDOR STIRS" appears and a low bell tolls; you walk in with footsteps and a whisper from the left. Sweep, the EMF meter climbs and the Geiger counter speeds up. Lock on: **the whisper moves into the phone's speaker**. Hold UV Surge: walking stops and the phone blazes purple and lights up the room. **The capture, with the phone and the desktop both in frame:** the ghost burns away, its light streams out of the corridor toward the bottom of the screen where the hand is, while on the phone it swirls into a jar and the lid seals with a clunk and a buzz. End on a deliberate jump scare: the face lunges on both screens | "Same skeleton, opposite mood. The phone is your flashlight. Lock on and the ghost whispers from your hand; banish it and it lands in a jar on your phone." |
| 1:35–2:20 | GitHub tree (`.kiro/`, `tetherkit-core/`, `tether-deck/`, `phantom-beam/`). In Kiro, edit `.kiro/specs/tether-protocol/requirements.md`, save, show the **Verify Spec & Protocol Alignment** hook, then save `sensors/math.ts` and show the **property tests** running from the hook | "Every message type and sensor formula comes from an EARS spec. Hooks run fast-check properties on every save: angle wrapping, calibration, codec fuzzing, frame ordering." |
| 2:20–2:45 | On one laptop, click **Try Virtual Phone (Split-View)** and play a few seconds. Show the HUD switching P2P / RELAY / EMULATOR. End card with repo + demo URLs | "Lean core, two real apps, testable with a phone or on one screen. TetherKit." |

Tips:
- Close the pairing card's "Show QR" before the 3D shot so the model is centered.
- Before the phantom-beam segment, click the desktop page once so its audio is unlocked.
- For the capture shot, frame the laptop screen and the phone together, the phone held low in front of the screen. The stream lasts under a second; the phone's jar animation starts at the same moment and its lid seals 1.1 s in, so both land in one take.
- Optional B-roll if a cut has room: in the dev build, jump to the final wave (`window.__phantomEngine.game.elapsed = 59.5` in the desktop console) to show "FINAL WAVE · THE MATRON" and her blink.
- On iPhone, the ringer switch can mute Web Audio in older iOS versions. Recent Safari is put in "playback" mode automatically.
