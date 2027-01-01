# Flight dynamics: N72AK from its parts

N72AK is a PA-18-150: Lycoming O-320 (150 hp at 2,700 rpm), Sensenich 74DM6-0-56 propeller, 36 US gal in two wing tanks, 1,750 lb gross. The systems track models the same engine (`src/systems/engine.ts`).

## Where it lives

| File | What it holds |
|---|---|
| `src/sim/parts/n72ak.ts` | The parts list: every mass item with its station, the wing, tail and fin, fuselage and drag areas, propeller blades, engine constants, tanks, load stations, CG limits, pitot error, gear geometry. Each number cites its source or says "judgement". |
| `src/sim/parts/compile.ts` | Compiles the parts into strips, drag areas, propeller annuli, the engine and tanks; `massProperties(craft, load)` gives mass, CG and inertia. |
| `src/sim/polar.ts` | Section polars over ±180° with plain flaps (ported from Build Lab's `polar.rs` and `flap.rs`). |
| `src/sim/aero.ts` | Strip theory: each strip reads its own air (body motion, rotation, sideslip, slipstream and swirl, downwash at the tail, induced angle, ground effect, fuselage sidewash). |
| `src/sim/propeller.ts` | Blade-element propeller at four places round the disc: thrust, torque, P-factor, slipstream. |
| `src/sim/engine.ts` | The flight model's own O-320, used when the systems don't supply power. |
| `src/flight.ts` | `Plane`: integrates the forces, runs the gear, takes the inputs. |

Stations are TCDS arms in inches aft of the wing's leading edge. The straight leading edge is 0.6108 m forward of the model origin. The main axles are at +2 in and the tail axle at +200 in. The axle waterlines (−45 and −16.5 in) are estimates. The lower tangent to the tyres gives the parked pitch and height. On 29 × 13 in tundra tyres the pitch is 11.49°. On 22 × 8 in standard tyres it is 10.48°. The mesh and the contact solver use the same dimensions.

## Inputs

- `plane.setLoad({ pilot, passenger, baggage, fuel: [left, right], oil, cargo })`: kg, litres per tank, quarts. Cargo items carry their own station. Mass, CG and inertia follow at once.
- `plane.weather = { wind, temperature, pressure, ice, surfaceIce }`: all optional. `main.ts` feeds the weather's wind, temperature and airframe ice each tick.
- `Controls.engine` and `Controls.rpm` from the systems: with `rpm`, the propeller turns at that speed. `Controls.mixture` and `Controls.carbHeat` drive the built-in engine.
- `plane.balance` reports weight, CG arm and the TCDS limits. `plane.indicated` is what the airspeed needle shows.

## Ice on the airframe

The wing root, left tip, right tip and tail collect ice independently from the local cloud, fog and liquid precipitation. Dry flakes can collect on the glass. The pitot samples its own position below the left wing and uses its own heater. A roof can shelter part of the airplane. Cold dry air preserves the existing loads and warmer air melts them.

Each wing strip interpolates the load from the root to its own tip. The fin and stabilizer share the tail sample. These loads change the existing section lift and drag curves, so unequal icing can cause one side to buffet and stall first. The model uses dimensionless loads and an estimated rime profile for the visible edges. It does not solve droplet trajectories or model separate glaze and rime aerodynamics.

The four loads travel in `surfaceIce`. A single `ice` value still works on its own and seeds all four loads for older saves. Saves also carry cloud drift so resuming at the edge of a moving cloud preserves the exposure.

## Gusts across the airplane

At each 120 Hz step, the weather provides wind at the airplane reference point. `Plane.sampleWind` also samples the same instant at the propeller hub, wing root, both tips and horizontal tail. It rotates the differences into forward, up and right components. Each half wing interpolates separately from root to tip. The tail and fin share the tail sample. The hub sample feeds the propeller model. The fuselage, small drag items and instruments keep the reference wind. A constant wind gives exactly the same motion as a single vector.

The local air changes each strip’s angle of attack and lift before forces are summed. Near peak lift the fabric drums on that side. The controller uses the stronger side’s area-weighted signal. The stall horn still follows the worst strip. Drumming starts 0.04 rad before the section peak and reaches full strength 0.08 rad beyond it, with reduced response at low dynamic pressure. The cue levels are design choices. They add no forces or programmed wing drop.

Wind over a ridge follows the surveyed surface, including the tops of lakes and the sea. The slope 90 m either side of the aircraft has more influence near the ground. Higher up, the 220 m samples dominate. Air rises before the crest and sinks behind it. Two more samples 440 and 880 m upwind give a weaker second rise and fall in stronger winds. In steady weather these bands stay fixed to the ridge. Gusts continue to move through them.

Wind can speed up by up to 24% over a crest. On an oblique climb, the difference in height between the shoulders turns the wind toward lower ground. A rise of 12 to 100 m upwind progressively reduces mean wind by up to 48% at the surface. Shelter fades out by 1.5 times the rise above local ground. The same estimate feeds station reports and the air at the wings, windsocks and chimneys. The sock lags gusts and chimney smoke follows the last 15 seconds of wind.

Close to the ground, a line of trees can shelter one end of a strip or one wing before the other. On a 20 m grid the model estimates the height of the wood from the same slope, bank, clearing and habitat rules used to place trees. A dense lowland stand represents up to 18 m of obstruction. Four samples, here and 30, 70 and 120 m upwind, slow the mean flow and broad gusts by up to 54%. The difference between the woods 30 m ahead and behind turns the flow up into a stand and down as it leaves. Existing gusts create extra turbulence around the canopy and downwind edge. The forest effect fades out by 72 m above ground. Nearby plants sample the same mean wind, gust reduction and turbulence at 4 m.

The profile and its distances are gameplay estimates. They do not resolve atmospheric stability, wave breaking or flow separation. The wave has a fixed length, and vertical motion fades out over the last 17 m above the surface. Forest shelter follows surveyed stands. Felling an individual tree leaves that estimate unchanged.

In the live world, the same air samples include fair-weather thermals. Rising cores have a wider ring of descending air. The ideal radial profile has zero net vertical flow across a level section. Local terrain and cloud cutoffs can change that balance. The columns widen and lean downwind as they climb. Their strength depends on sun angle, a sampled skyline, canopy, temperature, recent rain, snow cover and passing cloud shadows. The model fades out by cloud base, 1,450 m above ground or 12 m/s of wind. These limits and the heating rates are gameplay estimates. Standalone flight tests without a sky clock retain their prescribed air.

Mist can collect in hollows on damp, calm nights and mornings. The aircraft and current station observations sample the same local bank for visibility. The aircraft also samples its suspended water. The view integrates that air over distance, so a pilot above a bank can see a clear horizon while losing sight of the strip below. The local estimate samples sixteen survey points around the observer. The renderer uses filtered terrain over a similar area, so edges can differ. Forecasts exclude current moisture pooling.

The samples are stored with the flight inputs for exact replay within a matching JavaScript runtime and terrain state. This is a sparse approximation of a prescribed wind field. It can miss an eddy between stations. It does not solve the air around the aircraft or leave a wake behind it. The tests in `tests/airflow.test.ts` check direction, symmetry, separation, recovery and a rain encounter. They do not establish the real Cub’s gust response.

### Ground effect

Each half wing and the stabiliser have their own height above the land, water or ice. The sample point is the area-weighted average of that group’s quarter-chord positions. Pitch, bank and the ground slope all matter. Above 12 m of clearance the whole plane uses the centre survey. Below 4 m each group uses the detailed surface directly beneath it. The blend in between keeps late terrain tiles from changing the airborne approach. Contacts still require the same detailed ground for a matched test.

The wings use the rectangular approximation in [Phillips and Hunsaker, 2013](https://doi.org/10.2514/1.C032152), equations 13, 16 and 17. Each side uses the full span and its own previous lift coefficient. The induced drag ratio at fixed lift scales the induced angle. The resulting local angle of attack goes through the same section polar, including stall. The simpler image approximation still applies to the downwash reaching the tail from each wing and to the stabiliser’s own induced angle.

This is an approximation for a twisted, flapped wing over uneven terrain. The two sides still share a full-span aspect ratio. We hold the wing fit below 0.1 span to avoid extrapolating the high-lift correction into a wing strike. The remaining change fades away between two and three spans. `tests/ground-effect.test.ts` checks the force and roll response.

### Ground and water contact

Rolling resistance and the drag of a rut act at the axle of a freely turning wheel. Braking and chocks act at the contact patch. The tyre solver uses their force-weighted lever arm. Applying all rolling resistance at the ground added enough forward pitching moment to flip a standard-tyre Cub during a stop. An inverted wreck on a runway no longer counts as an arrival.

Each float also feels friction from the spray sheet ahead of the immersed part of the hull. The estimate uses the velocity through the water at the step, wetted width and deadrise. It fades in with planing and uses the hull’s existing friction coefficient. The spray angle follows the [US Naval Academy spray notes](https://www.usna.edu/NAOE/_files/documents/Courses/EN486/07_-_Spray.pdf#page=2). The area estimate follows [Ombor, 2023, equations 6.40 to 6.44](https://dspace.ncl.ac.uk/jspui/bitstream/10443/6199/1/Ombor%20P%20G%202023.pdf#page=175). Treating a tapered float as a V hull at one station is an approximation.

Each float leaves its own wake. The renderer reads the immersed section nearest the step, preferring the forebody. Local flow, wetted width, speed through the water and entry speed drive the spray. The water surface carries the two tracks downstream for up to four seconds. A skip breaks that float’s track, so the other float can stay in contact through a bank. The foam and ripples are visual estimates and add no second force to the airframe.

## Handbook checks

`tests/handbook.test.ts` compares the game with the [PA-18 owner’s handbook](https://alaskafloatratings.com/wp-content/uploads/2021/12/Piper-Super-Cub-PA-18-owners-manual.pdf#page=4) at 1,750 lb in standard sea-level air on the 8.00-4 tyres.

| Figure | Handbook | Model | Check |
|---|---|---|---|
| Stall, flaps up (mph IAS) | 47 | 47.1 | fitted (pitot error) |
| Stall, full flap (mph IAS) | 43 | 43.5 | ±2 mph |
| Static rpm (TCDS) | 2,350–2,450 | 2,395 | fitted (blade chord) |
| Climb at 75 mph (ft/min) | 960 | 1,015 | ±10 % |
| Cruise at 75 % power (mph) | 115 | 110.9 at 2,390 rpm | ±5 % |
| Top speed (mph) | 130 | 122.4 | ±7 % |
| Glide | 70 mph best | 9.1 best at 60 mph, 8.8 at 70 | ratio 8 to 11 |
| Take-off roll (ft) | 200 | 329 | known gap |
| Over 50 ft (ft) | 500 | 666 | known gap |
| Landing roll (ft) | 350 | 292 | ±30 % |

Two figures are fitted, and each is marked in the parts list. The pitot position error is sized to the flaps-up stall, so the full-flap stall is the independent check. The blade chord is widened 27 % to give the static rpm. The cruise rpm then falls out unfitted.

**Take-off gap.** The test pilot on gravel selects full flaps at 33 mph indicated and aims for 45 mph in the climb. The Cub reaches 43 mph true in 207 ft, leaves the ground for the last time at 48.4 mph indicated and crosses 50 ft at 51.8 mph indicated. A brief skip no longer ends the ground roll. With this same pilot, the previous model (`9b8bd4e5`) took 361 ft to leave the ground and 674 ft to clear 50 ft. The remaining differences from the handbook are substantial.

**Landing.** Starting the round-out with 4 m left at a descent rate of 3.7 m/s left the test pilot holding full elevator into touchdown. The pilot now starts with two seconds of descent left, then holds off while slowing. The first contact is at 43.9 mph indicated, 10.6° pitch and 1.08 m/s sink. With this technique the previous model stopped in 299 ft. These scripted control changes only apply to the tests.

## Behaviour checks

`tests/behaviour.test.ts`:

- **Forward slip:** full rudder with opposite aileron holds the track with the nose 19° off it and 23° of bank. It sinks 923 ft/min against 611 straight.
- **Crosswind take-off (10 kt from the left):** the test pilot doubles the heading correction on the ground as the wing unloads the wheels. With rudder and into-wind aileron the worst heading error is 5.7°. Without rudder it reaches 35°.
- **Spin entry and recovery:** at the stall with full rudder the wing drops, it rolls to 75° and yaws 21°/s. Opposite rudder with the stick forward stops it in 2.1 s and 24° of turn. It loses 297 ft.
- **Aft CG:** at the aft limit (+19.9 in) there is less trim between 80 and 55 mph than at the forward end (+14.2 in), and three times the angle of attack for the same pull.

The spin is an incipient spin. With pro-spin controls held, it turns into a spiral dive rather than a steady spin.

## Feel

- **Stick:** a light expo (0.7x + 0.3x³), plus a force feel. A gamepad stick stands for the pilot's pull, so the same pull moves the elevator less as speed rises. The pitch response per stick stays within about 10 % of the old model at 55, 75 and 95 kt. There is no attitude hold: the airplane's own stability returns it toward its trimmed speed.
- **Trim:** the stabilizer jackscrew (TCDS: 2½° up, 4° down). Trimmed hands-off at 60 % throttle: full nose-down gives about 104 kt, neutral about 69 kt, 0.6 nose-up about 50 kt.
- **Rudder:** the Cub has adverse yaw and weak weathervane stability. `plane.coordinate` (on by default) moves the pedals to centre the ball while the pilot's feet are off them in the air, like a sim's auto-rudder. Pressing a rudder key or bumper takes over.
- **Brakes:** heel brakes of about 250 N m at the axle. This estimate and the 0.6 gravel grip limit for the mains keep a full-back-stick stop controllable with the smaller rolling radii. They hold a run-up, not a full-power static run. They are weaker on the big tundra tyres, so a braked-wheel pivot needs more room. Braking hard with the tail up can put the airplane on its nose. Brake after the tail is down.
- **Tyre grip:** each tyre has one grip limit, shared between braking and cornering. Side grip peaks at about 8° of slip on the mains and 3° on the tailwheel, then falls to 0.8 of the peak as the tyre slides (`sideGrip` in `src/sim/gear.ts`, judgement). A hard swerve at 35 kt with the pedals centred becomes a full ground loop. Quick rudder still catches it (`tests/tyres.test.ts`).
- **Parked:** with nobody aboard the airplane keeps standing in the wind. It skips its steps only when it is still, the engine is stopped and the wind is under 3 m/s, so calm air leaves its pose bit-identical. Chocks lock a main wheel up to the ground's grip. Three rope tie-downs pull like nylon, and their stakes draw at 4,500 N (`src/sim/mooring.ts`). Tied, it rides out 25 m/s on the beam. At 35 m/s the stakes pull (`tests/parked.test.ts`). At idle it holds on level gravel. At 900 rpm it rolls away unless chocked.

### Checking a developer tape

In the development build, call `await __gg.tape.start()`, fly, then save the JSON from `__gg.tape.stop()`. Use a tape recorded by a trusted local build. Run `CHROME=/path/to/chrome node tools/replay-browser.mjs path/to/tape.json` with the same browser version. It reports the first mismatch or confirms every physics step. The command starts a temporary loopback server and closes it afterward.

The Node test with `GG_TAPE` compares every digit, too. Different JavaScript engines can return different last bits for the same `Math.atan2` or `Math.exp` arguments. Use the recording engine to investigate before attributing a mismatch to the airplane.
