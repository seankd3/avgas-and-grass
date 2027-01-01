# Inspecting the valley

Use the same camera, weather, survey and render scale on both builds. Start a development server for each revision. From the newer checkout, run the scorecard twice, changing the URL and output folder for the second build. Set `CHROME` to a Chromium executable and set `ANGLE=vulkan` on a Vulkan host.

```sh
node tools/capture/scorecard.mjs --url http://127.0.0.1:5177/ --out artifacts/valley \
  --views G-trees,G-close,G-low,G-grove,G-boughs,G-canopy,G-wrack,G-strand,G-erratic,G-erratic-low,G-shingle,G-bend,G-bench,G-slope,G-overhead,G-shore,G-gravel,G-road,G-cub,G-store,G-hangar,G-apron,G-pass,G-falls,G-crest,G-profile,G-spray,G-pool,G-chute,G-back,G-dawn,G-copper-dawn,G-copper-day,G-otter-dawn,G-otter-day,G-needle-dawn,G-needle-day,G-sunset,G-night,B-exterior,A-cockpit,A-rain,A-sleet,E-ramp,L-lake,N-twilight,S-snow
```

The G views leave the aircraft parked at Spruce Creek and move the eye after the game positions the camera. Ground views follow the terrain at 1.65 metres. The lookouts use fixed elevations. The original flight benchmark selection remains the default. On builds with a readiness signal, each shot waits for the terrain, trees and textures to settle. See `scorecard.json` alongside the dark-theme PNGs for errors, raw timing samples and geometry counts.

On a heavily loaded machine, set `GG_CAPTURE_TIMEOUT_MS=480000` to allow more time for startup and streaming. If a shot fails, compare the captured keys in `report` with `opts.views` before using a partial scorecard.

- Compare G-copper-dawn with G-copper-day, then the matching G-otter and G-needle pairs. Each camera follows its surveyed strip. Wind and moisture stay fixed as the sun rises. Look for low banks in sheltered depressions, clear high ridges and fewer banks in the afternoon. Watch for light leaking through mountains and mist smearing across nearby slopes in motion.
- At G-copper-dawn, watch the first few frames as well as the settled view. Tree cover should stay on the same slope as trunks appear. Check the sun-facing cliff for sharp streaks that move with the camera. Compare it with still pools on level ground, which should keep their reflection.
- At A-sleet, check the windshield against the sky and the dark timber. Fine streaks of rain and slower, tumbling flakes should be visible at the same time. Compare A-rain and S-snow. Turn through the wind and watch the streaks change direction. Only liquid drops should splash on the ground.
- In blowing snow, compare opposite sides of a crest. New powder should favour the sheltered side. A change in wind should leave existing drifts where they were until the weather redistributes them. Long-term alpine snow has its own prevailing aspect.
- Compare the same stand at G-trees and G-low. Follow the shadows as the sun moves. The patch of needles at each trunk should stay put. Check for legible bark in shade, ground contact on slopes, doubled trunks and bright cutout edges.
- For wind shelter, look north from the grove at x = −160, z = −2600. Set a steady 14 m/s wind towards the east. The trees and grass here should move much less than on the exposed ridge. Reverse the wind and watch the same crowns and their shadows together. Cross a 40 m grid boundary with a tree in view and check that its pose stays continuous.
- At G-road look along the edge of the strip for black spikes on the gravel. Walk from the verge through G-trees. Watch individual tufts as the fine blades thin out at 9 metres and the taller clumps fade by 22 metres. Check that roots stay planted and that propeller wash bends the tips along the runway.
- Check the same grove from the forest floor at G-grove, looking up at G-boughs and from above at G-canopy. Ground cameras use walk mode so the local shadow follows the pilot. In the raw samples, `shadowToEyeM` on foot and `shadowToPlaneM` in flight should each be less than one shadow texel in their respective modes.
- At G-wrack follow the grain from the broken end to the attached branches. Look for a contact shadow on the gravel and a clear waterline. At G-strand look upstream at low sun. Use G-bend for the reverse view and check for strips of flat turf blocking the bank.
- Compare the same boulder at G-erratic and G-erratic-low. The light should move across its faces while mineral detail stays fixed. Inspect the smaller stones from above at G-shingle for buried edges, contact shadows and gaps between patches.
- Compare G-bench, G-slope and G-overhead at 145, 510 and 1,240 metres above sea level facing east across the same river bend. Follow the hardwoods up the drainage. Descend toward the bend and check that distant crowns stay above the hillside and their roots stay below it as individual trees resolve. The graded strip should stay visible through the scrub. Roll the camera looking down to check that clumps stay aligned to the river.
- Use `?quality=medium` and `?quality=ultra` to exercise both tree texture sizes. Low and Medium use a 1792 × 1152 crown atlas. High and Ultra use 3584 × 2304. Post-processing overrides leave this choice unchanged.
- At G-apron check the wheel marks through the turn, loose gravel beside the doors and shadows along the raised sill.
- At G-falls follow each jet into the water. Trace the feeder over the lip at G-crest and G-profile. Check G-spray at water level and G-pool overhead for a broken wash and sediment trailing away from the impact. Check the narrow fall from below at G-chute.
- At G-pass inspect the skyline, snow line and the floor behind the strip. At G-back check for repeating bands of foam and abrupt forest boundaries.
- Check the propeller from the seat and from outside as it starts and stops. The shaft should keep turning at the same speed when the pilot steps out. At 650 RPM, look for separate arcs from the two yellow tips. At 2,300 RPM the sweep should be faintest near the tips. The sweep follows a displaced hub and each bent blade separately. The fixed camera holds the simulation still, so use a running engine or set the RPM on the development readout for this check.
- Compare G-cub, G-hangar and E-ramp for scale and contact shadows. Check instrument labels through clear glass and rain. Repeat with the battery and lights switched on at night.
- Fly a route and turn the camera. Still frames miss shimmer, streaming pauses, control response and temporal smearing. Use the alternating benchmark on an idle GPU before drawing performance conclusions from short samples.

