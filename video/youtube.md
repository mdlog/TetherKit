# YouTube upload

Upload `out/tetherkit-demo.mp4` (2:39, 1080p30) as **Public**, and add `out/tetherkit-demo.srt` as English subtitles.
Kiroween rules: under 3 minutes, publicly visible on YouTube, no third-party music (the film has none: narration only).

## Title (≤ 80 characters)

TetherKit: your phone is the controller (Kiroween 2026, Skeleton Crew)

## Description

Scan a QR code (or type the room code) and your phone becomes a 60 Hz controller for any web page: gyro, touch, haptics, audio and a speaker in your hand. No app, no webcam. TetherKit is the open skeleton that makes this hold up in a real room: two WebRTC data channels, an automatic relay when peer-to-peer is blocked, single-use pairing, and a Virtual Phone when no phone is at hand.

Two apps built on it:
- tether-deck (presenter remote, laser pointer, 3D inspector): https://tetherkit.pages.dev
- phantom-beam (a ghost hunt; the phone is your flashlight and EMF meter): https://phantom-beam.pages.dev
- Source (MIT): https://github.com/mdlog/TetherKit

How it was made: built in Kiro, spec first (EARS specs, steering, hooks, property-based tests). After my Kiro credits ran out on 2026-12-01, the later work was done in Claude Code; docs/KIRO_WRITEUP.md in the repo lists each part.
The shots marked "Filmed on camera" are a real Android phone and a real laptop, not sped up. The relay, pairing and Virtual Phone shots are screen captures of the live site with a scripted phone. The narration is synthetic (text to speech).

0:00 A ghost lands in a jar on my phone, and the problem
0:23 Why phone controllers break in a real room
0:40 TetherKit: scan or type the code, tap once
0:50 App 1: tether-deck (3D inspector, laser, slides)
1:01 App 2: phantom-beam (the phone is the flashlight)
1:21 Different #1: two data channels
1:36 Different #2: peer-to-peer blocked, relay takes over
1:49 Different #3: single-use pairing, and the Virtual Phone
2:11 Built in Kiro (and what was built outside it)
