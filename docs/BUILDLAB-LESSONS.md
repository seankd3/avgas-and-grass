# What Vehicle Build Lab teaches Gravel & Gasoline

Research of 2026-12-13. Sources:

- `seankd3/vehicle-buildlab`: 9,595 commits, 5 July to 12 December 2026. It started as a three.js prototype in September and then became a native Rust/wgpu engine.
- `seankd3/vehicle-game`: 8 commits, 16 to 17 March 2026. A Godot 4.4 C# editor prototype.
- Gravel & Gasoline (G&G): branch `live` at `c674e7d`, plus the in-flight branches `flight-realism`, `control-surfaces`, `cub-remodel` and `career`.

Both clones are in `/tmp/gg-research/`. Paths below are relative to `vehicle-buildlab/` unless they start with `src/` in G&G.

---

## 1. The vision, in Sean's words

> "Nearly identical in gameplay to Stormworks, but with much higher fidelity, realism, graphics, performance and realistic physics … Basically Stormworks, but 10× better in literally every way." (`vision.md`)

> "I want Stormworks, but with the detail of BeamNG." (`vision.md`)

> "If you want a boat you gotta engineer every part of it." (`vision.md`)

> "Plenty of need for different vehicles in rough and challenging conditions." (`vision.md`, on the Alaska setting). The doc's own gloss: "The sea finds a weak hull, the wind finds a bad wing, the cold finds a flat battery."

> "Focus on the starter bushplane, a small cub with big tires … a really great flight simulation and controls. on par with msfs or xplane." (`docs/directions.md` 49). He chose full simulation with no assists, and the cockpit only.

> "Can we build this in such a way that its a buildable and modifyable craft just like any other?" (directions 52)

> "I want you to start with an old analog steam gauge cub, and be able to upgrade it all over time … bought and earned and picked up at different locations like MSC, I want this to kinda play like my summer car, stormworks and ksp combined." (directions 53)

> "no UI for the boat driving i want it to be all first person always" (directions 16). "we can make instruments and the players can make their own cockpits like stormworks and hook them up to sensors" (directions 17)

> "no FAA rules this is alaska not a permit sim" (directions 27)

The core loop the design settled on (`docs/vision.md`, `docs/design.md`):

1. You build or change a machine from real parts.
2. It behaves exactly as those parts say.
3. The country tests it.
4. When it fails, it fails "for the reason a real one would, and the game shows you why."
5. You fix it and go back out.

The design's one rule: "A machine is parts joined together, and everything it does is read from its parts and joints." Decided 14: "Machines break only from what was done to them … Nothing fails by chance."

This is the same thing G&G's VISION.md now says ("where engineering meets tough conditions", "build the logic, the structure, the materials and the flight controls"). G&G already has the bush pilot, the Cub, no HUD and first person. What it lacks is the first two steps: a craft made of parts, and flight that comes from those parts.

---

## 2. What happened to Build Lab, and why it matters here

| Fact | Evidence |
|---|---|
| Effort went to the world, not the builder Sean called "the core" | Commit subjects: about 2,400 water, 2,300 render/light/cloud, 1,800 ground/terrain/plants, and 1,800 dev-log or lab-note commits. Against that: 222 editor, 206 engine, 118 career. |
| Direction kept flipping | Editor first (directions 1, 21, 29, 31, 32). Then world alongside (5, 42). Then "World first" (58, 21 Oct). Each flip re-pointed many parallel lanes. |
| Its own engine at native 4K, painterly | `docs/status.md`: "every target view is 30 to 105 ms at native 4K against 16.7". The editor scale trial on 11 Dec timed out after 155 s (`devlog/2026-12-11/t3-boat-fuel-displacement.md`). |
| The fun gate never ran | `docs/fun-gate.md` and `design.md` define player checks 9 to 13. No dev log records them being run. The first paid job ("Jan's groceries", `devlog/posts/2026-10-16-career-first-job.md`) sat on branches. |
| The flight model was half validated, then lost its tests | 12 Oct: stall at 47.1 mph matched the handbook. The take-off took 436 ft against 200 ft, and the spin stopped by itself. On 21 Oct all 3,121 tests were deleted (directions 64, `docs/skipped.md`), the handbook tests included. |
| Process overhead | Lanes, trains, gates, "Sol's review", lab notes for every step. The December commits are mostly slot and sweep scripts. |
| Its own last verdict | 11 Dec: "Judge changes on a single trip. Fit the tank and engine, connect them, launch, drive out, return alongside and step off." |

