# Demo video pipeline

Produces `out/tetherkit-demo.mp4` (under 3:00, 1080p30), `out/tetherkit-demo.srt` and
`out/contact.png` (a frame every 5 s). Media is never committed: `out/`, `.venv/` and `real/`
are git-ignored. The upload text and chapters are in `youtube.md`.

The narration is the clock: every action and cut is anchored to a phrase of the narration's word
timings, and each beat lasts at least as long as its narration.

## Sources

| Beats | Source | Made by |
| --- | --- | --- |
| 01 hook, 04 skeleton, 05 tether-deck, 06 phantom-beam | The owner's camera footage of a real Android phone and a real laptop (`real/IMG_9126.MOV`, `real/IMG_9128.MOV`, iPhone 4K HDR) | `build.py` cuts two crops of the same frame: the laptop screen and the phone in the hand. Nothing is sped up. |
| 08 relay fallback, 09 single-use pairing, 10 Virtual Phone | Playwright recordings of the live tether-deck, desktop plus a scripted phone | `record.ts` |
| 02, 03, 07, 11, 12 | `cards.html` (code and `.kiro` excerpts are read verbatim from the repo) | `record.ts` |

Real-footage moments (the tap on Connect, the jar on the phone, AREA PURIFIED) were read off
frame sheets of the footage; they are the `event` times in `build.py`'s `REAL` table.

## Run

```bash
python3 -m venv video/.venv && video/.venv/bin/pip install edge-tts
cd e2e
npx tsx ../video/select.ts --skip-fallback   # numbers the narration says -> out/take.json
npx tsx ../video/script.ts                   # out/narration.json
../video/.venv/bin/python ../video/tts.py    # narration MP3s + word timings
# the camera footage, HLG HDR -> SDR 1080x1920 (once per file)
for n in 9126 9128; do ~/.local/bin/ffmpeg -i ../video/real/IMG_$n.MOV -map 0:v:0 -map 0:a:0 \
  -vf "fps=30,zscale=w=1080:h=1920:f=spline36:t=linear:npl=203:tin=arib-std-b67:pin=bt2020:min=bt2020nc,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p" \
  -c:v libx264 -crf 16 -c:a aac ../video/out/real/$n.mp4; done
npx tsx ../video/record.ts                   # cards + live captures -> out/clips/
../video/.venv/bin/python ../video/build.py  # beats -> film, captions, contact sheet
```

`record.ts` uses the system Chrome (`channel: 'chrome'`). Playwright's video recorder needs an
ffmpeg at `~/.cache/ms-playwright/ffmpeg-1013/ffmpeg-linux`; a symlink to a full ffmpeg build works.

## Honesty rules

- Numbers come from `out/take.json` (measured), never typed into the narration.
- Real-device shots are labelled "Filmed on camera"; screen captures are labelled
  "Screen capture · live site · scripted phone".
- The Kiro card says what was built outside Kiro, in Claude Code, after the Kiro credits ran out.
