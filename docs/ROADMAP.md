# Gravel & Gasoline: roadmap

The direction lives in [VISION.md](VISION.md), and lessons from Vehicle Build Lab are in [BUILDLAB-LESSONS.md](BUILDLAB-LESSONS.md). This doc turns them into tracks, quality bars and agent assignments.

**Where we are:** a playable 44 km Alaska with ten strips, a Super Cub with working controls and surfaces, a realistic flight model, weather, water, wildlife, a career with rescue scenarios, a physical chart and GPS, and live development with no reloads. Sean: "Controls are great. Now everything else." Everything else means graphics, performance, missions, story, flight dynamics, buildings and ground.

## How we work

- **Agents:** each track has one owner agent at a time. It works in its own worktree, tests on the desktop, and commits small, self-contained changes. The lead reviews each one, merges it into `live`, and the change swaps in during play.
- **Quality bar:** every visual change ships with before/after captures at 1920×1080 and at the laptop's effective resolution. It also needs GPU and CPU numbers, measured in the same session.
- **Performance gate:** nothing merges that drops the live median fps or raises main-thread time p95, as measured by `.live/tracks/perf.jsonl` and the per-minute audit.
- **Sean's notes come first:** voice notes go to the owning track within minutes, and in-game fixes land live.

## Tracks

| Track | Owner model | Now | Next milestone |
|---|---|---|---|
| **Performance** | Gemini 4 Neon | Continuous profiling rounds on the desktop | 60 fps p50 and ≥50 p10 on the laptop at native resolution, main thread p95 ≤ 8 ms |
| **Rendering and atmosphere** | GPT-6.3 Astra | Fog that wraps the terrain, clouds | Physically based sky and aerial perspective, time of day, night lighting, color grading |
| **Terrain and ground** | GPT-6.3 Astra | Ground detail, banks, drainage, headwaters | Photographic tundra and boreal ground at every distance; rivers branching to glaciers and waterfalls |
| **Buildings and settlements** | GPT-6.3 Astra | *new* | Believable 1997 Alaska places: village, lodge, mine, homestead, fuel sheds, wrecks |
| **The Super Cub, outside** | GPT-6.3 Astra | Definitive exterior pass | AAA walkaround detail with door halves on real hinges |
| **The Super Cub, inside** | GPT-6.3 Astra | *queued after exterior* | Definitive cockpit: tube frame, fabric, wear, every placard and switch |
| **Sky and time of day** | GPT-6.3 Astra | Physically based sky, moving sun at 62°N, golden hour, night, stars, aurora | Driven by the career clock |
| **Post-processing** | GPT-6.3 Astra | Filmic grade, bloom, ambient occlusion, lens, temporal stability | Quality tiers for the performance agent |
| **Close-up vegetation** | GPT-6.3 Astra | Spruce, birch, aspen, alder, fireweed, tussocks, moss at walking distance | Wind and translucency |
| **Alpine** | GPT-6.3 Astra | Rock strata, talus, glaciers with crevasses and moraines, snow by aspect | Glacier landings that look real |
| **Visual effects** | GPT-6.3 Astra | Prop dust, spray and wakes, tire tracks, prop disc, exhaust, breath, vortices | Weather-driven effects |
| **Wildlife visuals** | GPT-6.3 Astra | Photoreal fur, anatomy, antlers, feathers, gaits | Close encounters that hold up |
| **Buildings, round 2** | GPT-6.3 Astra | Weathering, clutter, lit interiors, smoke, hangar light shafts | Night lights in villages |
| **Flight dynamics** | Claude Opus | *new* | A model built from the parts list, validated against PA-18 handbook figures (takeoff, climb, stall, spin, crosswind) |
| **Aircraft systems** | Claude Opus | Engine, fuel, electrical, lights, starter | Failures and wear by cause, then maintenance in the hangar |
| **On foot** | Claude Opus | Guns, items, fueling, boarding with exit and entry animation | Survival: health, cold, hunger, camp gear, bear encounters |
| **Missions and story** | Claude Opus | *new* | A story spine across the first season: characters, an opening, and arcs that build to set-piece rescues |
| **Career** | Claude Opus | Jobs, money, logbook, radio | Integrate payload with the flight model and the sky with the career clock; then upgrades and a hangar |
| **Audio** | Claude Opus | Engine, prop, wind, gear | Every system routed through the shared mix; radio realism; ambient wilderness |
| **Navigation** | GPT-6.3 Astra | Chart and GPS | Physical pages and waypoints for missions; VOR and NDB later |
| **Documentation and video** | Claude Opus | Flight recorder, evolution renderer, time-lapse | First cut of the evolution video from Sean's recorded flights |

## Milestones

1. **Smooth and beautiful (now):** 60 fps on the laptop, fog and sky fixed, terrain and ground at photographic quality, a perfect Cub outside and inside, real buildings at every strip.
2. **The first season:** a story spine and the opening week of missions, systems with failures, on-foot survival, full career integration with payload, fuel and weather in the flight model, night flying.
3. **Engineering:** parts-based airframe and engine, maintenance and repairs in the hangar, upgrades with real effects (Build Lab R1 to R6).
4. **The world:** more regions and seasons (freeze-up, winter skis, spring breakup), more aircraft, more wildlife behavior.

## Workshop progression

[Field workshops](WORKSHOP.md#set-up-a-second-workshop) let players fly a finished kit or bring equipment to make repeated jobs cheaper. Moving a machine moves that capability with it. Design tools remain available everywhere. [Power and machinery](WORKSHOP.md#power-and-machinery) now make each bench an independent circuit. Players can [build and load-test their own generators and machines](WORKSHOP.md#build-your-own-machinery), then use them to fabricate parts for the next workshop.

**Ready for playtest.** Snow now loads what is built: a storm's weight depends on how wet it falls, and the snowpack above the snowline adds more in winter. The starter shelter and cabin roofs carry an ordinary wet lowland snowfall but give way under a severe storm or an alpine winter pack. A damaged part can take a single replacement from a Workshop drawing or a temporary brace from stock, and everything the player leaves in place keeps its condition.

**First playtest.** Try the same repair at a bare strip and an equipped outpost. Does the difference change what you pack, where you land or what you build? If it only adds clicks, revisit the [workshop and field rule](VISION.md#2026-12-16-workshop-and-field).

## Open questions for Sean

These come from BUILDLAB-LESSONS.md:

- **Building:** fit-and-swap parts first, or a free-build editor?
- **Crash stakes:** how harsh should they be?
- **Map:** keep the fictional map, or move to a real Alaska region?