**Lesson for G&G.** The vision was never the problem. The problems were breadth before one loop played end to end, a custom engine, and a picture target the hardware couldn't meet. G&G already plays end to end, in the browser, at 60 fps, with live edits. Keep that, and grow engineering depth inside the loop Sean is already flying. Don't build a separate editor product or more world first.

---

## 3. Build Lab's systems, mapped to G&G

| Build Lab system | What it was | For G&G |
|---|---|---|
| **Designs and things** (`docs/design.md`) | The editor changes designs. The world holds things, each part copy with its own condition. "Building and repairing are the same act: making a thing match its design." | **Adopt.** It removes the need for a separate repair system, health bars or upgrade stats. |
| **Six primitives**: Part, Joint, Place, Person, Job, Clock, with money over them | Everything else is derived. Cargo, tools, the handbook and the pilot's body are all parts. | **Adopt as the career's data model.** G&G's career branch is empty, so this is the moment. |
| **Part graph, no root** (`docs/part-graph.md`) | Parts with poses. Joints by identity, with loops allowed. Groups are sets. Every edit is a transaction. | **Adapt, small.** A Cub needs about 100 parts, not 10,000. Use a flat part list with `on: {part, port}` mounts. Skip the forest and transaction machinery until a free-build editor exists. |
| **Typed interfaces** (`docs/interfaces.md`) | Kinds: shaft, mount, pipe, wire. Size must match (bolt pattern, bore). Snapping goes by meaning. Joint hardware is generated. | **Adapt.** Ports decide what can be fitted where: an O-360 needs the right mount, and a prop needs a matching flange. No snapping UI yet. |
| **Procedural parts sized by their numbers** | A bore, a span or a wall thickness builds both the model and the physics. | **Adapt narrowly.** Bought parts (tyres, props, engines, radios) come in real catalogue sizes, as Build Lab's handoff also ruled. Make only fabricated items continuous (tank volume, wing extension, cargo pod length). |
| **Aircraft compiled from parts** (`crates/sim/src/air.rs`) | Foils with control surfaces become the wing and tail lifting lines. The prop, the drag areas and the pitot each come from their part. | **Adopt. This is the key system** (recommendation R1). |
| **The air** (`crates/aero`, about 3,000 lines) | ±180° polars from section data. Lifting line with ground effect. QPROP blade-element prop with P-factor and slipstream. Downwash lag. Dryden gusts. Hoerner drag. | **Port to TS** (R2). Its parts are pure functions. |
| **Engine** (`crates/engine-model`, `src/workshop/engine/perf.js`) | Mean-value engine from bore, stroke and compression, calibrated to 151 hp for the O-320. Adds density altitude, carburettor mixture, magnetos, carb heat, priming and flooding. | **Port** (R3). Skip the bore-by-bore engine designer. |
| **Engine voice** (`src/workshop/engine/voice.js`, `sound.js`, `firing.js`) | Synthesized from engine state. Exhaust pulses per cylinder run through pipe waveguides, plus valve tick, knock and intake. | **Port** (R3). G&G's `src/audio.ts` is 46 lines. |
| **Wheels** (`crates/sim/src/wheels.rs`) | Brush tyre against height and surface. Preloaded bungee. Tailwheel that steers to its limit, breaks out to castor, then catches again. Heel brakes that can lock. | **Port into `flight-realism`'s `src/sim/gear.ts`**, which is new and simpler. |
| **Systems runtime** (`docs/systems.md`) | Request, allocate, act at 50 Hz. Power in watts (no volts or fuses). Every signal is a value plus validity. Each actuator declares what it does on lost command and on lost power. | **Adopt the contract** (R3). It keeps fuel, electrics and logic from inventing three different step models. |
| **Tanks as stores** (`crates/sim/src/fuel.rs`) | Fuel per tank feeds mass, CG and inertia. An engine draws from the tank its line reaches. Range ends at the first feed to run dry. | **Adopt** (R3). It is the first CG-from-parts payoff. |
| **Cockpit parts that move** (`docs/flight.md`, "The cockpit moves") | Each gauge or control is a part with `moves: [{about, by, dial: [[value, deg]…]}]`, read from the sim the way the instrument reads it. | **Adopt the data shape.** `control-surfaces`' `src/cockpit/interaction.ts` and `src/gauges.ts` should read dials from data, not code. |
| **Wear and failure by cause** (decided 14; `docs/research/my-summer-car.md` §4) | "Wear that talks": sound, smoke, gauge or lamp before failure. Overload is predicted for named load cases. | **Adopt** (R4). It was never built in Build Lab ("Nothing reads condition yet"). |
| **Handbook, notebook and chart as parts** (`design.md`, "Information without an overlay") | The performance card is printed from the compiled craft. The trouble tree and torque table live in a carried handbook. | **Adopt.** G&G's kneeboard (`src/nav/kneeboard.ts`) is the natural home. This is how "no 2D UI" survives an engineering game. |
| **Career: the old Cub, upgraded** (`docs/cub-career.md`) | A tired PA-18 with steam gauges. Four upgrade paths. Parts are stocked at real places or mail-ordered by route, carried as cargo and fitted in the shed. No unlock tree. | **Adopt** (R5, R6). The catalogue data already exists. |
| **Physical cargo** (`devlog/posts/2026-10-16-career-first-job.md`) | Carton mass at a seat moves CG. Door clearance is checked against the real frame. Straps are joints. | **Adopt the mass and CG part now**, door clearance later. |
| **Soft-body node-beam structure** (`crates/physics`) | BeamNG-style at 2 kHz. It never passed calibration for light members (`design.md`). | **Avoid for now.** Use static load cases for damage (R4). |
| **Free-build editor** (`docs/editor.md`, 1,150 lines) | A CAD-capable editor. Sean's own verdict on it: "pretty dog shit" (directions 1). | **Avoid as a first step.** Start with a first-person hangar that fits and swaps parts (R5). |
| **Player-programmed logic and screens** (`systems.md`) | Lua-like screen programs and node logic on simulated electrics. | **Later.** First the wing leveller as a part (R7). |
| **Painterly art bible** (`docs/style-bible.md`) | Oil-painting targets with Laurence and Bierstadt light. | **Avoid the target.** Sean chose photoreal for G&G. Keep the rules that transfer: nothing faked, physical sun and sky, colour from materials, humid coastal air for the fill (directions 57, 67). |
| **Process**: lanes, trains, lab notes, dev log | Heavy. | **Avoid.** G&G's live loop with crew radio is the better process. |

