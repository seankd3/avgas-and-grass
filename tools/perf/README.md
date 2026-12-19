# Performance Benchmark Harness

Repeatable headless Chromium + Vulkan GPU benchmark for Gravel & Gasoline.

## Scenarios

1. **flight** (default 60 s): Cockpit flight from Spruce Creek over forest, river, and mountains using `tests/browser-pilot.mjs`.
2. **look** (default 15 s): Airborne cockpit look-around sweeping across the instrument panel, side windows, overhead, kneeboard (`K`), and binoculars (`Z`).
3. **walk** (default 30 s): Scripted walk around the parked Cub, office shack, hangar, and forest edge.

Defaults emulate the player's Dell XPS 15 panel (`2160x1350 @ 1.6` DPR = `3456x2160`) with CDP CPU throttling (`2.5x`).

## Usage

Start Vite (on the profiling host):
```bash
node_modules/.bin/vite --host 127.0.0.1 --port 5325 --strictPort --bypass-lock
```

Run the full suite with V8 CPU profiling:
```bash
node tools/perf/bench.mjs --url http://127.0.0.1:5325/ --profile --label baseline
```

Interleaved before/after A/B comparison (ABBA order across two servers):
```bash
node tools/perf/bench.mjs --compare http://127.0.0.1:5326/ http://127.0.0.1:5325/ --rounds 2 --label round1
```

Quick check during iteration:
```bash
node tools/perf/bench.mjs --url http://127.0.0.1:5325/ --quick --profile
```

Raw JSON outputs are written to `artifacts/perf/`.

For the XPS panel use `--hz 60.001 --cpu-throttle 1` with the default viewport.
The dimensions histogram counts each rendered frame by canvas/world pixel size.
Older builds without the world inspection hook report `unknown`. The canvas
scale alone cannot detect a reduced world pass. The cadence report divides
draw intervals by elapsed time and counts skipped refresh periods by rounding
each interval to the nearest multiple of the target period. The raw intervals
remain in the JSON. These are browser callback timestamps. Neither headless
runs nor callback timing establish physical display presentation.
