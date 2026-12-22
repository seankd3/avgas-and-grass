# Gravel & Gasoline regional bake

From the repository root on the CUDA desktop run `nice tools/worldsim/bake.sh`.
Requires Node 22.18+, CUDA 13 with nvcc (set CUDA_HOME if outside /opt/cuda),
Python 3, NumPy, SciPy and Pillow. The build targets sm_75. No game server
is needed. Keep intermediates and diagnostic grayscale maps in artifacts/.
Only public/worldsim contains game data.

The 44 km square uses 2,201 samples per axis. A 20 m interval resolves
valley slopes and catchments while keeping a survey in memory at flight
speed. Smaller banks, gravel, surface detail and graded strips stay analytic.
The source terrain supplies the range layout, protected tidal outlets and
occupied benches. Rock belts modulate uplift and erodibility. Three epochs
reroute D8 flow, run twelve CUDA stream-power and talus steps each, and
transport sediment to grade breaks. Before the final priority flood, gorge
walls grow uphill from the breached channels in elevation order. They rise
13 to 21 m per 20 m of straight-line distance from the channel, varying with
the rock, with a steeper face in deep cuts, until they meet natural terrain. The previous fixed search radii produced
square plateaus and vertical steps above Needle Pass. Shallow depressions
accumulate fines. Ice and graded land can convey buried runoff. The channel
threshold is 0.48 km².

D8 routing alone scores straight grooves along the axes and diagonals, rules
straight streams across filled basins and shaves peaks into pyramids. Three
steps keep the grid out of the land. Flat and flooded cells are routed by
the cheapest path, which follows the deepest water and a wandering grain.
Gorge walls measure straight-line distance. Last, relief.py dissolves the
grooves and recarves every open slope on a 10 m lattice (relief.cu). There
runoff divides among all lower neighbours, hard beds stand out as steps and
weak rock opens chutes up to the crest. Water, runways, final approaches,
wreck sites, glacier ice and the waterfall gorges hold their place. Pits
left by the last pass are levelled, so only planned tarns hold water.

The game adds detail below 20 m on open slopes over 23 degrees. A cubic
through the same nodes rounds the facets, and ribs up to a few metres high
break the face. Every cell touching water is left alone. Flight, walking,
trees and the mesh all read the same height.

The game loads the survey by default. Use `?world=analytic` to skip it.
Each of 25 gzip files covers 8.8 km square with a shared sample at each seam.
Four 441² byte planes contain row-differenced hydraulic head in decimetres
(low then high), half-log2 catchment size with clockwise D8 direction in
the three low bits, and depth (see src/worldsim.ts). The bed is head less
depth. The graph is acyclic through equal-height lake cells. The tidal
network retains its continuous bank function and sea level. The navigation
worker, tile builder and main thread read the same immutable survey.

The next eight planes pair square-root encoded four-bit fields in the order
listed in ecology.py, low nibble first. The last plane is time since fire
in years, with 255 for unburned mature forest. Temperature, aspect, lee
shadow, runoff and sediment history feed suitability. Competition divides
the available canopy and remaining light among species. Six past fire
seasons spread across an 80 m fuel grid with wet barriers. These are
procedural scenarios, not a reconstruction of actual Alaska fire records.

The public `ecology(x,z)` in src/land.ts returns undefined without a survey.
It supplies absolute fractional densities, canopy, moisture, wetness, soil
depth and permafrost indices, and burnAge in years. The forest branch owns
the stand worker and tree selection adapter. Give terrain-reading workers
the name world-sim in survey mode and await worldReady before sampling.

The glacial pass integrates snowfall and ablation down the surveyed axis.
Thickness and flux shape basal scour and lateral till. Smaller hanging
valleys and cirque bowls feed the trunk. The eastern outlets spread melt
over an alluvial fan and split around gravel ridges. This is a landscape
model with prescribed glacier geometry and a static tidal boundary. It
does not integrate live ice dynamics or changing water levels.

## Verification

On the desktop run the following from the project root.

```sh
npx tsc --noEmit
npx vitest run --maxWorkers=6 --testTimeout=60000
node --experimental-strip-types tools/worldsim/benchmark.mjs
```