`vehicle-game` (Godot) adds little. Its idea of a Node-Link-Surface-Port graph is the same as Build Lab's part graph, and it stopped after two days. Its `data/materials/materials.toml` is a clean aircraft-alloy table (2024-T3, 6061-T6, 7075-T6, 4130).

---

## 4. Recommendations, in order

Each item fits G&G as it is: TypeScript and Three.js, pure data, compile functions with no side effects, 120 Hz fixed physics, Vite HMR with state carried in `import.meta.hot.data` (`src/main.ts`), vitest, and no 2D HUD.

### R1. N72AK as a parts document, compiled into what the flight model reads (do first)

**Why first.** The `flight-realism` branch is writing a real 6-DOF model right now, but it hard-codes the plane as `export const airframe = { mass, area: 17.5, span: 10.7, … thrust: 2400 }`. That is a 180 hp plane, not the 150 hp PA-18. Every later system (fitting parts, cargo, fuel burn, damage, upgrades) needs that constant to be computed from parts instead. Changing it now costs one interface. Changing it later costs a rewrite.

**Design.**

```
src/craft/
  catalogue.ts    // part definitions: real numbers, ports, the model builder's name
  n72ak.ts        // the document: [{ id, def, params, on?: {part, port}, side? }]
  compile.ts      // (doc, things) => Compiled; pure; memoised by document revision
  things.ts       // per-instance state: condition, fluids, hours (owned by career/save)
```

