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
