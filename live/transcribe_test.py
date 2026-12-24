"""Checks how live/transcribe.py cuts a session into phrases and joins phrases into notes.

Run: python -m unittest live/transcribe_test.py (needs numpy and onnxruntime, as transcribe.py does).
"""

import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
import transcribe as t  # noqa: E402


class LoudVad:
    """Stands in for Silero: loud frames are speech."""

    def __call__(self, block):
        return 0.9 if np.abs(block).mean() > 0.02 else 0.05

    def reset(self):
        pass


def speech(seconds, level=0.2):
    n = int(seconds * t.rate)
    return np.where(np.arange(n) % 2, level, -level).astype(np.float32)


def quiet(seconds):
    return np.zeros(int(seconds * t.rate), np.float32)


def stream(feed, parts, start=1000.0, chunk=1.0, gaps=()):
    audio = np.concatenate(parts)
    step = int(chunk * t.rate)
    at = start
    for n, i in enumerate(range(0, len(audio), step)):
        at += dict(gaps).get(n, 0.0)
        feed(audio[i : i + step], at)
        at += len(audio[i : i + step]) / t.rate


class Phrases(unittest.TestCase):
    def run_stream(self, *parts, **options):
        heard = []
        seg = t.Segmenter(LoudVad(), lambda at, audio, hidden, radio: heard.append((at, len(audio) / t.rate)), lambda: heard.append("pause"))
        stream(seg.feed, parts, **options)
        seg.flush()
        return heard

    def test_pauses_under_the_phrase_pause_stay_in_one_phrase(self):
        heard = self.run_stream(quiet(2), speech(1), quiet(2.2), speech(1.5), quiet(3))
        self.assertEqual(len(heard), 2)
        at, seconds = heard[0]
        self.assertAlmostEqual(at, 1002 - t.pre_pad, delta=0.05)
        self.assertAlmostEqual(seconds, t.pre_pad + 4.7 + t.post_pad, delta=0.1)
        self.assertEqual(heard[1], "pause")  # the stream ended

    def test_longer_pause_closes_a_phrase_and_the_note_pause_follows(self):
        heard = self.run_stream(quiet(1), speech(1), quiet(3), speech(1), quiet(9), speech(1), quiet(3))
        self.assertEqual([h if h == "pause" else "phrase" for h in heard], ["phrase", "phrase", "pause", "phrase", "pause"])
        self.assertAlmostEqual(heard[1][0], 1005 - t.pre_pad, delta=0.05)

    def test_click_is_not_a_phrase(self):
        self.assertEqual(self.run_stream(quiet(1), speech(0.1), quiet(3)), [])

    def test_long_monologue_is_cut_at_its_longest_pause(self):
        heard = self.run_stream(speech(20), quiet(0.6), speech(10), quiet(0.3), speech(30), quiet(3))
        self.assertEqual(len(heard), 3)
        self.assertAlmostEqual(heard[0][1], 20.3, delta=0.2)  # cut in the middle of the 0.6 s pause
        self.assertAlmostEqual(heard[1][0], 1020.3, delta=0.2)

    def test_short_gap_in_the_stream_is_filled_and_long_gap_ends_the_note(self):
        same = self.run_stream(speech(2), speech(2), quiet(3), gaps={1: 0.5})
        self.assertEqual(len(same), 2)
        self.assertAlmostEqual(same[0][1], 4.5 + t.post_pad, delta=0.1)
        apart = self.run_stream(speech(2), speech(2), quiet(3), gaps={2: 10})
        self.assertEqual(apart[1], "pause")
        self.assertAlmostEqual(apart[2][0], 1012, delta=0.05)

    def test_radio_lines_and_hidden_audio_are_carried(self):
        heard = []
        seg = t.Segmenter(LoudVad(), lambda at, audio, hidden, radio: heard.append((hidden, radio)), lambda: None)
        seg.feed(speech(1), 0, hidden=True, radio="Update landed. Lights fixed")
        seg.feed(quiet(3), 1, hidden=True)
        self.assertEqual(heard, [(True, {"Update landed. Lights fixed"})])


class Script:
    """Stands in for both transcribers: each phrase's loudness names its words."""

    def __init__(self, lines, desktop=True):
        self.lines, self.up, self.calls = lines, desktop, []

    def say(self, audio):
        levels = np.round(np.abs(audio[np.abs(audio) > 0.02]), 2)
        said = []
        for level in levels[np.r_[True, levels[1:] != levels[:-1]]]:
            said.append(self.lines[round(float(level), 2)])
        return " ".join(said)

    def desktop(self, audio):
        if not self.up:
            raise t.Unavailable("down")
        self.calls.append(("desktop", len(audio)))
        return self.say(audio), "desktop:test"

    def laptop(self, audio):
        self.calls.append(("laptop", len(audio)))
        return self.say(audio), "laptop:test"


