# Avgas and Grass

An Alaskan bush-flying sandbox set in 1997. Start at Spruce Creek in N72AK. Fly anywhere, explore on foot, build equipment or take optional freight jobs from the office board. See [Sandbox and optional work](docs/CAREER.md).

## Run

Use Node 22.12+ and npm. Run `npm ci`, then `npm run dev`. Open [the game](http://127.0.0.1:5177/) in a WebGL 2 browser. Everything needed at runtime ships locally.

## Vehicle workshop

Choose **Vehicle workshop** or [open the workshop directly](http://127.0.0.1:5177/workshop.html). Drill a hitch, tow the Bush trailer or pump the Lift truck platform. Choose **Field run** to drive or fly your own build at Spruce Creek or launch on Loon Lake. Save a named drawing, then press **O** on foot to [equip a remote workshop](docs/WORKSHOP.md#set-up-a-second-workshop) or fly out a packed kit. [Workshop controls and simulation limits](docs/WORKSHOP.md).

## Xbox controller

Connect the controller, focus the game and press a button. Press **A** to start the selected flight or **View** for the control chart. Use the D-pad or left stick to move through menus, **A** to select and **B** to go back. Disconnecting the active controller pauses play.

Pull **RT** to increase power or **LT** to reduce it. Release to keep that setting. Pull the left stick toward you to take off. The right stick looks around and recenters when released in flight. On foot, steer the view with the right stick and walk with the left.

The browser must expose the pad with its standard gamepad mapping. If audio stays silent, click the page or press a keyboard key to allow browser audio.

## Joysticks, yokes, pedals and throttles

In **Settings → Flight hardware**, select an axis. Press a button on the connected device so the browser exposes it. Capture center or idle, then hold each requested stop while confirming it. Only move one axis at a time. Roll, pitch, rudder, throttle and separate heel brakes can live on different devices. The browser must expose them as raw gamepads with distinct IDs. Standard Xbox pads keep their usual controls. Unassign an axis here to use it for a different control.

The calibration stays in this browser. A disconnect pauses flight. After a launch, reconnect or reload, move the throttle lever through the current cockpit setting to take control.

## First flight

1. Choose **Start flight**. Hold **W** until the engine reaches full power. Throttle stays where you leave it.
2. At about 37 kt, hold **↓** for four seconds, then let the plane settle. Tap **E** to aim about 3° right of north. The top arrow points toward the destination.
3. At about 850 m out, hold **S** to idle. Use short pitch inputs to adjust the glide. Keep the wings level as you cross the white marks.
4. Hold **Space** on the gravel to stop. If you stop short, use a little throttle to taxi onto the strip.

**Carry on** returns you to the same trip when you leave the game. Fuel, cargo, wear and damage stay with your airplane. If an approach goes wrong, go around while you still have room and fuel.

### Flight service

In the cockpit, pause and open **Flight service**. Select a nearby strip to change the GPS waypoint, read its weather or check the direct leg. Time and fuel estimates hold current airspeed, wind and fuel flow constant. Terrain is sampled along a line and can miss narrow peaks, trees and obstructions. Job destinations stay unchanged. Freight actions require a parked aircraft and radio power.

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
| Whistle for the dog on foot (call from afar, stay or release up close) | B | |
| Change both main tires near a wheel | T | Y |
| Pause | Esc | Menu |
| Controls / sound | H / M | View / on-screen audio button |

**Settings**, on the title and pause menus, changes any of these buttons and keys, the text size, head motion, flashing lights and the engine and world volumes. A controller works all of it. Menu and Escape always pause.

A cassette player sits on the dash and another on the hangar workbench. Put the dot on a key and press **A** or **Enter** (**E** on foot). Press Eject twice to change the tape.

## Project

Three.js draws the aircraft and procedural landscape. The flight model runs at 120 fixed steps per simulated second. It flies N72AK, a PA-18-150 Super Cub compiled from its parts list, by strip aerodynamics and a blade-element propeller, checked against the owner's handbook ([docs/FLIGHT-DYNAMICS.md](docs/FLIGHT-DYNAMICS.md)). Rapier queries check the airframe and walking player against obstacles. Terrain contact uses a shared height function.

The sandbox has no scripted cast or spoken dialogue. With cockpit power on, press **N** to select a waypoint and **J** to read weather and strip conditions. Use **Shift+J** for a freight hold or diversion and **Shift+U** to return freight.

## Live play loop

`npm run live` serves the game at [127.0.0.1:5178](http://127.0.0.1:5178/) with a handheld crew radio for developing while someone plays. While the mic is on, the whole session is recorded and transcribed (`live/transcribe.py`). Silero VAD finds speech. Pauses under 2.5 s stay inside a note, and a sentence left unfinished waits up to 8 s for its end, so a note is a whole thought. Each note is saved with a screenshot and the game state from when it began to `.live/log.jsonl`. Every day also gets `.live/sessions/<date>/` with the mic as one Opus file a minute (`audio/`) and a timestamped transcript (`transcript.jsonl` and `transcript.md`). Speech while the game tab is hidden goes only to the transcript. Press **V** or **D-pad ←** to turn the mic off or on. The browser asks for mic permission once.

On foot, press **J** or **D-pad ↑** to raise or lower the radio. Updates raise it automatically when your hands are free. If you’re carrying something, the LCD waits until you put it down. In the cockpit, glance at the right window sill. The lamp is green while listening, red while recording, amber while waiting, sending or reporting a fault, and dark with the mic off.

Use `node live/say.mjs working "TEXT"`, `done "TEXT"` or `idle` to post status. Use `ask "TEXT"` for a question. The set chirps once and flashes briefly. The question stays on the LCD until `clear` dismisses it. The backlight turns off after one reading cycle. Updates and questions appear as text. A code swap keeps the set and its message. After a full reload, click or press a key to restore sound.

Whisper large-v3-turbo on the desktop's GPU transcribes, with the game's vocabulary from `live/asr/vocabulary.txt` as its prompt. `live/asr/deploy.sh` installs or updates that service (`gg-asr`, about 1 GB of GPU memory, reachable only over Tailscale). Stop it with `ssh sean-desktop systemctl --user stop gg-asr`, or `disable --now` to keep it off. When the desktop does not answer within a few seconds, Parakeet TDT 0.6B v2 transcribes on this machine and the desktop is tried again 30 s later. Set `GG_ASR_URL` to use another service.

Set up this machine once: `uv venv -p 3.12 ~/.local/share/gg-live/.venv && uv pip install --python ~/.local/share/gg-live/.venv/bin/python "onnx-asr[cpu,hub]"`, then load Parakeet and the Silero VAD once with network access. Recording needs `ffmpeg`. Set `GG_LIVE_PYTHON` to use another interpreter. Notes, audio and transcripts stay in `.live/`, which git ignores. Speech survives a server restart: the page keeps up to five minutes of audio until the server takes it, and phrases not yet written down wait in `.live/waiting/` for the next run. The production build leaves the radio out.

## Verify

- `npm test` exercises the flight model, landing surfaces, tires, obstacle collisions, reset and the full route.
- `npm run build` type-checks and makes the production build.
- With the game running, set `CHROME` to a Chromium executable or install Playwright Chromium. Run `npm run playtest` to exercise keyboard and mouse actions, save dark-theme screenshots, and sample animation frame intervals under `artifacts/`. Set `ANGLE=vulkan` for a Vulkan headless GPU and `BASE_URL` for a different server. A short headless sample does not characterize an entire flight or native display performance.
- Use `GAMEPAD=1 npm run playtest` for the Xbox path. The test supplies simulated Gamepad API values and uses the same rendering, collision checks and flight model as live play.
