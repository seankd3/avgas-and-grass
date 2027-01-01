# What makes a bush flight worth repeating?

A pilot should be able to read the valley on the way in, feel why a landing is going wrong, go around, and use that knowledge on the second pass. The same wind, load and equipment should matter on the way home. Keep this a free 1997 Alaska sandbox. Optional work gives a reason to go somewhere without forcing the trip.

## Coverage in this build

| Area | What runs here | What still needs proof or work |
|---|---|---|
| Flight model | [Strip forces and propeller](../src/sim/aero.ts), distinct wind across the airplane, wing buffet and controller feedback | Compare against measured gust encounters. Close the known [takeoff distance gap](FLIGHT-DYNAMICS.md). |
| Local weather | [Moving fronts](../src/weather/fronts.ts), [ridge flow, cloud turbulence and ice](../src/weather/atmosphere.ts), [strip wind and forecast reversal](../src/career/reports.ts) | Show that a pilot can read the same approaching gust on the ground and feel it in the air. A station report gives mean wind. |
| Ground handling | [Floats](../tests/floats.test.ts), [skis](../tests/skis.test.ts), [soft surfaces](../tests/soft.test.ts), [mooring](../tests/parked.test.ts) | Compare measured landing distances for different surfaces, temperatures and loads. |
| Cockpit and systems | [Electrical, engine, fuel and icing](../src/systems/index.ts), [GPS](../src/nav/gps.ts), [chart](../src/nav/chart.ts) | A complete controller-only flight from cold start through a diversion, including weather requests. |
| Consequences | [Wear](../src/systems/wear.test.ts), [maintenance](../src/career/test/maintenance.test.ts), [survival on foot](../src/player/survival.ts), [optional freight](CAREER.md) | Demonstrate one continuous trip with field repair, weather delay and a save in the middle. |
| Building | [Workshop and field trials](WORKSHOP.md) | Validate custom builds to the same standard as N72AK. The changes here apply to the Cub. |
| Training | [Disposable practice flights, airborne checkpoints, timed comparisons, landing log and JSON export](../src/record/practice.ts) | Compare live pilot technique and measured landing distances. The trace holds up to 1,200 samples and a separate touchdown summary. |
| Navigation | [Direct leg estimates](../src/nav/leg.ts), [beacon exercise](../src/nav/search.ts), controller weather, freight and GPS diversion menus | Check real controller workload, radio masking, minimum visibility and fuel planning across the valley. The search is local and does not dispatch rescue traffic. |
| Platform | [Browser controls](../README.md) and [calibration for six raw flight axes](../src/ui/flightAxes.ts) | Independently validate VR, hardware panels, network play, ATC and external integrations before counting any as supported. |

## Reference survey

These are documented features, not comparative flight tests. The right column sets a target for this game. It does not claim the other simulator lacks it. Deadstick is a preview. The Comanche and Air Manager are add-ons.