For matched captures start two local Vite processes, one per port,
with `node node_modules/vite/bin/vite.js --bypass-lock --strictPort --port 5391`
and the same command on 5392. Run
`node tools/worldsim/capture.mjs analytic sim`, then stop both processes.
The capture script uses Chrome with Vulkan and dark theme. It overrides
the menu camera and lets the world stream while game time stays fixed.
Each PNG under artifacts/flight has a JSON sidecar with the camera, startup
time, WebGL renderer, console errors and 60 samples of frame timestamp,
callback wall time, smoothed GPU timer and last-pass draw count. These
stationary views do not establish in-flight performance on the XPS.

The decoded 20 m survey occupies 67,973,966 bytes per terrain context,
including two 160 m indexes for tidal proximity and peak freshwater depth
and one byte per node for open crag.
Only the main thread holds another 2,424,402 bytes for material inputs.
The chart worker skips habitat, retains 19,529,956 survey bytes and exits
after printing. These figures exclude temporary decoding buffers. Coarser LODs
omit small channels and the original sea-level reflector remains shared
by elevated water. The baked drainage guarantee applies to hydraulic head
at grid nodes, before procedural detail and runway grading.

## Terrain material

`createTerrainFields()` in src/env/fields.ts returns undefined for analytic terrain.
For a loaded survey, bind its hydro and surface textures once per
material, and call its dispose function with the material. Both use world-space
UV `(worldXZ + 22020.) / 44040.` with +Z pointing south. Mask samples outside
the survey bounds. Each 40 m texel lands on every second height sample.

| Texture | Red | Green | Blue | Alpha |
|---|---|---|---|---|
| hydro | Log drainage area | Moisture | Soil depth | Sediment deposition |
| surface | Snow retention | Glacier | Rock and scree | Recent burn |

material.py consumes the base survey and grayscale output maps from bake.py.
Only the renderer loads surface.bin, which adds snow, ice and sediment. The
other five channels come from the gameplay arrays. The two textures take
9,697,608 bytes at level zero, about 12.9 MB with their mip chains.

## Home-valley timings

Run these on a desktop tree containing both the forest and survey branches.
Use Node 22.19 or later for thread CPU counters. Create the artifacts directory first and run each command separately.

* `node tools/worldsim/workers.mjs > artifacts/workers.jsonl` bundles the
  production terrain, water, crowns and plot functions. Two isolated module
  instances keep the analytic and simulated data separate. One warm-up per
  mode precedes three ABBA cycles. Each pass rebuilds the home survey from
  the same camera, including intermediate terrain LODs and all 253 plots.
  Thread CPU time excludes scheduling delays, worker messaging, first-load
  costs, rendering and GPU work.
* With the dev server on 5391 run `node tools/worldsim/perf.mjs` for a
  fixed 1,500 ft view at 1832 × 1145. A is analytic and B is simulated.
  The script injects tools/perf instrumentation into fresh pages, records
  about 90 startup frames, waits for empty worker queues and 20 frames
  without submissions, then records about 150 settled frames. Inspect
  workerJobs to verify each window. Raw JSON and dark screenshots go to
  artifacts/perf/worldsim. Set BASE_URL, OUT, ORDER or FRAMES to override.
  Stop the server after capture.

The browser reports median instantaneous FPS and aggregate throughput
including stalls. CPU callback, worker and GPU query times are elapsed
milliseconds, including scheduling delays. threadMs is mean main-thread
task CPU time from CDP threadTicks. Summarize runs separately and include
sample counts. Check GPU query counts, long frame gaps, errors and other
GPU workloads before attributing differences to a render pass.

To isolate mesh cost, use `PAIRED=3 FRAMES=30 node tools/worldsim/perf.mjs`.
This keeps one warmed page, camera, objects, lighting setup and material,
and alternates analytic and survey terrain and water geometry in ABBA
order. It does not swap the entire world. In particular forest instances,
the initial ridge map and all material inputs stay fixed. Use the full-page
test to include those. VIEWS can restrict captures to a comma-separated
subset of home, glacier, outwash, east and gulf. SINGLE=1 keeps only 1080p.

## Beyond the chart

In both modes the existing terrain streamer continues beyond the flight
boundary. The 44 km survey and gameplay limits stay unchanged. Four
octaves of ridged relief carry the ice divide north and break the eastern
lowland into wooded spurs. Offshore a signed coast field clips the island
chains against sea level. The same water mesh and sky lighting apply.
The outer patches feed forest cover, hardwood fraction and burn into the
terrain material. Individual trees stop at the flight boundary. Entirely
exterior patches stop refining at 8 m spacing even on short final.
