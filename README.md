# Gravel & Gasoline

Fly N72AK from Spruce Creek to Otter Bar in a fictional Alaskan valley in 1997. Land and stop on the destination strip to record a time, then fly home. This is an arcade flying game for keyboard and mouse or an Xbox controller.

## Run

Use Node 22.12+ and npm. Run `npm ci`, then `npm run dev`. Open [the game](http://127.0.0.1:5177/) in a WebGL 2 browser. Everything needed at runtime ships locally.

## Xbox controller

Connect the controller, focus the game and press a button. Press **A** to start the selected flight or **View** for the control chart. Use the D-pad or left stick to move through menus, **A** to select and **B** to go back. Disconnecting the active controller pauses play.

Pull **RT** to increase power or **LT** to reduce it. Release to keep that setting. Pull the left stick toward you to take off. The right stick looks around and recenters when released in flight. On foot, steer the view with the right stick and walk with the left.

The browser must expose the pad with its standard gamepad mapping. If audio stays silent, click the page or press a keyboard key to allow browser audio.

## First flight

1. Choose **Start flight**. Hold **W** until the engine reaches full power. Throttle stays where you leave it.
2. At about 37 kt, hold **↓** for four seconds, then let the plane settle. Tap **E** to aim about 3° right of north. The top arrow points toward the destination.
3. At about 850 m out, hold **S** to idle. Use short pitch inputs to adjust the glide. Keep the wings level as you cross the white marks.
4. Hold **Space** on the gravel to stop. If you stop short, use a little throttle to taxi onto the strip.

**Landing practice** starts on final approach. Try holding **S** immediately and braking as you touch down. Use **Walk around** to try a different tire set. Standard tires cut drag. Tundra tires absorb harder touchdowns and brake faster.

| Action | Keys | Xbox |
| --- | --- | --- |
| Increase / decrease power | W / S | RT / LT |
| Nose up / down | ↓ / ↑ | Left stick ↓ / ↑ |
| Bank or ground steer | A / D or ← / → | Left stick ← / → |
| Rudder | Q / E | LB / RB |
| Idle and brake on ground | Space | A |
| Cockpit / chase | C | Y |
| Look around / chase zoom | Drag / wheel | Right stick / D-pad ↑ ↓ |
| Leave stopped plane / board nearby | F | X |
| Walk / run | WASD / hold left Shift | Left stick / hold stick click |
| Change both main tires near a wheel | T | Y |
| Reset current flight / pause | R / Esc | Menu → Restart / Menu |
| Controls / sound | H / M | View / on-screen audio button |

## Project

Three.js draws the aircraft and procedural landscape. The flight model runs at 120 fixed steps per simulated second. It uses simplified lift, drag, assisted pitch and coordinated turns. Rapier queries check the airframe and walking player against obstacles. Terrain contact uses a shared height function. Wheel changes last for the current session. Best times are stored in the browser per direction and practice mode.

This build covers one airplane and two strips. It has a tire swap, basic engine and wind audio, approximate collisions, and a limited walking area around the plane. Full aircraft assembly, structural damage, and weather are outside this prototype.

## Verify

- `npm test` exercises the flight model, landing surfaces, tires, obstacle collisions, reset and the full route.
- `npm run build` type-checks and makes the production build.
- With the game running, set `CHROME` to a Chromium executable or install Playwright Chromium. Run `npm run playtest` to exercise keyboard and mouse actions, save dark-theme screenshots, and sample animation frame intervals under `artifacts/`. Set `ANGLE=vulkan` for a Vulkan headless GPU and `BASE_URL` for a different server. A short headless sample does not characterize an entire flight or native display performance.
- Use `GAMEPAD=1 npm run playtest` for the Xbox path. The test supplies simulated Gamepad API values and uses the same rendering, collision checks and flight model as live play.
