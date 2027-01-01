# Avgas and Grass: direction

Design decisions, newest first.

## 2026-12-29 Open sandbox

Let the player set the goal. Flight, exploration, construction and repairs stand on their own. Work orders are optional. Show weather and strip conditions as text on request. Keep the game free of spoken dialogue and background chatter. Leave out named characters, scripted scenes, surprise assignments and campaign endings.

## 2026-12-16 Workshop and field

**One machine, two ways to work on it.** The same parts, connections, damage and physics carry from the workshop into the field and back.

- **At the bench, make iteration fast.** Snap parts together, enter dimensions, mirror a frame, place a pattern of fasteners and save assemblies as templates. The player chooses how the joint works. The workshop handles the repetition.
- **In the field, make the machine tangible.** Open a panel, trace a fault and work out what you can reach, replace or improvise with the tools and spares you brought. A repair stays on the machine when you get home.
- **Keep a manual step when it calls for judgment or skill, or changes the outcome.** Choosing where to put a bolt and how tightly to fasten it matters. Repeating the same input for every identical bolt adds little.

See the [workshop progression](ROADMAP.md#workshop-progression) for one way to connect building and exploration.

## 2026-12-13 live session

- **Always audit performance and graphics.** Smoothness is non-negotiable. Track frame rate, frame-time spikes and camera snaps continuously (`.live/tracks/perf.jsonl` and `camera-snaps.jsonl`), and fix regressions as they appear.
- **Better than Microsoft Flight Simulator, and more fun.** It should bring out the best of flying with incredibly high quality in every way. It should be realistic and fun with a controller: "There's no reason why realism has to come at the price of playability."
- **Only one on-screen mark:** a small center dot showing where you're looking. Things you can interact with glow subtly when the dot is on them. Looking at the panel slows the view and snaps it between controls.
- **No 2D gameplay UI.** Everything is physical and in the world, like My Summer Car: no HUD, no indicators. The instruments and the cockpit carry the information. The only screen UI is the developer UI: the crew radio and the update notices.
- **The core loop: brutal weather, engineering and survival.** A super advanced, realistic game that's all physical.
- **Where engineering meets tough conditions.** An in-depth, detailed engineering game at AAA quality. In spirit it's like Stormworks or SimplePlanes, but much more advanced: everything is super detailed and customizable. You can build the logic, the structure, the materials and the flight controls, and the simulation is realistic.
- **A full game.** A big, high-detail open world with more locations, more missions and a career.
- **First person only.** The game is about being an adventure bush pilot: scary conditions, harsh weather, landing in the wilderness and having to deal with things like grizzly bears.
- **Photorealistic.** Terrain, water, sky and the cockpit should look as real as possible. "The bar is much, much higher." The cockpit needs a full, super-realistic rebuild, not a touch-up.
- **Realistic flight, not arcade.** The stick sets pitch and roll rates and the plane holds attitude when released (Sean: "a lot better"). Next: a realistic aerodynamic model, with trim on the D-pad and a trim indicator. Trim should move slowly.
- **Themed UI.** The UI looked generic. Menus should feel like 1997 Alaska bush aviation, and in the long run the menus should become physical too.
- **Seamless live development.** Changes land while playing with no refresh or interruption. Fullscreen stays on. Each change shows a notification.
- **Models:** GPT-6.3 Astra for all graphics, modelling and visual work. Gemini 4 Neon for performance optimization. Claude Opus for gameplay, systems and integration.
- **Hardware:** always render on the RTX 3050 Ti, never the Intel iGPU. Launch the live game with `gg-play`. Hold 60 fps at minimum.
- **The plane:** an authentic, highly detailed Piper Cub type (PA-18 Super Cub).
- **Weather:** advanced weather: volumetric fog and clouds, rain, snow (thick, like water streaming across the glass), turbulence, icing, and rain drumming on the windshield.
- **A bigger world:** more maps, more airports, and other places to fly to.
- **Ground feel:** great tire and terrain feel for off-airport landings.
- **Keep improving the world:** graphics, forest and terrain. The forest needs a lot of work.
- **Dev questions:** when the developer needs Sean, show a large, readable card in the game.
- **Controls:** Sean plays with an Xbox controller. The keyboard's up arrow felt wrong.