## Distant trees

`src/env/flora/crownBake.ts` photographs the walking-distance tree meshes into the crown atlas while the world loads. Change a tree in `treeForm.ts` or `boughs.ts` and its distant card follows. There is no second drawing to keep in step. The bake writes colour with the shade inside the crown, plus a surface direction and a leaf mask, so `crownsMaterial` can light each branch from the live sun and keep the season's tint off the bark.

- Walk from 45 m to 20 m at G-trees. The card and the mesh cross over between 42 and 24 m. Watch for a jump in brightness or outline.
- `tools/flora/pack-flora.py` builds the plant sheets in `public/textures/flora` from scanned leaves, needles, grass, moss and bark. It needs Python with numpy, scipy and Pillow, and downloads about 1 GB of scans into `/tmp`. Set `ONLY=birch,grass` to preview a few cells. High and Ultra load the sheets at 3072 pixels, Low and Medium at 1536.
- A leafy shoot should read as leaves with sky between them at every distance. If a crown turns into solid paddles, check `crowded` in `branchMaterial` and `openness` in `crownsMaterial`.
- Close-ups of the dog, large animals, hangar, night cockpit and workshop come from `node tools/capture/portraits.mjs --url URL --out DIR`.
- The capture tools stop if Chrome falls back to software rendering. Set `ANGLE` to `gl`, `gl-egl` or `vulkan` to match the machine.

## Before trusting a high-resolution timing

Chrome can grant a smaller drawing buffer than the canvas asks for. On the RTX 2060 SUPER desktop a 3456 × 2160 page gets 1728 × 1080. `sizeDrawingBuffer` then draws at the granted size. Compare `gl.drawingBufferWidth` in both builds before comparing their GPU times.

## Mountains and valleys

- Compare G-slope, B-exterior, L-lake and G-pass. Ridges should branch, chutes should reach the crest and no crease should run dead straight across a slope.
- `src/weather/landShade.ts` holds the shadow of the land on itself. It redraws in sixteen strips as the sun moves by a third of a degree. Watch a valley at G-dawn for a creeping edge without a jump. Trees, buildings and the aircraft use the same map.
- `src/env/tiles.ts` spends triangles where relief would be lost. `reliefAngle` sets how small a missed bump may appear, in radians. Raise it to cut geometry.
- H-gully, H-scree, H-wall, H-meadow, H-ridge and H-creek stand on the high ground above Spruce Creek. Look for angular scree instead of river pebbles, boulders sunk into the slope, and rock detail that holds up at arm's length.
- `crags` in `src/land.ts` adds buttresses, ribs and cliff bands to steep rock. Everything that touches the ground uses them. `src/env/alpine/cliff.ts` then pushes the drawn face out into beds and blocks, up to a few metres, for tiles of 128 metres and under. Collision ignores that last step.
- `src/env/alpine/rocks.ts` lays the loose rock and `fracture.ts` cuts the shapes. `tools/terrain/pack-pbr.py` downloads and packs the scans. High and Ultra load them at 1024 pixels, Low and Medium at 512.
- `node tools/capture/eye.mjs serve` keeps one page warm for quick looks at a shader change.

## Terrain compatibility

The land is simulated from plates to plants by `tools/alaska`, with no real elevation. Its README explains the scales and the files. Keep `public/worldsim`, `src/survey.json` and the generator together. The flight model, walking controller and terrain renderer all sample the same surface. A new survey moves everything, so player-built sites from an older one no longer fit the ground.
