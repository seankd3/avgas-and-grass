# Stable motion in the WebGPU renderer

The game renders at the display's native pixel count. The default medium
preset draws the valley and cockpit into one linear HDR image with one
sample per pixel. The final camera pass smooths high-contrast edges in
that image. High and ultra select four hardware samples. The old WebGL
`?aa=taau` path, motion attachment and material hooks have been removed.

## What carries between frames

* The app uses the browser's animation callbacks for input and simulation.
  [The frame queue](../src/render/gpu.ts) allows two outstanding draws.
  When both are still busy, the next callback advances play and skips
  drawing. An animation callback alone doesn't count as a new image.
* [Sky clouds](../src/tsl/volumetric.ts) reuse reprojected sky samples
  during steady flight. Abrupt camera changes invalidate that history.
  The cloud layer clipped against nearby terrain depth uses a stable
  sample pattern with no history. The frozen title takes more sky samples
  once. Loading the remaining scenery leaves that frame in place.
* [Flight depth](../src/render/depth.ts) uses reversed floating-point
  depth. With post processing on, the world occupies 0 through 0.5 and
  the mask and close lens occupy 0.5 through 1. Keep the world viewport
  and precipitation comparisons in the same range. Clip the cloud field
  and measure contact shadows in metres after undoing the viewport scale.
  The river mirror uses its own full range and oblique projection.
* [Trees](../src/env/forest.ts) bend along the wind at their world-space
  roots. Near branches and distant crowns use the same gust phase. In
  calm air, only small shoots move. Keep plot transforms consistent across the
  main, reflection and shadow views. The reflection camera must leave
  the current flight view intact.
* [River reflections](../src/tsl/water.ts) spread across neighboring
  samples when the eye is low over fast water. Keep the filter narrow
  over lakes and when looking down into the water.
* [Post processing](../src/render/post/index.ts) applies the camera
  response once. Keep the world, cabin and mirror in linear light until
  the final output transform.

## How to check a change

Run `npm run dev` and set `BASE_URL=http://127.0.0.1:5177/` for
`npm run playtest:stability`. This test delays the river texture loads,
waits for the scene to settle and checks actual WebGPU images for
flicker. Readback blocks the GPU, so measure speed in a separate run.
The spruce and rapids tests hold the camera still and advance the wind
or current by one sixtieth of a second per sample. A reversal counts a
pixel that brightens and immediately darkens again, or vice versa. Check
both the reversal count and the amount of motion. A frozen river would
score well on reversals alone.

Repeat with `npm run playtest:stability -- --xps`. This uses a 2160 × 1350
viewport at 1.6 device pixels per CSS pixel and asserts a 3456 × 2160 game
surface. A smaller screen can hide high-frequency reflection flicker.
Both runs use the same motion and reversal limits per pixel. The larger
run keeps its raw measurements in `artifacts/stability-3456/` so the two
sets can be inspected together. It checks image quality at the laptop's
resolution. Measure frame delivery separately on the laptop.

The ridge replay advances the camera 8 mm per sample while a cloud
overlaps a distant peak. The idle test advances the propeller one
exposure per readback. The test also revisits the same lake twice and
checks that the number of live uniform buffers settles. For a longer
memory run, compare like-for-like returns after resource cleanup.

For production builds, `?perf=frames` enables the test handle with the
normal rendering path. `?perf=gpu` also requests hardware timestamps.
See the [benchmark instructions](../tools/perf/README.md) for moving
flight, cockpit and walking tests. Neither headless mode nor a fast
GPU timer proves that every refresh on a physical panel got a new image.
