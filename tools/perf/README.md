# Performance Benchmark Harness

Repeatable headless Chromium + Vulkan GPU benchmark for Gravel & Gasoline.

## Scenarios

1. **route** (default 60 s of game time): A fixed cockpit route at 60 m/s: low from home, a reversal, two teleports, the hills and a high long view (`route.mjs`). It is laid out from the world's own strips and advances a sixtieth of a second a frame, so every build draws the same views in the same order. `--scenarios flight` runs the older autopilot flight, for builds from before the route.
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

`--rounds 2` runs base, candidate, candidate, base twice.

Add `--weather rain` or `--weather snow` to fly the route in that weather over soaked or snowed-in ground, and `--scale 1` to hold the render scale so GPU times compare directly.

Quick check during iteration:
```bash
node tools/perf/bench.mjs --url http://127.0.0.1:5325/ --quick --profile
```

## Slow frames

Each scenario lists its ten slowest frames with a cause and, on the route, the second, leg and place. A cause is named when it explains at least 40% of the extra time: saving, building shaders, uploading meshes or textures, reading back, a worker's results by name, garbage collection, then the game's own coarse parts. A frame whose script ran as usual is put down to the GPU or the system.

Raw JSON outputs are written to `artifacts/perf/`.
