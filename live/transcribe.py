"""Transcribe 16 kHz mono WAV files with a local Parakeet model.

Reads one file path per line on stdin and writes one JSON line per file on stdout.
The model loads once, so each short voice note takes about a second on a laptop CPU.
"""

import json
import sys

import onnx_asr

model = onnx_asr.load_model("nemo-parakeet-tdt-0.6b-v2")
print(json.dumps({"ready": True}), flush=True)
for line in sys.stdin:
    path = line.strip()
    try:
        text = model.recognize(path)
        print(json.dumps({"path": path, "text": str(text).strip()}), flush=True)
    except Exception as error:  # Report and keep serving later notes.
        print(json.dumps({"path": path, "error": str(error)}), flush=True)
