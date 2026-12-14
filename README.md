# Gravel & Gasoline

Fly N72AK from Spruce Creek to Otter Bar in a fictional Alaskan valley in 1997. Land and stop on the destination strip to record a time, then fly home. This is an arcade flying game for keyboard and mouse.

## Run

Use Node 22.12+ and npm. Run `npm ci`, then `npm run dev`. Open [the game](http://127.0.0.1:5177/) in a WebGL 2 browser. Everything needed at runtime ships locally.

## First flight

1. Choose **Start flight**. Hold **W** until the engine reaches full power. Throttle stays where you leave it.
2. At about 37 kt, hold **↓** for four seconds, then let the plane settle. Tap **E** to aim about 3° right of north. The top arrow points toward the destination.
3. At about 850 m out, hold **S** to idle. Use short pitch inputs to adjust the glide. Keep the wings level as you cross the white marks.
4. Hold **Space** on the gravel to stop. If you stop short, use a little throttle to taxi onto the strip.

**Landing practice** starts on final approach. Try holding **S** immediately and braking as you touch down. Use **Walk around** to try a different tire set. Standard tires cut drag. Tundra tires absorb harder touchdowns and brake faster.

| Action | Keys |
| --- | --- |
| Increase / decrease power | W / S |
| Nose up / down | ↓ / ↑ |
| Bank or ground steer | A / D or ← / → |
| Rudder | Q / E |
| Idle and brake on ground | Space |
| Cockpit / chase | C |
| Look around / chase distance | Drag / wheel |
| Leave stopped plane / board nearby | F |
| Walk / run | WASD / hold left Shift |
| Change both main tires near a wheel | T |
| Reset current flight / pause | R / Esc |
| Controls / sound | H / M |

## Project

Three.js draws the aircraft and procedural landscape. The flight model runs at 120 fixed steps per simulated second. It uses simplified lift, drag, assisted pitch and coordinated turns. Rapier queries check the airframe and walking player against obstacles. Terrain contact uses a shared height function. Wheel changes last for the current session. Best times are stored in the browser per direction and practice mode.

This build covers one airplane and two strips. It has a tire swap, basic engine and wind audio, approximate collisions, and a limited walking area around the plane. Full aircraft assembly, structural damage, gamepad support, and weather are outside this prototype.

## Verify

- `npm test` exercises the flight model, landing surfaces, tires, obstacle collisions, reset and the full route.
- `npm run build` type-checks and makes the production build.
- With the game running, set `CHROME` to a Chromium executable or install Playwright Chromium. Run `npm run playtest` to exercise keyboard and mouse actions, save dark-theme screenshots, and sample animation frame intervals under `artifacts/`. Set `ANGLE=vulkan` for a Vulkan headless GPU and `BASE_URL` for a different server. A short headless sample does not characterize an entire flight or native display performance.
