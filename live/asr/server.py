"""Speech-to-text service for live play, run on the desktop's GPU.

POST /transcribe with a 16 kHz mono 16-bit WAV body and an optional percent-encoded `x-prompt`
header of vocabulary. Replies {"text", "model", "seconds"}. GET /health replies 200 once the
model is loaded and 503 until then.

Whisper large-v3-turbo runs through CTranslate2 in int8_float16, about 1 GB of GPU memory. The GPU
is shared: a failed load exits so systemd starts a fresh process 10 s later, a failed request
tells the client to use its own fallback, and three failures in a row restart the service.
"""

import io
import json
import os
import re
import sys
import threading
import time
import urllib.parse
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np

host = os.environ.get("GG_ASR_HOST", "127.0.0.1")
port = int(os.environ.get("GG_ASR_PORT", "8790"))
name = os.environ.get("GG_ASR_MODEL", "large-v3-turbo")
beam = int(os.environ.get("GG_ASR_BEAM", "5"))
max_body = 16 * 1024 * 1024

model = None
gpu = threading.Lock()  # one transcription at a time keeps memory use flat
failures = 0  # requests failed in a row; a broken CUDA context needs a fresh process


def load():
    global model
    from faster_whisper import WhisperModel

    try:
        loaded = WhisperModel(name, device="cuda", compute_type="int8_float16")
        # Run the longest kinds of request once, so the allocator holds their memory and a later
        # request does not need more from a GPU that other programs have since filled.
        noise = np.random.default_rng(0).normal(0, 0.01, 45 * 16000).astype(np.float32)
        for seconds in (29, 45):
            list(loaded.transcribe(noise[: seconds * 16000], language="en", beam_size=beam,
                                   without_timestamps=seconds <= 29)[0])
    except RuntimeError as error:
        # The shared GPU may be full for a while. A fresh process starts from a clean CUDA context;
        # systemd restarts this one in 10 s.
        print(f"load failed: {error}", file=sys.stderr, flush=True)
        os._exit(1)
    model = loaded
    print(f"loaded {name}", file=sys.stderr, flush=True)


def words(text):
    return re.findall(r"[a-z0-9']+", text.lower())


def transcribe(audio, prompt):
    segments, _ = model.transcribe(
        audio,
        language="en",
        beam_size=beam,
        initial_prompt=prompt or None,
        condition_on_previous_text=False,
        # Past one 30 s window, timestamps let Whisper resume after the last whole phrase instead
        # of cutting a word at the window's edge.
        without_timestamps=len(audio) <= 29 * 16000,
        vad_filter=False,  # the client sends speech it has already found
    )
    text = " ".join(s.text.strip() for s in segments).strip()
    # Whisper can repeat its prompt when it hears nothing it recognises.
    said = words(text)
    if said and prompt and " ".join(said) in " ".join(words(prompt)):
        return ""
    return text


def read_wav(data):
    with wave.open(io.BytesIO(data)) as w:
        if (w.getframerate(), w.getnchannels(), w.getsampwidth()) != (16000, 1, 2):
            raise ValueError("expected 16 kHz mono 16-bit WAV")
        return np.frombuffer(w.readframes(w.getnframes()), "<i2").astype(np.float32) / 32768


class Handler(BaseHTTPRequestHandler):
    def reply(self, code, data):
        body = json.dumps(data).encode()
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except BrokenPipeError:
            pass  # the client gave up waiting and used its fallback

    def do_GET(self):
        if self.path != "/health":
            return self.reply(404, {})
        self.reply(200 if model else 503, {"model": name, "ready": model is not None})

    def do_POST(self):
        if self.path != "/transcribe":
            return self.reply(404, {})
        size = int(self.headers.get("content-length") or 0)
        if size <= 0 or size > max_body:
            return self.reply(413, {"error": "body size"})
        try:
            audio = read_wav(self.rfile.read(size))
        except (ValueError, EOFError, wave.Error) as error:
            return self.reply(400, {"error": str(error)})
        if model is None:
            return self.reply(503, {"error": "loading"})
        prompt = urllib.parse.unquote(self.headers.get("x-prompt", ""))
        global failures
        start = time.perf_counter()
        try:
            with gpu:
                text = transcribe(audio, prompt)
            failures = 0
        except RuntimeError as error:  # usually a moment of full GPU memory; the client falls back
            print(f"transcribe failed: {error}", file=sys.stderr, flush=True)
            failures += 1
            self.reply(503, {"error": str(error)})
            if failures >= 3:
                os._exit(1)  # systemd restarts the service with a fresh CUDA context
            return
        seconds = round(time.perf_counter() - start, 3)
        print(f"{len(audio) / 16000:.1f} s of audio in {seconds} s", file=sys.stderr, flush=True)
        self.reply(200, {"text": text, "model": name, "seconds": seconds})

    def log_message(self, *args):
        pass  # requests are private speech; log only sizes and timings


if __name__ == "__main__":
    threading.Thread(target=load, daemon=True).start()
    ThreadingHTTPServer((host, port), Handler).serve_forever()
