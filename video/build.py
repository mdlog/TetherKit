#!/usr/bin/env python3
"""Assembles the demo video: one 1920x1080 30 fps clip per beat, cut to its narration, then the
whole film with burned-in captions, an SRT for the upload and a contact sheet.

Beats come from three sources:
- real: the owner's own camera footage of a real phone and a real laptop (video/real/, tone-mapped
  to SDR in out/real/ by the README's ffmpeg command). Each sub-clip shows two crops of the SAME
  camera frame side by side: the laptop screen and the phone in the hand. Nothing is sped up.
- duo / desk: Playwright recordings of the live sites (record.ts), desktop + scripted phone.
- card: cards.html, filmed by record.ts.

    video/.venv/bin/python video/build.py            # all beats, then the film
    video/.venv/bin/python video/build.py 06-phantom # rebuild one beat only (and the film)
"""
import json
import re
import subprocess
import sys
from pathlib import Path

VIDEO = Path(__file__).resolve().parent
OUT = VIDEO / "out"
CLIPS = OUT / "clips"
BEATS = OUT / "beats"
FFMPEG = str(Path.home() / ".local/bin/ffmpeg")
FPS = 30
BG = "0x070a0e"
NAME = "tetherkit-demo"

# Real-device beats. Each sub-clip: the source (out/real/<src>.mp4, 1080x1920), the moment in the
# source that must coincide with a phrase of the narration, where that sub-clip starts in the beat
# (a phrase, or None for the beat's start), and two crops of the frame: the laptop screen
# (x, y, w, h with w:h = 16:9) and the phone in the hand (w:h = 440:765).
# Source moments were read off frame sheets of the footage (see README "Real footage").
REAL = {
    "01-hook": [
        # 59.7 s: the phone shows the ghost sealed in a jar
        dict(src="9126", event=59.7, phrase="sealed in a jar", start=None, screen=(0, 500, 1080, 608), phone=(130, 877, 600, 1043)),
    ],
    "04-skeleton": [
        # 8.7 s: the thumb taps Connect after typing the room code
        dict(src="9128", event=8.7, phrase="tap once", start=None, screen=(0, 330, 1080, 608), phone=(200, 560, 600, 1043)),
    ],
    "05-deck": [
        # the 3D model turns with the wrist (40 s onward)
        dict(src="9128", event=40.0, phrase=None, start=None, screen=(0, 60, 1080, 608), phone=(150, 500, 600, 1043)),
        # NEXT advances the slides at 12.8 s, then the laser dot from 16 s
        dict(src="9128", event=12.6, phrase="Hold to laser", start="Hold to laser", screen=(0, 300, 1080, 608), phone=(200, 650, 600, 1043)),
    ],
    "06-phantom": [
        # title screen with the phone's EMF meter, then the beam sweeping the corridor
        dict(src="9126", event=12.0, phrase=None, start=None, screen=(0, 420, 1080, 608), phone=(0, 700, 600, 1043)),
        # 50.0 s: after the UV burn, the phone shows the jar
        dict(src="9126", event=50.0, phrase="lands in a jar", start="Lock on", screen=(0, 520, 1080, 608), phone=(150, 820, 600, 1043)),
        # 83.2 s: AREA PURIFIED on the laptop, and the phone flashes green
        dict(src="9126", event=83.2, phrase="purified", start="Three waves later", screen=(0, 420, 1080, 608), phone=(180, 800, 600, 1043)),
    ],
}

CHIPS = {
    "01-hook": "phantom-beam.pages.dev",
    "04-skeleton": "tetherkit.pages.dev",
    "05-deck": "tetherkit.pages.dev",
    "06-phantom": "phantom-beam.pages.dev",
    "08-fallback": "tetherkit.pages.dev",
    "09-pairing": "tetherkit.pages.dev",
    "10-virtual": "tetherkit.pages.dev",
}

SCREEN_BOX = (40, 100, 1360, 765)
PHONE_BOX = (1440, 100, 440, 765)
DUO_DESK = (40, 100, 1360, 765)
DUO_PHONE = (1472, 118, 390, 844)


def run(args):
    r = subprocess.run([FFMPEG, "-v", "error", "-y", *map(str, args)], capture_output=True, text=True)
    if r.returncode:
        sys.exit(f"ffmpeg failed: {' '.join(map(str, args))[:400]}\n{r.stderr[-2000:]}")


def norm(s):
    return re.sub(r"[^a-z0-9]", "", s.lower())


