"""Listen to a live play session: record it, find what the player says and make whole notes of it.

Usage: transcribe.py LIVE_DIR

stdin, one JSON object per line from live/plugin.ts:
  {"audio": base64 16 kHz mono s16le, "at": epoch ms of the first sample, "hidden": bool, "radio": "line being read aloud"}
  {"end": true}  the audio stopped: finish the note in progress
  {"kept": id}  what was heard under this id is written down, so its audio need not wait here
stdout, one JSON object per line:
  {"ready": true}
  {"busy": n}  phrases heard but not yet part of a finished note
  {"heard": {"id", "at", "text", "note", "audio"}}  "note" is false for speech that should not reach the developer;
    "again" marks speech left waiting when an earlier run stopped, which may have been sent before

Silero VAD finds speech. A pause of `phrase_pause` closes a phrase. A note ends after a phrase whose
last sentence is complete, or after a pause of `note_pause`, so a thought that stops mid-sentence
waits for the rest. Each day gets LIVE_DIR/sessions/<date>/, with the mic as minute-long Opus files
in audio/ and the notes as transcript.jsonl and transcript.md. Each phrase waits in LIVE_DIR/waiting/
until it is written down, and the next run hears what is still there.

The desktop's Whisper service (live/asr) transcribes each note so far as one piece of audio. When
it cannot answer in time, Parakeet on this machine transcribes just the new phrase; it loads on
first use.
"""

import base64
import io
import json
import os
import queue
import re
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
import wave
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import onnxruntime

out = sys.stdout

rate = 16000
frame = 512  # Silero's 32 ms window
speech, quiet = 0.5, 0.35  # Silero probabilities that start and sustain speech
pre_pad, post_pad = 0.3, 0.35  # seconds kept around the voiced part
# Pauses, tuned on the live log of 2026-12-14: half the pauses inside one thought were under 2.4 s,
# and sentences broken off mid-way resumed within 6 s.
phrase_pause = 2.5  # closes a phrase; the note ends here if its last sentence is complete
note_pause = 8.0  # always ends the note
shortest = 0.3  # seconds of voiced audio for a phrase to count
longest_phrase = 45.0  # a longer phrase is cut at its longest pause
longest_note = 120.0  # a note this long ends at the next phrase
max_gap = 2.0  # missing audio up to this long is filled with silence; longer gaps end the note

server = os.environ.get("GG_ASR_URL", "http://sean-desktop:8790")
vocabulary = (Path(__file__).parent / "asr/vocabulary.txt").read_text().strip()
retry_after = 30.0  # seconds to use Parakeet here after the desktop fails

lock = threading.Lock()


def say(data):
    with lock:
        print(json.dumps(data), file=out, flush=True)