```ts
type Compiled = {
  mass: number; cg: V3; inertia: M3            // dry, then + stores + cargo each step
  surfaces: Surface[]                          // planform, section id, controls, strips
  propeller: { blades: Station[]; hub: V3; axis: V3; turning: 1 | -1 }
  engine: EngineSpec                           // O-320 or O-360: bore, stroke, cr, carb…
  tanks: { id: string; at: V3; litres: number; feeds: string }[]
  gear: WheelMount[]                           // tyre (radius, stiffness, grip), bungee, tailwheel
  drags: { at: V3; area: number; cd: number }[]
  dials: Dial[]                                // the cockpit's moves, by part
}
```

- `Plane` takes `Compiled` in its constructor and keeps its dynamic state separate.
- On HMR, or when a part is fitted, recompile and swap `plane.craft = compiled` without resetting position or velocity.
- The existing `tires` swap becomes the first real use: changing the tyre part changes `gear` and `drags`.
- The geometry modules (`src/airframe/*.ts`) take their dimensions from the same document, so moving a part moves the mesh and the physics together. Build Lab's "stretching the Cub" post shows why this matters (`devlog/posts/2026-10-12-flight-cub-editable.md`).

**Check.** A test that compiles N72AK and gets the handbook's empty weight and CG. Build Lab's data has these: 998 lb empty, 1,750 lb gross, and the TCDS 1A2 arms in `crates/buildlab/src/examples/cub.rs`.

### R2. Flight from parts: strip aerodynamics, then the lifting line

- **Step 1: port `crates/aero` piece by piece.** Do `atmosphere`, `polar` (Viterna beyond stall, section data from `docs/research/airfoils/usa35b.dat`), `flap` and `surface`. Then strip theory, where each strip takes its own local air: body velocity plus ω×r plus wind plus prop wash.
  - That alone gives roll damping, adverse yaw and a wing that stalls first, before any propeller model.
  - Strips need a few hundred evaluations per step, which is cheap at 120 Hz.
- **Step 2: add `lifting_line.rs`** (623 lines; Newton solve, warm-started, with ground image) for induced drag, washout and ground-effect float. Then `propeller.rs`, `race.rs`, and the downwash lag at the tail.
- **Weather supplies density.** It already supplies wind (`src/weather/atmosphere.ts`, `windAt`). Add pressure and temperature, so density altitude reaches both the wing and the engine.
- **Handbook checks as tests, red first.** Build Lab's list is in `docs/flight.md`, "The checks":
  - stall flaps up and down
  - ground roll and distance over a 50 ft obstacle
  - best-climb rate
  - cruise at 75%, with the 29-inch tyre penalty
  - static rpm
  - the emergent behaviours: left yaw on the take-off roll, adverse yaw, wing drop, ground-effect float, crosswind ground loop
- **Known traps from Build Lab:**
  - The test autopilot never pulled the stick past 63%, which looked like a missing stall.
  - Full flap broke the lifting-line solve until it was damped.
  - The take-off came out 2× long.
  - It never settled whether the handbook speeds are indicated or calibrated (open question Q6).

### R3. One systems step: engine, fuel, electrics and voice

- **The contract.** Physics at 120 Hz. Systems at 30 to 60 Hz, using Build Lab's request, allocate, act (`docs/systems.md`): sensors, then logic, then demand, then grant, then act. No torque without granted fuel, and no crank without granted watts.
- **Engine.** Port `perf.js` (186 lines) for the mean-value core and `aviation.rs` for the carburettor, mixture, magnetos, carb heat and priming. Then add oil and cylinder-head temperature, so over-temperature becomes a cause (R4).
  - Carb icing comes from G&G's existing dew and humidity, with Build Lab's Magnus formula in `aviation.rs`.
- **Fuel.** Left and right wing tanks as stores (18 US gal each). Wire the fuel valve as a cockpit part. The mass and CG of the stores feed `Compiled` every step.
- **Electrics.** Battery watt-hours, generator by rpm, and the starter's minimum watts. Cold derates the battery by about a third at −18 °C (`docs/systems.md`). A cold morning with a tired battery becomes a real event.
- **Voice.** `voice.js` is a self-contained AudioWorklet with no imports. Port it to TS, feed it rpm, load, firing order and exhaust lengths from `Compiled.engine`, and route it through the existing audio graph. When wear roughens the engine (R4), the pilot hears it here.
- **Cockpit.** Starting the engine from the seat (master, mags, primer, throttle cracked, starter) uses `control-surfaces`' interaction layer. No HUD prompt: the switches are the interface.