def load():
    index = {r["id"]: r for r in json.loads((OUT / "audio" / "index.json").read_text())}
    narration = {b["id"]: b for b in json.loads((OUT / "narration.json").read_text())}
    return index, narration


def words(bid):
    return json.loads((OUT / "audio" / f"{bid}.words.json").read_text())


def phrase_at(bid, delay_s, phrase):
    ws = words(bid)
    want = [norm(w) for w in phrase.split()]
    for i in range(len(ws) - len(want) + 1):
        if all(norm(ws[i + k]["text"]) == w for k, w in enumerate(want)):
            return delay_s + ws[i]["start"]
    sys.exit(f"{bid}: phrase not in narration: {phrase!r}")


def audio_inputs(bid, row, length):
    """The narration as the last input, delayed and padded to the beat's length."""
    d = int(row["delayMs"])
    return ["-i", OUT / "audio" / row["mp3"]], f"adelay={d}|{d},apad,atrim=0:{length:.3f},aformat=sample_rates=48000:channel_layouts=stereo"


def encode_args(out):
    return ["-map", "[v]", "-map", "[a]", "-r", FPS, "-c:v", "libx264", "-preset", "medium", "-crf", "17", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-movflags", "+faststart", out]


# Real beats that hold their last shot after the voice ends (the win screen).
REAL_HOLD_S = {"06-phantom": 19.4}


def build_real(bid, row):
    length = max(row["segmentS"], REAL_HOLD_S.get(bid, 0))
    delay = row["delayMs"] / 1000
    subs = REAL[bid]
    starts = [0.0 if s["start"] is None else phrase_at(bid, delay, s["start"]) for s in subs]
    ends = starts[1:] + [length]
    ins, parts, plan = [], [], []
    for k, (s, t0, t1) in enumerate(zip(subs, starts, ends)):
        # the source time shown at beat time t0, so that `event` lands on `phrase`
        src0 = s["event"] - (phrase_at(bid, delay, s["phrase"]) - t0) if s["phrase"] else s["event"]
        if src0 < 0:
            sys.exit(f"{bid}: sub-clip {k} would start before its footage ({src0:.2f}s)")
        dur = t1 - t0
        plan.append(dict(src=s["src"], from_s=round(src0, 2), to_s=round(src0 + dur, 2), beat_from=round(t0, 2)))
        ins += ["-ss", f"{src0:.3f}", "-t", f"{dur + 0.1:.3f}", "-i", OUT / "real" / f"{s['src']}.mp4"]
        x, y, w, h = s["screen"]
        px, py, pw, ph = s["phone"]
        sx, sy, sw, sh = SCREEN_BOX
        qx, qy, qw, qh = PHONE_BOX
        parts.append(
            f"[{k}:v]fps={FPS},trim=0:{dur:.3f},setpts=PTS-STARTPTS,split[s{k}][p{k}];"
            f"[s{k}]crop={w}:{h}:{x}:{y},scale={sw}:{sh}:flags=lanczos[sc{k}];"
            f"[p{k}]crop={pw}:{ph}:{px}:{py},scale={qw}:{qh}:flags=lanczos[pc{k}];"
            f"color=c={BG}:s=1920x1080:r={FPS}:d={dur:.3f}[bg{k}];"
            f"[bg{k}][sc{k}]overlay={sx}:{sy}[a{k}];[a{k}][pc{k}]overlay={qx}:{qy}:shortest=1[r{k}]"
        )
    n = len(subs)
    frame_in = n
    ains, afilter = audio_inputs(bid, row, length)
    cat = "".join(f"[r{k}]" for k in range(n))
    graph = ";".join(parts) + f";{cat}concat=n={n}:v=1:a=0[cat];[cat][{frame_in}:v]overlay=0:0,trim=0:{length:.3f},format=yuv420p[v];[{n + 1}:a]{afilter}[a]"
    out = BEATS / f"{bid}.mp4"
    run([*ins, "-loop", "1", "-framerate", FPS, "-t", f"{length:.3f}", "-i", CLIPS / "realframe.png", *ains, "-filter_complex", graph, *encode_args(out)])
    return length, plan


def track(clip, name):
    return clip["tracks"][name]


def build_recorded(bid, row, layout):
    clip = json.loads((CLIPS / f"{bid}.json").read_text())
    length = clip["lengthS"]
    out = BEATS / f"{bid}.mp4"
    desk = track(clip, "desk")
    ins = ["-ss", f"{desk['offsetS']:.3f}", "-t", f"{length + 0.2:.3f}", "-i", OUT / desk["file"]]
    if layout == "card" or layout == "desk":
        ains, afilter = audio_inputs(bid, row, length)
        graph = f"[0:v]fps={FPS},trim=0:{length:.3f},setpts=PTS-STARTPTS,scale=1920:1080,format=yuv420p[v];[1:a]{afilter}[a]"
        run([*ins, *ains, "-filter_complex", graph, *encode_args(out)])
        return length, None
    phones = track(clip, "phone")
    phones = phones if isinstance(phones, list) else [dict(phones, fromS=0, toS=length)]
    graph = [f"[0:v]fps={FPS},trim=0:{length:.3f},setpts=PTS-STARTPTS,scale={DUO_DESK[2]}:{DUO_DESK[3]}:flags=lanczos[d]"]
    for k, p in enumerate(phones, start=1):
        a, b = p.get("fromS", 0), p.get("toS", length)
        ins += ["-ss", f"{p['offsetS'] + a:.3f}", "-t", f"{b - a + 0.2:.3f}", "-i", OUT / p["file"]]
        graph.append(f"[{k}:v]fps={FPS},trim=0:{b - a:.3f},setpts=PTS-STARTPTS,scale={DUO_PHONE[2]}:{DUO_PHONE[3]}[p{k}]")
    cat = "".join(f"[p{k}]" for k in range(1, len(phones) + 1))
    graph.append(f"{cat}concat=n={len(phones)}:v=1:a=0[ph]")
    fi = len(phones) + 1
    ins += ["-loop", "1", "-framerate", FPS, "-t", f"{length:.3f}", "-i", CLIPS / "duoframe.png"]
    ains, afilter = audio_inputs(bid, row, length)
    graph.append(
        f"color=c={BG}:s=1920x1080:r={FPS}:d={length:.3f}[bg];[bg][d]overlay={DUO_DESK[0]}:{DUO_DESK[1]}[x];"
        f"[x][ph]overlay={DUO_PHONE[0]}:{DUO_PHONE[1]}:eof_action=repeat[y];[y][{fi}:v]overlay=0:0,trim=0:{length:.3f},format=yuv420p[v];"
        f"[{fi + 1}:a]{afilter}[a]"
    )
    run([*ins, *ains, "-filter_complex", ";".join(graph), *encode_args(out)])
    return length, None


# ------------------------------------------------------------------------------------------------
# Captions (ASS burned in, SRT for the upload), timed from the narration's word times. edge-tts
# words carry no punctuation, so each spoken word takes its spelling from the narration text.

LINE = 42
MIN_CUE_S = 1.2
ENDS = (".", "?", "!", ":", ";")
HEADER = """[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,Inter,44,&H00FFFFFF,&H00FFFFFF,&H330E0A07,&H00000000,0,0,0,0,100,100,0,0,3,14,0,2,200,200,52,1
Style: Chip,DejaVu Sans Mono,24,&H00E6E15C,&H00E6E15C,&H330E0A07,&H00000000,0,0,0,0,100,100,0,0,3,8,0,3,40,40,30,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""


def ass_time(s):
    cs = int(round(s * 100))
    return f"{cs // 360000}:{cs // 6000 % 60:02d}:{cs // 100 % 60:02d}.{cs % 100:02d}"


def srt_time(s):
    ms = int(round(s * 1000))
    return f"{ms // 3600000:02d}:{ms // 60000 % 60:02d}:{ms // 1000 % 60:02d},{ms % 1000:03d}"


def aligned_tokens(bid, text):
    """Spoken words with the narration's spelling and punctuation: [{w, s, e}]."""
    ws = words(bid)
    toks, i = [], 0
    for word in text.split():
        target = norm(word)
        if not target:
            continue
        got, s0, e0 = "", None, None
        while i < len(ws) and len(got) < len(target):
            got += norm(ws[i]["text"])
            s0 = ws[i]["start"] if s0 is None else s0
            e0 = ws[i]["end"]
            i += 1
        if got != target:
            sys.exit(f"{bid}: cannot align {word!r} (spoken {got!r})")
        toks.append(dict(w=word, s=s0, e=e0))
    return toks


def two_lines(ws):
    text = " ".join(ws)
    if len(text) <= LINE:
        return text
    best = min(range(1, len(ws)), key=lambda k: abs(len(" ".join(ws[:k])) - len(" ".join(ws[k:]))))
    return " ".join(ws[:best]) + "\n" + " ".join(ws[best:])


def length_of(toks):
    return len(" ".join(t["w"] for t in toks))


def split_sentence(sent):
    if length_of(sent) <= 2 * LINE or len(sent) < 4:
        return [sent]
    n = -(-length_of(sent) // (2 * LINE))
    target = length_of(sent) / n

    def cost(k):
        return abs(length_of(sent[:k]) - target) - (12 if sent[k - 1]["w"].endswith((",", ":")) else 0)

    k = min(range(2, len(sent) - 1), key=cost)
    return [sent[:k], *split_sentence(sent[k:])]


def cues(toks, offset):
    sentences, cur = [], []
    for t in toks:
        cur.append(t)
        if t["w"].endswith(ENDS):
            sentences.append(cur)
            cur = []
    if cur:
        sentences.append(cur)
    out = [c for s in sentences for c in split_sentence(s)]
    timed = []
    for i, c in enumerate(out):
        start, end = c[0]["s"] + offset, c[-1]["e"] + offset + 0.15
        nxt = out[i + 1][0]["s"] + offset if i + 1 < len(out) else None
        end = max(end, start + MIN_CUE_S)
        if nxt is not None:
            end = min(end, nxt - 0.02)
        timed.append((start, end, two_lines([t["w"] for t in c])))
    return timed


def captions(timeline, narration):
    events, srt, at = [], [], 0.0
    for b in timeline:
        delay = narration[b["id"]]["delayMs"] / 1000
        for s, e, text in cues(aligned_tokens(b["id"], narration[b["id"]]["text"]), at + delay):
            events.append(f"Dialogue: 0,{ass_time(s)},{ass_time(e)},Cap,,0,0,0,,{text.replace(chr(10), chr(92) + 'N')}")
            srt.append((s, e, text))
        if b["id"] in CHIPS:
            events.append(f"Dialogue: 1,{ass_time(at)},{ass_time(at + b['durS'])},Chip,,0,0,0,,{CHIPS[b['id']]}")
        at += b["durS"]
    (OUT / "captions.ass").write_text(HEADER + "\n".join(events) + "\n")
    (OUT / f"{NAME}.srt").write_text("\n".join(f"{i}\n{srt_time(s)} --> {srt_time(e)}\n{t}\n" for i, (s, e, t) in enumerate(srt, 1)))
    return at, len(srt)


def main():
    index, narration = load()
    BEATS.mkdir(parents=True, exist_ok=True)
    only = set(sys.argv[1:])
    timeline_path = OUT / "timeline.json"
    previous = {b["id"]: b for b in json.loads(timeline_path.read_text())} if timeline_path.exists() else {}
    timeline = []
    for bid, row in index.items():
        layout = narration[bid]["layout"]
        if only and bid not in only and bid in previous and (BEATS / f"{bid}.mp4").exists():
            timeline.append(previous[bid])
            continue
        if layout == "real":
            dur, plan = build_real(bid, row)
        else:
            dur, plan = build_recorded(bid, row, layout)
        entry = dict(id=bid, layout=layout, durS=round(dur, 3), chapter=narration[bid]["chapter"])
        if plan:
            entry["footage"] = plan
        timeline.append(entry)
        print(f"  {bid:12} {layout:5} {dur:6.2f}s")
    timeline_path.write_text(json.dumps(timeline, indent=1))
    total, n = captions(timeline, narration)
    concat = OUT / "concat.txt"
    concat.write_text("".join(f"file 'beats/{b['id']}.mp4'\n" for b in timeline))
    raw = OUT / "raw.mp4"
    run(["-f", "concat", "-safe", "0", "-i", concat, "-c", "copy", raw])
    final = OUT / f"{NAME}.mp4"
    subprocess.run([FFMPEG, "-v", "error", "-y", "-i", "raw.mp4", "-vf", "ass=captions.ass", "-c:v", "libx264", "-preset", "medium", "-crf", "17",
                    "-pix_fmt", "yuv420p", "-af", "loudnorm=I=-15:TP=-1.5:LRA=11", "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
                    "-movflags", "+faststart", final.name], cwd=OUT, check=True)
    # a frame every 5 s, to read before calling the film done
    run(["-i", final, "-vf", "fps=1/5,scale=480:270,tile=6x6", "-frames:v", "1", OUT / "contact.png"])
    print(f"{final}: {total:.1f}s, {n} caption cues, {len(timeline)} beats")


if __name__ == "__main__":
    main()