class Notes(unittest.TestCase):
    lines = {
        0.1: "Uh let's take a close look at the uh",
        0.2: "flight dynamics to make sure they're right.",
        0.3: "The forest is still flickering.",
        0.4: "Um",
        0.5: "Update landed. Lights fixed.",
    }

    def session(self, parts, desktop=True, **options):
        out = []
        script = Script(self.lines, desktop)
        with tempfile.TemporaryDirectory() as root, mock.patch.object(t, "say", out.append), \
                mock.patch.object(t.Recorder, "write"):
            s = t.Session(Path(root), script, LoudVad())
            stream(lambda a, at: s.segmenter.feed(a, at, *options.get("flags", lambda at: (False, ""))(at)), parts)
            s.feed({"end": True})
            s.work.join()
            day = next((Path(root) / "sessions").iterdir())
            transcript = [json.loads(line) for line in (day / "transcript.jsonl").read_text().splitlines()]
            md = (day / "transcript.md").read_text()
        heard = [o["heard"] for o in out if "heard" in o]
        return heard, transcript, md, script

    def test_a_sentence_broken_off_waits_for_its_end(self):
        heard, transcript, md, script = self.session(
            [speech(2, 0.1), quiet(4), speech(2, 0.2), quiet(3), speech(1.5, 0.3), quiet(9)]
        )
        notes = [h["text"] for h in heard if h["note"]]
        self.assertEqual(notes, [self.lines[0.1] + " " + self.lines[0.2], self.lines[0.3]])
        self.assertGreater(script.calls[1][1], script.calls[0][1])  # the second call hears the whole note
        self.assertEqual(len(transcript), 2)
        self.assertIn(self.lines[0.3], md)

    def test_a_short_word_alone_joins_what_follows(self):
        heard, *_ = self.session([speech(0.6, 0.4), quiet(4), speech(2, 0.3), quiet(9)])
        self.assertEqual([h["text"] for h in heard if h["note"]], ["Um The forest is still flickering."])

    def test_a_filler_alone_is_not_a_note(self):
        heard, transcript, *_ = self.session([speech(0.6, 0.4), quiet(10)])
        self.assertEqual([h["note"] for h in heard], [False])
        self.assertEqual(transcript[0]["note"], None)

    def test_without_the_desktop_the_laptop_hears_only_new_phrases(self):
        heard, transcript, _, script = self.session([speech(2, 0.1), quiet(4), speech(2, 0.2), quiet(9)], desktop=False)
        self.assertEqual([c[0] for c in script.calls], ["laptop", "laptop"])
        self.assertLess(script.calls[1][1], 3 * t.rate)  # 2 s of speech and its padding, not the whole note
        self.assertEqual(heard[0]["text"], self.lines[0.1] + " " + self.lines[0.2])
        self.assertEqual(transcript[0]["by"], "laptop:test")

    def test_a_phrase_neither_transcriber_could_hear_is_retried_with_the_whole_note(self):
        script = Script(self.lines, desktop=False)
        laptop, failed = script.laptop, []

        def flaky(audio):
            if not failed:
                failed.append(1)
                raise RuntimeError("model failed to load")
            return laptop(audio)

        with mock.patch.object(Script, "laptop", staticmethod(flaky)):
            out = []
            with tempfile.TemporaryDirectory() as root, mock.patch.object(t, "say", out.append):
                s = t.Session(Path(root), script, LoudVad())
                stream(s.segmenter.feed, [speech(2, 0.1), quiet(4), speech(2, 0.2), quiet(9)])
                s.feed({"end": True})
                s.work.join()
        notes = [o["heard"]["text"] for o in out if "heard" in o]
        self.assertEqual(notes, [self.lines[0.1] + " " + self.lines[0.2]])

    def test_a_note_cut_off_by_a_restart_is_heard_by_the_next_run(self):
        with tempfile.TemporaryDirectory() as root, mock.patch.object(t.Recorder, "write"):
            waiting = Path(root) / "waiting"
            with mock.patch.object(t, "say", lambda data: None), mock.patch.object(t.Session, "run", lambda self: None):
                first = t.Session(Path(root), Script(self.lines), LoudVad())
                stream(first.segmenter.feed, [speech(2, 0.1), quiet(4), speech(2, 0.2), quiet(20), speech(2, 0.3)])
                first.feed({"end": True})
            self.assertEqual(len(list(waiting.iterdir())), 3)
            out = []
            with mock.patch.object(t, "say", out.append):
                second = t.Session(Path(root), Script(self.lines), LoudVad())
                second.work.join()
                heard = [o["heard"] for o in out if "heard" in o]
                self.assertEqual([h["text"] for h in heard], [self.lines[0.1] + " " + self.lines[0.2], self.lines[0.3]])
                self.assertTrue(all(h["again"] for h in heard))
                # The audio waits until the server says the note is written down.
                self.assertEqual(len(list(waiting.iterdir())), 3)
                for h in heard:
                    second.feed({"kept": h["id"]})
                self.assertEqual(list(waiting.iterdir()), [])

    def test_the_radio_echo_is_kept_out_of_the_notes(self):
        flags = lambda at: (False, "Update landed. Lights fixed." if at < 1003 else "")  # noqa: E731
        heard, transcript, md, _ = self.session([speech(2, 0.5), quiet(4), speech(2, 0.3), quiet(9)], flags=flags)
        self.assertEqual([(h["text"], h["note"]) for h in heard], [(self.lines[0.5], False), (self.lines[0.3], True)])
        self.assertTrue(transcript[0]["radio"])
        self.assertIn("_(crew radio)_", md)


class Words(unittest.TestCase):
    def test_complete(self):
        self.assertTrue(t.complete("The forest is still flickering."))
        self.assertFalse(t.complete("Take a close look at the uh."))
        self.assertFalse(t.complete("Reply."))
        self.assertFalse(t.complete("We gotta make all the scenery really look"))

    def test_radio_echo(self):
        self.assertTrue(t.echo("Update landed, lights fixed.", ["Update landed. Lights fixed on the strip"]))
        self.assertFalse(t.echo("How do I stow my gun?", ["Update landed. Lights fixed"]))


if __name__ == "__main__":
    unittest.main()