### R4. Condition and wear, by cause only

- **State.** `things.ts` holds per-instance `{ condition: 0..1, hours, cause log }` keyed by part id, saved with the career.
- **Causes, each a rule in data:**

  | Cause | What it does |
  |---|---|
  | Over-rev | engine wear |
  | Cylinder-head or oil over-temperature | engine wear |
  | Lean mixture at high power | detonation |
  | Sink rate over the gear's limit | bungee, then gear leg, then prop strike |
  | Ground loop | wingtip damage |
  | Bear contact | fabric tear (`src/wildlife` already exposes contact damage) |
  | Ice | performance loss, from `atmosphere.icing` already in weather |
  | Running dry | engine stops |
  | Cold start without preheat | wear |

- **Effects go through `Compiled`.** A torn fabric bay adds drag to its strip and costs lift. A worn engine loses compression, so its mean-value power drops and its voice roughens. A weak bungee has less preload. Damage changes the numbers the physics already reads, so it needs no special-case code.
- **Symptoms before failure:** sound (voice), oil-pressure needle, vibration in the head bob (G&G already rides g-forces), oil on the windscreen. Failure only when the cause persists.
- **Damage from load cases, not soft body.** At touchdown, compare sink rate and side load to the gear part's rated limits. In flight, compare load factor to the airframe's rated limit (the PA-18's from its TCDS). This is the static load-case step from Build Lab's "Physics, in two steps". Soft body is not needed.

### R5. A first-person hangar: fit, swap, inspect

- **The shed is a place in the world, not a mode** (Build Lab directions 24: "a garage or hangar is a structure with a bench where the editor opens").
- **Inspecting.** Walk to a part and look at it. Its name and state show on a physical tag or the handbook page, never a screen overlay. Hands and tools come later (MSC's "hands-on assembly on a dial").
- **Fitting.** Pick up an owned part (a crate from the bench), carry it to a compatible port, hold to fit. It takes clock time and hardware money. Removing works the same way. Each change recompiles R1 and is felt on the next take-off.
- **First swaps, using the `docs/research/cub-upgrades.md` numbers:**
  - tyres: 29-inch Bushwheels or 8.00-6, already in G&G
  - prop: climb or cruise
  - engine: O-320 overhaul or O-360
  - vortex generators
  - battery: lead-acid or lithium
  - radio and GPS: G&G's GPS becomes a fitted part
  - big tanks, cargo pod
- **Printed handbook.** The craft's performance card (take-off by weight and temperature, stall, range) is printed from `Compiled` when you leave the shed. It goes on the kneeboard as the pre-flight readout, and it is the only "stat screen".

### R6. Cargo and the supply loop

- **Cargo is parts with mass and a place.** A carton on the rear seat or a load in the baggage bay moves the CG. A strut-mounted load adds drag.
- **Jobs ask for a change in the world** (design.md: "a change someone wants … and how you can tell it's done"). Jan's groceries is a ready-made first job design.
- **Parts come by route.** They are stocked at places, or ordered and delivered by mail plane, ferry or barge (`cub-career.md`, "Getting them"). That gives the career branch its spine: capacity drives progress (decided 8, "Small starters").

### R7. Later, in this order

1. The wing leveller or autopilot as a fitted part, wired from a sensor through logic to a servo. That lets the current rate-hold feel survive as hardware instead of a fake (Q3).
2. Wheel-skis and floats as gear parts, with water as a surface. G&G already has a river.
3. Pitot and static as ports, so icing or a mud dauber in the pitot is a real failure.
4. Player logic.
5. Boats.

---

## 5. Code and data worth porting

| What | Path | Size | Use |
|---|---|---|---|
| Air: atmosphere, polar, flap, surface, lifting line, prop, slipstream, Dryden wind, Hoerner drag, pitot | `crates/aero/src/*.rs` | 2,992 lines | R2, port to TS file by file |
| Aerofoil coordinates (USA 35B, Clark Y, NACA 4412/23012/64A010…) | `docs/research/airfoils/*.dat` | 8 files | R2 polars |
| Aircraft compiled from parts: which foil is the wing, linkage directions, drag sizing | `crates/sim/src/air.rs` | 534 | R1 and R2 reference |
| Wheels: brush tyre, bungee, tailwheel breakout, surface grip table, soil | `crates/sim/src/wheels.rs`, `soil.rs` | 440+ | Merge into `flight-realism`'s `src/sim/gear.ts` |
| Mean-value engine (JS, ready to port) | `src/workshop/engine/perf.js` | 186 | R3 |
| Aero-engine layer: carb, mixture, magnetos, carb heat, humidity | `crates/engine-model/src/aviation.rs` | 411 | R3 |
| Engine voice: AudioWorklet, no imports, firing order | `src/workshop/engine/voice.js`, `sound.js`, `firing.js` | 1,303 | R3 audio |
| PA-18 charging circuit: Delco-Remy 20 A, R33 battery | `crates/sim/src/electrics.rs` | 191 | R3 (convert to watts per systems.md) |
| Tanks feeding machinery, mass and CG | `crates/sim/src/fuel.rs` | 244 | R3 |
| Full PA-18 part list: 98 parts including frame tubes, gauges with `moves` dials, stick and pedal travel | `crates/buildlab/tests/saved/v14/super-cub.json` | 619 KB | R1 document; dial tables for `src/gauges.ts` |
| PA-18 reference numbers: TCDS 1A2 arms, frame weights, firewall and cowl dims, O-320 bore 130.2, stroke 98.4, cr 7.0 | `crates/buildlab/src/examples/cub.rs`, `cub/`, `cub_*.rs` | about 2k | R1 mass and CG |
| Upgrade catalogue: products, mass, price, labour hours, shipping size | `docs/research/cub-upgrades.md` | long | R5 and R6 data |
| Flight program and handbook checks | `docs/flight.md` | 349 | R2 test list |
| Game design: six things, stakes, information without an overlay, moments | `docs/design.md` | 436 | Career design |
| MSC study: five to add, three to avoid | `docs/research/my-summer-car.md` §4 | n/a | R4 and R5 |
| Cold starts, starters, preheat | `docs/research/accessories.md` | 192 | R3 and R4 |
| Air and ground physics research (X-Plane strips, tyres on soft ground) | `docs/research/physics-air.md`, `physics-ground.md` | 301 | R2 |
| Structural materials with PBR finishes | `src/materials.js`; `vehicle-game/data/materials/materials.toml` | small | Part materials |

Port by hand to TS rather than compiling Rust to WASM. The pieces are small and pure, and TS keeps HMR, the live loop and vitest working. Build Lab's comments cite a source for every constant, so keep them.

---

## 6. Questions only Sean can answer

1. **How deep does "engineering" go first?** Option one: fit and swap real catalogue parts on the Cub in a first-person hangar (MSC plus KSP). Option two: a free build-anything editor (Stormworks). *Recommend fit and swap first.* It reuses the loop he's playing. Build Lab's editor-first attempt never reached a played loop.
2. **Is the Cub the only craft for now?** Build Lab built the boat and the plane together (decided 4), and that split the effort. *Recommend the Cub alone* until the loop is fun.
3. **Realism versus today's feel.** Build Lab chose "full simulation, no assists". Sean called G&G's attitude-hold stick "a lot better". A parts-derived model won't hold attitude by itself. *Recommend* the honest model, with an optional wing leveller as a fitted part (R7). That keeps the feel without faking the plane.
4. **Failures only from cause, never random?** Build Lab decided yes. *Recommend yes.*
5. **Stakes after a crash or a bad landing.** Options: the wreck stays where it is and recovering it is a job, a repair bill, or a reset. And is death a per-game setting, as Build Lab decided?
6. **Handbook airspeeds:** are they indicated or calibrated? This decides whether the full-flap stall check passes. Build Lab left it open.
7. **Hands-on level in the hangar:** hold to fit at a part, or turn each fastener with a tool (MSC)? Build Lab put this on a dial, default "guided".
8. **The world:** stay with G&G's fictional 1997 valley, or move toward Build Lab's real Prince William Sound composite (Cordova and CKU)? The career data (places, routes, stock) depends on the answer.
