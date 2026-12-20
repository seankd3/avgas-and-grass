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

## Reading a run

The benchmark requests `?perf=gpu` on a production build unless the URL
already names a mode. Use `?perf=frames` to skip GPU timestamp readback.
With `--cpu-throttle 1` there is no simulated slowdown. Emulation at the
same pixel count cannot establish laptop performance.

* The mean FPS is the number of frames with draws divided by elapsed
  wall time. The FPS percentiles use the intervals between those frames.
  A 60 FPS median can coexist with substantial pauses. Check the long
  intervals, especially the 95th and 99th percentiles.
* On WebGPU, the GPU sample count is the number of resolved timing
  queries. The GPU can return fewer samples than the number of draws.
  An unavailable measurement is recorded as `null`. Only the legacy
  WebGL comparison path estimates named passes in this tool.
* Use `--shots` to check the scene after each measurement. These captures
  read the submitted game image directly on WebGPU. Animated frames
  measured here can still be dropped by a window compositor.
