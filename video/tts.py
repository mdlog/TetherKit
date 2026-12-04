#!/usr/bin/env python3
"""Narration with edge-tts (en-US-AndrewNeural), one MP3 per beat plus its word timings, which
the recorder uses to anchor on-screen actions and captions.py uses for the captions.

A beat is re-synthesised only when its text or the rate changes. Length rule: the video must
stay under 3:00. Over LIMIT_S at +0% -> render again at +6%; still over -> shorten the script.

    video/.venv/bin/python video/tts.py     (after `npx tsx ../video/script.ts` from e2e/)
"""
import asyncio
import hashlib
import json
import pathlib
import subprocess
import sys

import edge_tts

VIDEO = pathlib.Path(__file__).resolve().parent
OUT = VIDEO / "out" / "audio"
VOICE = "en-US-AndrewNeural"
GAP_S = 0.45
LIMIT_S = 172.0


def duration_s(path):
    out = subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)], text=True)
    return float(out.strip())


async def synth(text, rate, mp3):
    words = []
    com = edge_tts.Communicate(text, VOICE, rate=rate, boundary="WordBoundary")
    with open(mp3, "wb") as f:
        async for chunk in com.stream():
            if chunk["type"] == "audio":
                f.write(chunk["data"])
            elif chunk["type"] == "WordBoundary":
                start = chunk["offset"] / 1e7
                words.append({"start": round(start, 3), "end": round(start + chunk["duration"] / 1e7, 3), "text": chunk["text"]})
    return words


def render(rate):
    OUT.mkdir(parents=True, exist_ok=True)
    beats = json.loads((VIDEO / "out" / "narration.json").read_text())
    index = []
    for b in beats:
        mp3, wf, mf = OUT / f"{b['id']}.mp3", OUT / f"{b['id']}.words.json", OUT / f"{b['id']}.meta.json"
        h = hashlib.sha256(json.dumps([b["text"], VOICE, rate]).encode()).hexdigest()[:16]
        cached = mf.exists() and mp3.exists() and json.loads(mf.read_text()).get("hash") == h
        if not cached:
            words = asyncio.run(synth(b["text"], rate, mp3))
            if not words:
                sys.exit(f"{b['id']}: no word timings (boundary must be WordBoundary)")
            wf.write_text(json.dumps(words, indent=1))
            mf.write_text(json.dumps({"hash": h}))
        audio_s = duration_s(mp3)
        seg = max(audio_s + b["delayMs"] / 1000 + GAP_S, b["minVisualMs"] / 1000)
        index.append({"id": b["id"], "mp3": mp3.name, "words": wf.name, "delayMs": b["delayMs"], "layout": b["layout"],
                      "audioS": round(audio_s, 3), "segmentS": round(seg, 3), "rate": rate})
        print(f"  {b['id']:12} {audio_s:6.2f}s speech -> {seg:6.2f}s{'  (cached)' if cached else ''}")
    return index


def main():
    for rate in ("+0%", "+6%"):
        print(f"rate {rate}")
        index = render(rate)
        total = sum(r["segmentS"] for r in index)
        print(f"total {total:.1f}s (limit {LIMIT_S:.0f}s)")
        if total <= LIMIT_S:
            (OUT / "index.json").write_text(json.dumps(index, indent=1))
            print("wrote", OUT / "index.json")
            return
    sys.exit("still over the limit at +6%: shorten the narration in video/script.ts")


if __name__ == "__main__":
    main()