| Reference | Strength to study | Test for Avgas and Grass |
|---|---|---|
| [Microsoft Flight Simulator 2024](https://www.flightsimulator.com/microsoft-flight-simulator-2024/) | Aircraft variety, global scenery, work and progression | Follow one tagged crate from a village porch through loading, a diversion and final delivery. Its position affects balance and the condition affects pay. |
| [X-Plane](https://www.x-plane.com/desktop/how-x-plane-works/) | Forces computed on individual aircraft elements | Fly the same eddy both ways. Check the sign and magnitude of the roll against measured air and a real aircraft reference. |
| [Condor 3](https://www.condorsoaring.com/v3whats-new/) | Mountain thermals, turbulence, weather zones, shared instruction | With the engine idle, compare sink over the lee and windward slopes of the same ridge, then swap wind direction. |
| [A2A Accu-Sim Comanche](https://a2asimulations.com/product/accu-sim-comanche-msfs/) | Aircraft ownership, inspection and mechanical condition | A cold start, a rough arrival and an overnight freeze leave different clues. Diagnose and repair faults using the tools aboard. |
| [Deadstick](https://store.steampowered.com/app/771800/Deadstick_Bush_Pilot_Simulator/) | Remote freight and hands-on bush flying | Scout, stake and equip an unimproved strip. Return after thaw and find whether the same load can get out. |
| [Aerofly FS](https://www.aerofly.com/features/overview/) | Replay, resuming from a selected moment, head tracking and VR | Refly the final minute with identical gusts and a different flap setting, without duplicating cargo or overwriting a save. |
| [DCS World](https://www.digitalcombatsimulator.com/en/downloads/world/) | Mission planning, network play and extensibility | Let two pilots plan separate legs of a resupply run with the same evolving weather and shared fuel caches. |
| [IL-2 Great Battles](https://il2sturmovik.com/) | Multi-crew aircraft and AI flying under physical constraints | A second pilot can navigate and work the radio. Local traffic must reject a strip it cannot use at its actual weight. |
| [Falcon BMS](https://www.falcon-bms.com/features) | A world that acts while the player flies | A closed pass changes freight, prices and local traffic even when the pilot takes no job. Keep changes legible in the office. |
| [Nuclear Option](https://store.steampowered.com/app/2168680/Nuclear_Option) | Dynamic events and localized damage | A bent left strut affects the left side in flight and on landing. Carry its condition into the workshop. |
| [VTOL VR](https://store.steampowered.com/app/667970/VTOL_VR/) | Hands on cockpit controls | With the gamepad alone, trim, change tanks and operate heat in turbulence without losing control or opening a menu. |
| [Infinite Flight](https://infiniteflight.com/features) | Connected flight planning, ATC and external displays | Make position reports and exchange a pass observation over the radio. Give a solo pilot useful traffic information too. |
| [FlightGear](https://www.flightgear.org/about/features/) | Open aircraft ecosystem and multiplayer interoperability | Export one portable test flight with units, configuration, weather and a versioned record of the flight model. |
| [Flyout](https://store.steampowered.com/app/777390/Flyout) | Airframe and engine design | Change the built wing, then measure its effect on stall, roll and takeoff with the same fuel and cargo. |
| [Prepar3D SimDirector](https://www.prepar3d.com/SDKv2/LearningCenter/getting_started/mission_creation/simdirector_overview.html) | Repeatable scenarios and instructor feedback | Reproduce an approach a pilot struggled with and isolate the first change in technique that affected touchdown. |
| [Helicopter Simulator: Search and Rescue](https://store.steampowered.com/app/266290/Helicopter_Simulator_2014_Search_and_Rescue/) | Search, fire and communications failures | Offer a voluntary downed-airplane search with a last known position, weather, daylight and a real fuel limit. |
| [Take On Helicopters](https://store.steampowered.com/app/65730/Take_On_Helicopters/) | Specialized civilian operations | Test whether a floatplane can retrieve supplies from a drifting boat and reach shore with the new weight. |
| [Air Manager](https://siminnovations.com/air-manager/) | Connected instrument panels | Unplug a physical instrument, reconnect it in flight and verify it reads the same failed or healthy system as the cockpit. |
| [RealFlight Trainer](https://store.steampowered.com/app/1314820/) | Practicing with physical controls | Calibrate a new controller and try a first circuit. Check that full travel and fine corrections near neutral both work. |
| [Glider Sim Lite](https://store.steampowered.com/app/4513700/Glider_Sim_Lite__Soaring_Simulator/) | Free flight, customizable weather and VR | Fly a familiar valley in changing weather and choose a landing site by sight from either seat without screen markers. |

## How to judge progress

1. **Approach**. Read the field weather, choose an end, then fly through spatially varying air. A localized gust should change the actual forces before it affects the sound and controls. Exercise both headings, a bank, a reloaded flight, and the uniform-wind control case. See [flight dynamics](FLIGHT-DYNAMICS.md).
2. **Practice**. Replay the same approach from before the gust. Record runway distance used, lateral error, touchdown speed, load on each wheel and remaining fuel. Keep practice separate from the owner's persistent airplane. The player can resume from an airborne checkpoint. The [exact flight tape](../src/record/tape.ts) remains a separate developer tool for finding changes at a single physics step.
3. **Field work**. Repeat in a loaded airplane on gravel, snow, skis and floats. Follow fuel, damaged parts, carried tools and cargo through diversion, rest, repair, reload and departure. Confirm each consequence exactly once.
4. **Shared valley**. Test radio range over a ridge, traffic separation, shared repairs and reconnecting halfway through a transfer. Networking, multiplayer crew and VR are separate engineering projects.

For a claim of superiority, run matched flights against the relevant reference with the same aircraft configuration, weather, control device and display budget where possible. Use handbook data for performance and blind pilot evaluations for controllability and cue recognition. Report failed approaches and frame-time spikes as well as averages. Never trade away the existing still-air tests, native resolution, or the ability to ignore jobs.
