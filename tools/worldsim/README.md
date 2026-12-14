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
transport sediment to grade breaks. Gorges breach deep sinks before the
final priority flood. Shallow depressions accumulate fines. Ice and graded
land can convey buried runoff. The channel threshold is 0.48 km².

Use `?world=sim` for the survey. The default game requests no tiles.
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

The 20 m survey occupies 63,053,389 decoded bytes including the coastal index per terrain-reading
context. The chart worker exits when its print is complete. Coarser LODs
omit small channels and the original sea-level reflector remains shared
by elevated water. The baked drainage guarantee applies to hydraulic head
at grid nodes, before procedural detail and runway grading.

## Terrain material

`createTerrainFields()` in src/env/fields.ts returns undefined for analytic terrain.
For a loaded survey, bind its two linear RGBA8 mipmapped textures once per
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
