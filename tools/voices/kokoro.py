"""Kokoro-82M speech for Gravel & Gasoline, run locally on the home desktop.

    python kokoro.py render job.json out/ [s]  # batch: render a job file's lines, for up to s seconds
    python kokoro.py serve 100.102.150.104 8796  # on demand, for `npm run live`

A voice is {"blend": "am_fenrir:0.6,am_onyx:0.4", "speed": 0.95, "pitch": 0.92}. The blend mixes
Kokoro's voice embeddings. `pitch` resamples the finished audio, which moves pitch and formants
together (a bigger or smaller person); the synthesis speed is corrected so the delivery keeps
`speed`. Output is mono Ogg Opus, loudness-matched, with silence trimmed.
"""
import json
import os
import re
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np
import torch

RATE = 24000
torch.set_num_threads(int(os.environ.get("GG_TTS_THREADS", "4")))  # the desktop is shared
DEVICE = os.environ.get("GG_TTS_DEVICE", "cpu")  # batch renders use the GPU (build.mjs)
# The service borrows the GPU only while it's speaking, and gives it back after this many idle
# seconds: the card is shared with everyone else's renders.
IDLE = float(os.environ.get("GG_TTS_IDLE", "0"))

from kokoro import KPipeline  # noqa: E402

_pipes: dict = {}
_voices: dict = {}
_lock = threading.Lock()


def pipeline(lang: str) -> KPipeline:
    if lang not in _pipes:
        first = next(iter(_pipes.values()), None)
        device = "cpu" if IDLE else DEVICE
        _pipes[lang] = KPipeline(lang_code=lang, repo_id="hexgrad/Kokoro-82M", model=first.model if first else True, device=device)
    return _pipes[lang]


def blend(spec: str):
    """'am_fenrir:0.6,am_onyx:0.4' -> (language, embedding)."""
    if spec in _voices:
        return _voices[spec]
    parts = []
    for item in spec.split(","):
        name, _, weight = item.strip().partition(":")
        parts.append((name, float(weight or 1)))
    lang = parts[0][0][0]  # 'a' American, 'b' British
    pipe = pipeline(lang)
    total = sum(w for _, w in parts)
    mix = sum(pipe.load_single_voice(n) * (w / total) for n, w in parts)
    _voices[spec] = (lang, mix)
    return _voices[spec]