def stamp(t):
    return datetime.fromtimestamp(t, timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def note_id(t):
    return re.sub(r"[:.]", "-", stamp(t))


def wav_bytes(samples):
    data = io.BytesIO()
    with wave.open(data, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes((np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())
    return data.getvalue()


def words(text):
    return re.findall(r"[a-z0-9']+", text.lower())


fillers = {"um", "uh", "hmm", "ah", "er", "mm", "oh"}
# A sentence that ends on one of these words was cut off.
unfinished = fillers | set(
    "a an the and or but so because if then than that which who to of at in on with for from by as like is are"
    " was were be it's its i you we he she they my your our their this these those not just really very more".split()
)


def complete(text):
    """True when the text ends a sentence and says more than a word or two."""
    said = words(text)
    meaning = [w for w in said if w not in fillers]
    return len(meaning) >= 3 and bool(re.search(r"[.?!][\"')\]]*$", text.strip())) and said[-1] not in unfinished


def echo(text, lines):
    """True when the words are mostly the crew radio's own line picked up by the mic."""
    said = words(text)
    spoken = set(words(" ".join(lines)))
    return bool(said) and sum(w in spoken for w in said) >= 0.6 * len(said)


class Vad:
    """Streaming Silero VAD: one speech probability per 32 ms frame."""

    def __init__(self):
        from huggingface_hub import snapshot_download

        path = Path(snapshot_download("istupakov/silero-vad-onnx", allow_patterns=["silero_vad.onnx"]))
        options = onnxruntime.SessionOptions()
        options.intra_op_num_threads = options.inter_op_num_threads = 1
        self.model = onnxruntime.InferenceSession(path / "silero_vad.onnx", options, providers=["CPUExecutionProvider"])
        self.reset()

    def reset(self):
        self.state = np.zeros((2, 1, 128), np.float32)
        self.context = np.zeros((1, 64), np.float32)

    def __call__(self, samples):
        x = np.concatenate((self.context, samples[None, :]), axis=1)
        prob, self.state = self.model.run(["output", "stateN"], {"input": x, "state": self.state, "sr": np.array(rate)})
        self.context = x[:, -64:]
        return float(prob.reshape(-1)[0])


class Phrase:
    def __init__(self, start, preroll):
        self.start = start  # epoch seconds of the first sample
        self.frames = list(preroll)  # float32 blocks of `frame` samples
        self.probs = [0.0] * len(preroll)
        self.hidden = 0
        self.radio = set()

    @property
    def seconds(self):
        return len(self.frames) * frame / rate

    def voiced(self, upto=None):
        return sum(p >= speech for p in self.probs[:upto]) * frame / rate


class Segmenter:
    """Cuts a continuous stream into phrases at pauses of `phrase_pause`, and reports the longer
    pause of `note_pause` that ends a note."""

    def __init__(self, vad, phrase, pause):
        self.vad, self.on_phrase, self.on_pause = vad, phrase, pause
        self.clock = None  # epoch seconds of the next sample
        self.rest = np.zeros(0, np.float32)
        self.recent = []  # frames before speech, for the pre-roll
        self.current = None
        self.silence = 0.0
        self.ended = None  # when the last phrase's speech ended, until the note pause passes

    def feed(self, samples, at, hidden=False, radio=""):
        if self.clock is not None:
            gap = at - self.clock
            if abs(gap) > max_gap:
                self.flush()
            elif gap > 0.25:  # a reopened mic or a code swap: keep the timeline
                samples = np.concatenate((np.zeros(int(gap * rate), np.float32), samples))
        if self.clock is None:
            self.clock = at
        samples = np.concatenate((self.rest, samples))
        whole = len(samples) // frame * frame
        self.rest = samples[whole:]
        for i in range(0, whole, frame):
            self.step(samples[i : i + frame], hidden, radio)

    def step(self, block, hidden, radio):
        prob = self.vad(block)
        t = self.clock
        self.clock += frame / rate
        p = self.current
        if p is None:
            if self.ended is not None and t - self.ended >= note_pause:
                self.ended = None
                self.on_pause()
            if prob < speech:
                self.recent = (self.recent + [block])[-round(pre_pad * rate / frame) :]
                return
            p = self.current = Phrase(t - len(self.recent) * frame / rate, self.recent)
            self.recent, self.silence = [], 0.0
        p.frames.append(block)
        p.probs.append(prob)
        p.hidden += hidden
        if radio:
            p.radio.add(radio)
        self.silence = self.silence + frame / rate if prob < quiet else 0.0
        if self.silence >= phrase_pause:
            self.finish()
        elif p.seconds >= longest_phrase:
            self.split()

    def finish(self):
        p, self.current = self.current, None
        self.silence = 0.0
        if p is None:
            return
        last = max((i for i, v in enumerate(p.probs) if v >= speech), default=0)
        keep = min(len(p.frames), last + 1 + round(post_pad * rate / frame))
        if p.voiced(keep) >= shortest:
            self.ended = p.start + (last + 1) * frame / rate
            self.emit(p, keep)

    def split(self):
        """Cut a long phrase in the middle of its longest pause, keeping the rest open."""
        p = self.current
        best, run, at = 0, 0, len(p.probs)
        for i, v in enumerate(p.probs[: -round(rate / frame)]):  # not in the last second
            run = run + 1 if v < quiet else 0
            if run > best:
                best, at = run, i - run // 2
        if best * frame / rate < 0.2:
            at = len(p.probs)
        rest = Phrase(p.start + at * frame / rate, [])
        rest.frames, rest.probs, rest.radio = p.frames[at:], p.probs[at:], set(p.radio)
        if p.voiced(at) >= shortest:
            self.emit(p, at)
        self.current = rest if rest.frames else None

    def emit(self, p, upto):
        self.on_phrase(p.start, np.concatenate(p.frames[:upto]), p.hidden > upto / 2, p.radio)

    def flush(self):
        self.finish()
        if self.ended is not None:
            self.ended = None
            self.on_pause()
        self.clock, self.rest, self.recent = None, np.zeros(0, np.float32), []
        self.vad.reset()


class Recorder:
    """Writes the mic as one Opus file per wall-clock minute."""

    def __init__(self, sessions):
        self.sessions = sessions
        self.minute = None
        self.encoder = None
        self.next = None  # epoch seconds where the open file ends
        self.files = []  # (start epoch, path), recent first

    def write(self, samples, at):
        minute = int(at // 60)
        if self.next is not None and abs(at - self.next) > 1.0:
            self.close()  # after a gap, a new file keeps offsets true
        if minute != self.minute:
            self.close()
            self.minute = minute
            when = datetime.fromtimestamp(at)
            path = self.sessions / f"{when:%Y-%m-%d}" / "audio" / f"{when:%H-%M-%S}.ogg"
            path.parent.mkdir(parents=True, exist_ok=True)
            self.encoder = subprocess.Popen(
                ["nice", "-n", "15", "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
                 "-f", "s16le", "-ar", str(rate), "-ac", "1", "-i", "pipe:0",
                 "-c:a", "libopus", "-b:a", "16k", "-application", "voip", str(path)],
                stdin=subprocess.PIPE,
            )
            self.files = [(at, path)] + self.files[:30]
        self.next = at + len(samples) / rate
        try:
            self.encoder.stdin.write((np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())
        except (BrokenPipeError, OSError) as error:
            print("recorder:", error, file=sys.stderr)

    def close(self):
        if self.encoder:
            try:
                self.encoder.stdin.close()
            except OSError:
                pass
            self.encoder = None
        self.minute = self.next = None

    def find(self, t):
        """The file holding time t and the offset into it."""
        for start, path in self.files:
            if start <= t + 0.5:
                return f"audio/{path.name}", round(max(0.0, t - start), 2)
        return None, None


class Unavailable(Exception):
    pass


class Transcriber:
    """The desktop's Whisper, with Parakeet on this machine for when the desktop cannot answer."""

    def __init__(self):
        self.down_until = 0.0
        self.local = None

    def desktop(self, samples):
        if time.monotonic() < self.down_until:
            raise Unavailable("desktop recently failed")
        seconds = len(samples) / rate
        request = urllib.request.Request(
            server + "/transcribe",
            data=wav_bytes(samples),
            headers={"content-type": "audio/wav", "x-prompt": urllib.parse.quote(vocabulary)},
        )
        try:
            with urllib.request.urlopen(request, timeout=5 + 0.2 * seconds) as reply:
                data = json.load(reply)
            return data["text"].strip(), "desktop:" + data.get("model", "whisper")
        except Exception as error:
            print("desktop transcriber:", error, file=sys.stderr)
            self.down_until = time.monotonic() + retry_after
            raise Unavailable(str(error)) from error

    def laptop(self, samples):
        if self.local is None:
            import onnx_asr

            options = onnxruntime.SessionOptions()
            options.intra_op_num_threads = 3
            options.inter_op_num_threads = 1
            self.local = onnx_asr.load_model("nemo-parakeet-tdt-0.6b-v2", sess_options=options)
        return str(self.local.recognize(samples, sample_rate=rate)).strip(), "laptop:parakeet-tdt-0.6b-v2"


class Waiting:
    """Phrases not yet written down, one file each, so a restart loses none of them."""

    def __init__(self, folder):
        self.folder = folder
        self.sent = {}  # what was heard, by id, until it is kept: its files

    def add(self, start, audio, hidden, radio):
        self.folder.mkdir(parents=True, exist_ok=True)
        path = self.folder / f"{note_id(start)}.json"
        part = path.with_suffix(".part")
        wav = base64.b64encode(wav_bytes(audio)).decode()
        part.write_text(json.dumps({"start": start, "hidden": bool(hidden), "radio": sorted(radio), "wav": wav}))
        part.replace(path)  # whole or not at all
        return path

    def left(self):
        found = []
        for path in self.folder.glob("*.json"):
            try:
                row = json.loads(path.read_text())
                with wave.open(io.BytesIO(base64.b64decode(row["wav"]))) as w:
                    audio = np.frombuffer(w.readframes(w.getnframes()), "<i2").astype(np.float32) / 32768
                found.append((row["start"], audio, row["hidden"], set(row["radio"]), path))
            except Exception as error:
                print("waiting:", path.name, repr(error), file=sys.stderr)
        return sorted(found, key=lambda f: f[0])

    def kept(self, id):
        for path in self.sent.pop(id, []):
            path.unlink(missing_ok=True)


class Note:
    def __init__(self, start, again=False):
        self.start = start
        self.again = again
        self.files = []  # where its phrases wait
        self.parts = []  # phrase audio, joined without the pauses between them
        self.text = ""
        self.by = ""
        self.missing = False  # a phrase could not be transcribed; the note tries again as a whole

    @property
    def seconds(self):
        return sum(len(p) for p in self.parts) / rate


class Session:
    def __init__(self, root, transcriber=None, vad=None):
        self.sessions = root / "sessions"
        self.notes = root / "notes"
        self.recorder = Recorder(self.sessions)
        self.transcriber = transcriber or Transcriber()
        self.work = queue.Queue()
        self.note = None
        self.waiting = Waiting(root / "waiting")
        ended = None
        for start, audio, hidden, radio, path in self.waiting.left():
            if ended is not None and start - ended >= note_pause:
                self.queue(("pause",))
            self.queue(("phrase", start, audio, hidden, radio, path, True))
            ended = start + len(audio) / rate
        if ended is not None:
            self.queue(("pause",))
        self.segmenter = Segmenter(vad or Vad(), self.phrase, lambda: self.queue(("pause",)))
        threading.Thread(target=self.run, daemon=True).start()

    def queue(self, event):
        self.work.put(event)

    def phrase(self, start, audio, hidden, radio):
        path = self.waiting.add(start, audio, hidden, radio)
        self.queue(("phrase", start, audio, hidden, radio, path))
        self.busy()

    def busy(self):
        note = self.note
        say({"busy": self.work.unfinished_tasks + (len(note.parts) if note else 0)})

    def run(self):
        while True:
            event = self.work.get()
            try:
                if event[0] == "phrase":
                    self.add(*event[1:])
                else:
                    self.end()
            except Exception as error:  # Report and keep serving later phrases.
                print("transcriber:", repr(error), file=sys.stderr)
            finally:
                self.work.task_done()
                self.busy()

    def transcribe(self, audio):
        try:
            return self.transcriber.desktop(audio)
        except Unavailable:
            return self.transcriber.laptop(audio)

    def add(self, start, audio, hidden, radio, path, again=False):
        # The radio's own voice, and speech while the game is hidden, stay out of the notes.
        if hidden or radio:
            text, by = self.transcribe(audio)
            if hidden or echo(text, radio):
                return self.publish(start, len(audio) / rate, text, by, note=False, hidden=hidden,
                                    radio=not hidden, files=[path], again=again)
        note = self.note = self.note or Note(start, again)
        note.files.append(path)
        note.parts.append(audio)
        try:  # the whole note at once reads best
            note.text, note.by = self.transcriber.desktop(np.concatenate(note.parts))
        except Unavailable:  # on the laptop, only the new phrase
            try:
                text, note.by = self.transcriber.laptop(audio)
                note.text = f"{note.text} {text}".strip()
            except Exception as error:
                print("laptop transcriber:", repr(error), file=sys.stderr)
                note.missing = True
                return
        if (complete(note.text) and not note.missing) or note.seconds >= longest_note:
            self.end()

    def end(self):
        note, self.note = self.note, None
        if note is None:
            return
        if note.missing:  # one more try with the whole note, so no speech is lost silently
            try:
                note.text, note.by = self.transcribe(np.concatenate(note.parts))
            except Exception as error:
                print("transcriber:", repr(error), file=sys.stderr)
                note.text, note.by = f"{note.text} [not transcribed; see the session audio]".strip(), "failed"
        meaning = [w for w in words(note.text) if w not in fillers]
        self.publish(note.start, note.seconds, note.text, note.by, note=bool(meaning),
                     audio=np.concatenate(note.parts), files=note.files, again=note.again)

    def publish(self, start, seconds, text, by, note, audio=None, hidden=False, radio=False, files=(), again=False):
        id = note_id(start)
        self.waiting.sent[id] = list(files)
        path = None
        if note:
            self.notes.mkdir(parents=True, exist_ok=True)
            path = self.notes / f"{id}.wav"
            path.write_bytes(wav_bytes(audio))
        if words(text):
            self.log(start, seconds, text, by, id if note else None, hidden, radio)
        heard = {"id": id, "at": stamp(start), "text": text, "note": note, "audio": str(path) if path else None}
        say({"heard": {**heard, "again": True} if again else heard})

    def log(self, start, seconds, text, by, note, hidden, radio):
        when = datetime.fromtimestamp(start)
        day = self.sessions / f"{when:%Y-%m-%d}"
        day.mkdir(parents=True, exist_ok=True)
        file, offset = self.recorder.find(start)
        row = {"at": stamp(start), "seconds": round(seconds, 2), "text": text, "audio": file, "offset": offset,
               "note": note, "by": by}
        if hidden:
            row["away"] = True
        if radio:
            row["radio"] = True
        with open(day / "transcript.jsonl", "a") as f:
            f.write(json.dumps(row) + "\n")
        tag = " _(game hidden)_" if hidden else " _(crew radio)_" if radio else ""
        with open(day / "transcript.md", "a") as f:
            if f.tell() == 0:
                f.write(f"# Live session transcript, {when:%Y-%m-%d}\n\nLocal times. The audio is in audio/, a file a minute.\n\n")
            f.write(f"- **{when:%H:%M:%S}** {text}{tag}\n")

    def feed(self, message):
        if "kept" in message:
            return self.waiting.kept(message["kept"])
        if message.get("end"):
            self.segmenter.flush()
            self.recorder.close()
            return
        samples = np.frombuffer(base64.b64decode(message["audio"]), "<i2").astype(np.float32) / 32768
        at = message["at"] / 1000
        self.recorder.write(samples, at)
        self.segmenter.feed(samples, at, bool(message.get("hidden")), message.get("radio") or "")


def main():
    # Keep stdout for replies only; anything a library prints goes to stderr.
    global out
    out, sys.stdout = sys.stdout, sys.stderr
    os.nice(10)  # leave the CPU to the game
    session = Session(Path(sys.argv[1]))
    say({"ready": True})
    for line in sys.stdin:
        try:
            session.feed(json.loads(line))
        except Exception as error:  # A bad chunk must not stop the session.
            print("listen:", repr(error), file=sys.stderr)
    # The game's server is gone, and with it whoever writes notes down. What is still waiting is
    # heard by the next run.
    session.feed({"end": True})


if __name__ == "__main__":
    main()
