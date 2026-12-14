"""Transcribe 16 kHz mono WAV files with a local Parakeet model.

Reads one file path per line on stdin and writes one JSON line per file on stdout.
The model loads once, so each short voice note takes about a second on a laptop CPU.
"""

import json
import os
import sys

# Keep stdout for replies only; anything a library prints goes to stderr.
out, sys.stdout = sys.stdout, sys.stderr

import onnx_asr  # noqa: E402
import onnxruntime  # noqa: E402

# A few threads at low priority leave the CPU to the game while a note is transcribed.
os.nice(10)
options = onnxruntime.SessionOptions()
options.intra_op_num_threads = 3
options.inter_op_num_threads = 1
model = onnx_asr.load_model("nemo-parakeet-tdt-0.6b-v2", sess_options=options)
print(json.dumps({"ready": True}), file=out, flush=True)
for line in sys.stdin:
    path = line.strip()
    try:
        text = model.recognize(path)
        print(json.dumps({"path": path, "text": str(text).strip()}), file=out, flush=True)
    except Exception as error:  # Report and keep serving later notes.
        print(json.dumps({"path": path, "error": str(error)}), file=out, flush=True)