def synth(voice: dict, text: str) -> np.ndarray:
    lang, embedding = blend(voice["blend"])
    pitch = float(voice.get("pitch", 1))
    speed = float(voice.get("speed", 1)) / pitch
    chunks = []
    gap = np.zeros(int(RATE * 0.12), dtype=np.float32)
    for result in pipeline(lang)(text, voice=embedding, speed=speed, split_pattern=r"\n+"):
        if result.audio is not None:
            chunks += [result.audio.numpy().astype(np.float32), gap]
    audio = np.concatenate(chunks[:-1]) if chunks else np.zeros(RATE // 4, dtype=np.float32)
    return finish(audio)


def finish(audio: np.ndarray) -> np.ndarray:
    # Trim silence to 40 ms each side.
    loud = np.flatnonzero(np.abs(audio) > 0.01)
    if len(loud):
        pad = int(RATE * 0.04)
        audio = audio[max(0, loud[0] - pad) : loud[-1] + pad]
    # Level: RMS of the voiced part to -20 dBFS, peaks no higher than -1 dBFS.
    frame = RATE // 50
    frames = audio[: len(audio) // frame * frame].reshape(-1, frame)
    rms = np.sqrt((frames**2).mean(axis=1)) if len(frames) else np.array([0.1])
    voiced = rms[rms > rms.max() * 0.1] if rms.max() > 0 else rms
    level = float(np.sqrt((voiced**2).mean())) or 0.1
    gain = min(0.1 / level, 0.89 / (np.abs(audio).max() or 1))
    return (audio * gain).astype(np.float32)


def encode(audio: np.ndarray, pitch: float) -> bytes:
    shift = f"asetrate={RATE * pitch:.0f},aresample={RATE}:resampler=soxr," if abs(pitch - 1) > 1e-3 else ""
    cmd = ["ffmpeg", "-v", "error", "-f", "f32le", "-ar", str(RATE), "-ac", "1", "-i", "pipe:0",
           "-af", shift + "anull", "-c:a", "libopus", "-b:a", "24k", "-vbr", "on",
           "-application", "voip", "-frame_duration", "20", "-f", "ogg", "pipe:1"]
    return subprocess.run(cmd, input=audio.tobytes(), capture_output=True, check=True).stdout


_used = 0.0


def place(device: str):
    """Moves the model to `device`, or back to the CPU if the card has no room."""
    model = pipeline("a").model
    if model.device.type == device:
        return
    try:
        model.to(device)
    except (torch.OutOfMemoryError, RuntimeError) as error:
        if "out of memory" not in str(error).lower():
            raise
        model.to("cpu")
    if device == "cpu" and torch.cuda.is_available():
        torch.cuda.empty_cache()


def release():
    while True:
        time.sleep(10)
        with _lock:
            if time.monotonic() - _used > IDLE:
                place("cpu")


def speak(voice: dict, text: str) -> tuple[bytes, float]:
    global _used
    with _lock:
        if IDLE and DEVICE != "cpu":
            place(DEVICE)
        try:
            audio = synth(voice, text)
        except (torch.OutOfMemoryError, RuntimeError) as error:
            if not IDLE or "out of memory" not in str(error).lower():
                raise
            place("cpu")  # the card filled up mid-line: finish on the CPU
            audio = synth(voice, text)
        _used = time.monotonic()
    pitch = float(voice.get("pitch", 1))
    return encode(audio, pitch), len(audio) / RATE / pitch


def render(job_path: str, out_dir: str, budget: float = 0):
    """Job: {"voices": {speaker: voice}, "lines": [{"file", "speaker", "text"}]}. Skips files that
    exist, so a rerun only renders what changed. Stops after `budget` seconds if given, so a batch
    fits a queue slot; prints how many lines are left."""

    job = json.load(open(job_path))
    start = time.monotonic()
    todo = [l for l in job["lines"] if not os.path.exists(os.path.join(out_dir, l["file"]))]
    for i, line in enumerate(todo):
        if budget and time.monotonic() - start > budget:
            break
        path = os.path.join(out_dir, line["file"])
        os.makedirs(os.path.dirname(path), exist_ok=True)
        for attempt in range(40):
            try:
                data, _ = speak(job["voices"][line["speaker"]], line["text"])
                break
            except (torch.OutOfMemoryError, RuntimeError) as error:  # the card is shared; wait for room
                if "out of memory" not in str(error).lower():
                    raise
                torch.cuda.empty_cache()
                print("GPU full, waiting", file=sys.stderr, flush=True)
                time.sleep(15)
        else:
            break
        with open(path + ".tmp", "wb") as f:
            f.write(data)
        os.replace(path + ".tmp", path)
        if i % 25 == 0:
            print(f"{i + 1}/{len(todo)} {line['speaker']}: {line['text'][:60]}", file=sys.stderr, flush=True)
    left = sum(not os.path.exists(os.path.join(out_dir, l["file"])) for l in job["lines"])
    print(json.dumps({"remaining": left}))


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/health":
            self._reply(200, b'{"ok":true}', "application/json")
        else:
            self._reply(404, b"", "text/plain")

    def do_POST(self):
        if self.path != "/tts":
            return self._reply(404, b"", "text/plain")
        try:
            size = int(self.headers.get("content-length", "0"))
            if size > 8192:
                return self._reply(413, b"", "text/plain")
            req = json.loads(self.rfile.read(size))
            text, voice = str(req["text"])[:800], req["voice"]
            if not re.search(r"[A-Za-z0-9]", text) or not isinstance(voice.get("blend"), str):
                return self._reply(400, b"", "text/plain")
            data, seconds = speak(voice, text)
        except Exception as error:  # report, keep serving
            print("tts error:", error, file=sys.stderr, flush=True)
            return self._reply(500, str(error).encode(), "text/plain")
        self._reply(200, data, "audio/ogg", {"x-duration": f"{seconds:.3f}"})

    def _reply(self, code, data, kind, headers=None):
        self.send_response(code)
        self.send_header("content-type", kind)
        self.send_header("content-length", str(len(data)))
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    if sys.argv[1] == "render":
        render(sys.argv[2], sys.argv[3], float(sys.argv[4]) if len(sys.argv) > 4 else 0)
    elif sys.argv[1] == "serve":
        blend("af_heart")  # load the model and both accents before the first request
        blend("bm_george")
        if IDLE:
            threading.Thread(target=release, daemon=True).start()
        ThreadingHTTPServer((sys.argv[2], int(sys.argv[3])), Handler).serve_forever()
    elif sys.argv[1] == "say":  # say '<voice json>' 'text' out.ogg
        data, _ = speak(json.loads(sys.argv[2]), sys.argv[3])
        open(sys.argv[4], "wb").write(data)
