# Career and missions

You run Spruce Creek Air Service with one Super Cub, N72AK, starting Monday 8 September 1997: moose season, the first hard freeze coming, and real darkness at night again. Routine paid work keeps the lights on. Radio calls for rescues and emergencies are the high points. Everything shows up in the world. There is no HUD.

## The loop

1. **Morning at the office.** At 06:00 a new set of work orders is pinned to the corkboard on the office porch (`src/career/office.ts`). Each slip is a carbon-copy work order: customer, route, load and weights, trips needed, deadline, weather minimums, pay and handwritten notes. Look at a slip and press **E** (on foot) or **B** (Xbox) to take it. You can carry up to three jobs.
2. **Load.** The freight waits on the pad in front of the office, or at the origin strip, with a shipping tag on each item. With the airplane close, use an item to put it aboard. Passengers follow you to the airplane, and using the door boards them. The rear seat takes one passenger. Fuel cans and passengers never fly together. Bulk is limited by cabin volume, and the kneeboard's load sheet shows gross weight and CG in pencil. If you overload, it is marked HEAVY or CG!.
3. **Fly.** The kneeboard on your right thigh lists each job with a mark per item: `[ ]` waiting, `[/]` aboard, `[X]` delivered. Dispatch, other traffic and the people you're working for talk on the radio.
4. **Land and get out.** At the destination, use the airplane's door to unload. Anything set down within 80 m of the destination strip counts as delivered. When the last item is delivered, the job pays into the ledger and goes into the history that drives reputation.
5. **Evening.** The counter on the porch has the logbook (flights, hours, landings, saves), the ledger, and a cash box holding banded stacks of bills. Hank's squawk sheet on the board lists the airplane's condition and the work due. Sign it to have the top item fixed, which costs money and time. The parts catalog sells upgrades. Once you own the floats, look at a wheel at Spruce Creek and change tires until they go on: Hank tows the airplane to the nearest salt water. Do the same at a float, near the strip or that water, to get the wheels back. Skis go on and come off the same way, right there at Spruce Creek: Hank gives you a pair when the season turns, or sells them earlier. They have no brakes, they grind on bare gravel, and they freeze down when she stands in the cold. Work the stick and pedals with a burst of power, or walk up to one and rock her loose. It costs nothing. The RETURNS tray hands back a job you haven't loaded, at a reputation cost. The BACK AT 6 sign on the door means you turn in and sleep until morning or until the radio wakes you.

## Routine work (`src/career/missions.ts`)

Generated each day from the career seed, so the same career always sees the same board. Each template picks destinations from the world's strips by type (`village`, `mine`, `lodge`, `camp`, `bar`, `strip`, `town`, `outpost`, `homestead`, `beach`, `glacier`, `mountain`). `places.ts` holds the one table from the world's own words to these. A world without the right kind of place doesn't offer the job.

| Job | Customer | Load | Notes |
| --- | --- | --- | --- |
| Bypass mail & parcels / outbound mail | U.S. Mail | 2–5 sacks, 9–23 kg | same-day 17:00 |
| Store freight | Tanana Valley Trading | groceries, eggs (fragile) | 1–2 days |
| Mining camp resupply | Caribou Bench Placer | parts crate, groceries, propane | sometimes urgent |
| Moose hunter drop-off | Haskins Guide Service | hunter, duffel, rifle | books the pickup 3–6 days later, maybe with moose meat |
| Silver salmon fisherman | Kettle River Lodge | angler, rods, cooler | pickup 1–2 days later |
| Fuel cache | Caribou Bench Placer | 4–8 five-gallon avgas cans | hazmat |
| Clinic supplies | Public Health Nursing | vaccine cooler, pharmacy | needs standing 30 |
| Cabin outfit | private | lumber, barrel stove, roofing tin | to the shortest, roughest strip, several trips |
| Moose meat haul | Haskins Guide Service | four quarters, 48–58 kg | backhaul to base, two trips |

**Pricing** (`economy.ts`): a charter by the hour, both ways, at 1997 Cub rates, with a half-hour minimum, plus a small charge for each trip and each kilogram handled. Short or rough strips, urgency, bad weather and your standing raise it. Distances are figured at `worldScale` (`scale.ts`), the same number radio range is divided by. On today's map that is about $97 for a 2 km hop, $150 for a 15 km job and $1,450 for a light 180 km run. The dollar figures are estimates; the comment beside `rates` says what they lean on. Late delivery loses value until the customer gives up. Damage reduces pay. Urgent jobs fail at the deadline.

**Costs:** avgas by the liter, burned over the real distance flown, at a price that depends on where you buy it ($1.05 at base, about $1.48 in a village, $1.72 at a lodge, none at a mine or gravel bar; 15% off where a place trusts you), hangar rent nightly, Marge's wages and the bank's hangar note on Mondays, interest on a negative balance, repairs, a 100-hour inspection and the engine overhaul at TBO. A wreck costs $3,800, once: Hank hauls it home and rebuilds it for that. There is no insurance.

**Checking the balance:** `npm run season -- 12 90` plays twelve careers of ninety days with a careful, a learning and a careless pilot (`season.ts`) and prints what each earned and spent. `test/season.test.ts` keeps a short version.

## Weather decisions

In the cockpit with bus power, select a strip or Needle Pass with **N** on the GPS. Press **J** for Flight Service. The report gives local time, wind from in degrees and knots, visibility in meters, ceiling above the field in feet, precipitation, temperature, altimeter setting and a one-hour outlook. The Gulf, divide and valley fronts move with career time, including time spent asleep. The same seed and clock restore the same weather. Story storms and freezes also save their start and end times.

For ordinary freight, select the **job destination** on the GPS and stop at a strip. If several orders go there, dispatch handles the first eligible one on the kneeboard per call. The destination or a pass within 3.5 km of the direct route must be below the slip minima, in heavy precipitation or deteriorating.

- **Shift + J** at origin requests a hold. At an alternate after flying the load it declares a diversion. Either grants one two-hour extension per order. Freight stays where you put it.
- **Shift + U** back at origin after flying freight returns the intact load, aboard or unloaded. All undelivered items must be present. The customer pays the delivered share subject to lateness. You keep your standing and cover the fuel, hours and time.
- The RETURNS tray still abandons work at a reputation cost. The ledger and office notes record the difference. Passenger work, ordered circuits, rescues and authored chapters retain their own rules.

## Scenario missions (`src/career/scenarios.ts`)

Hand-authored and data-driven: who calls, which strips they play out at (resolved by type from the world's strips), what has to be carried or found, and **beats**. A beat is radio traffic or a change to the world that fires on a trigger: `call`, `accepted`, `loaded`, `takeoff`, `airborne:N` (minutes), `near:N` (metres from the target), `landed`, `pickup` (landed where the load waits), `arrived` (landed at the destination with it aboard), `returned` (landed back at the origin with it still aboard), `found`, `unloaded` (partial deliveries, once per trip), `remaining:N` (minutes to deadline), `delivered`, `failed`, optionally only `when: 'dark' | 'light'`. A beat can also require story flags (`need`), set them (`set`), or call the job off without fault (`stand`). Effects: `storm` and `freeze` emit a weather cue, `flares` lights the destination strip with flare pots and truck headlights, `lanterns` lights the strip where the load waits, and `camp` builds a fish camp with drying racks and a smoky fire.

A call is live the moment it comes in. These are optional: if you never go, nothing is held against you, but the world remembers how it ended. Calls are scheduled deterministically per seed and day, within each scenario's hours, and only for pilots with enough standing.

| Scenario | When | What you do | What the world remembers |
| --- | --- | --- | --- |
| **Antibiotics before the pass closes** | 19:30–01:30 | A village health aide has a six-year-old with pneumonia. Fly the Rocephin cooler and pediatric oxygen from the base counter before the snow closes the pass. At night the strip is lit by trucks. | The Evan boy pulled through, or the drug never arrived. The aide calls later to say thank you. |
| **Overdue hunting party** | 08:00–15:00 | Troopers' helicopter is down. Search the drainage above a strip for smoke and an orange tarp, land on open ground, walk in, and fly both hunters out one at a time before dark. | Found and flown out, or a fifth night out. |
| **Medevac from fish camp at dusk** | 17:00–19:30 | Joe Nicolai's wife cut her hand cleaning fish. Land on the camp's bar before it's too dark, board her, fly her to the clinic. | Ada flown out and smoked salmon sent down, or a long night at camp. |
| **ELT on 121.5** | 09:00–17:00 | A Cub overturned on landing. Its ELT warbles on your radio, louder as you close in. Find the wreck, walk to the pilot, fly him home. | Sorensen home, or found by the Coast Guard at first light. |
| **Race against freeze-up** | 07:00–11:00 | A trapper's winter outfit: stove, Blazo, dog food, traps, chainsaw. At least two loads to the farthest strip before the arctic front. | Elmer set for winter, or walking out to the last barge. |

Random calls start once the story's opening week is over. Elmer's freeze-up waits until the story's season has ended.

Search sites are chosen as flat, open ground 450–1500 m from a strip, away from trees (using the world's obstacle list), so a Cub can get in.

**Consequences:** a rescue writes a memory (shown as a thank-you card pinned on the corkboard and in the logbook's save count), adds reputation with the customer and trust with the place, and later brings radio callbacks. Trust of 75 or more gets you fuel at 15% off at that place.

## Story (`story.ts`, `plot.ts`)

The first season has a story: a pilot who inherited Spruce Creek, the people Arne flew for, an opening week that teaches the game on the radio, and arcs that build to set-piece rescues. [STORY.md](STORY.md) tells it and explains the engine. In short, **chapters** are scenarios with prerequisites, either pinned on the corkboard or called on the radio. **Scenes** are radio moments keyed to time, place and what just happened. **Flags** in `state.story` record what happened, and later lines, cards and payments depend on them.

## Radio (`radio.ts`, `chatter.ts`, `signal.ts`)

- **Who hears it:** the headset in the cockpit, the base-station speaker on the office porch, or faintly by the airplane's open door. Urgent lines wait up to eight minutes until you can hear them, and other traffic is lost.
- **No narrator:** every line has a source in the world. Radio lines need a powered set within earshot. A person's line (`'person'`) comes from their body: it pans as you turn, fades and dulls with distance, and is muffled if you are sitting in the cabin. Someone aboard is on the intercom. It waits at most 90 seconds for you to be within 40 m.
- **Signal:** line of sight over the terrain out to a VHF radio horizon that grows with height, divided by `worldScale`. The path is walked in steps no longer than its clearance allows, so a ridge counts at any range. Behind a ridge or on the ground far from base, static rises and words drop out into hiss. An unreadable urgent call is repeated later ("I say again…").
- **Sound:** voices are Kokoro clips ([VOICES.md](VOICES.md)) played through the game's mix. Over VHF they are band-limited to 300 to 3000 Hz, lightly driven and compressed, on a static bed with a key-up click and squelch tail; weak signals mute stretches of the voice under a burst of hiss. Passengers are on the intercom; people outside are heard in the open. The ELT is a real swept tone.
- **Voices:** each character has a Kokoro voice in `cast.ts` (a blend of stock voices, a pace and a pitch). The characters are Marge at dispatch, Hank the mechanic, the health aide, the trooper sergeant, the guide, Joe at fish camp, Flight Service, the lodge, and three other pilots. The story adds Royce Tulley, Lloyd Brandt, Ruth and Sadie Haldane, Elsie Esai, Elmer Pike and Vern Iverson. Each character's radio sits at their home strip, so signal strength depends on where they are.
- **Ambient traffic** between calls: area weather in proper format, position reports from other airplanes at named strips, pilots warning about the pass or moose on a strip, a lodge ordering Blazo and shotgun shells, Hank asking about a squawk.
- **The ground** (`ground.ts`): `survey` looks down a strip at the same going the wheels roll through and `describe` names the one thing worth saying about it, such as breakable crust or a boggy north end. Pilots and Marge say it, most often about the strip the work goes to next. Flight Service adds it after a weather report when it calls for care, and the load sheet gets a line, red when a load this heavy would stay put. These lines need `tools/voices/remote.sh render`; until then the browser voice says them.
- **Sharing speech:** lines wait while `quiet()` returns false (main.ts passes "the crew radio isn't recording") and while any fallback `speechSynthesis` is speaking or pending. They keep a short gap after any speech, so they never talk over the crew radio or the player.

- **Old rescues** (`recall.ts`) come up by who has the microphone, where, how fresh and how serious they were. The people of a place also bring them up in person a few seconds after you climb out there. New lines there need `tools/voices/remote.sh render`; until then the browser voice says them.

## People (`people/`)

Passengers, survivors and anyone who speaks to you in person are skinned bodies cut with the pilot's tailoring. `look.ts` draws build, clothes and hair from the name, `walk.ts` places the feet and finds the way, `body.ts` solves the pose, and `index.ts` decides who is here. A planted foot never moves. People round obstacles by following the wall, stop at water over 0.35 m, sit or limp when hurt (`CargoSpec.hurt`) and turn to look at you. `CareerDeps.footing` tells them where walls, water and the airplane are. `CareerDeps.guide` is the place to plug in a route finder: `(from, to) => next spot`.

## Weight and the airplane (`loadsheet.ts`)

PA-18-150 on tundra tires: empty 476 kg, max gross 794 kg (907 kg with the gross weight kit), pilot 82 kg, 136 L of fuel (189 L with tip tanks), CG limits +7.0 to +20.0 in. Stations: rear seat or cargo (125 kg, 0.42 m³), baggage (45 kg, 0.22 m³), belly pod (70 kg, 0.2 m³, upgrade). The load sheet reports gross, overweight and CG. `takeoffRoll` and `maxTakeoffKg` scale the Cub's ~61 m ground roll for weight, surface, density altitude, wind, engine health and VGs. Jobs out of short, high strips plan lighter loads.

The airplane's condition is airframe, gear, tires and prop (0–1), plus engine hours since overhaul and hours since the last inspection. Hard touchdowns wear the gear and airframe and break fragile freight. A crash wrecks the prop and airframe and loses everything aboard.

## Wilderness field notes

On foot, listen for two quick yips. Within 65 m of an unrecorded site (or its nearest dry shore vantage when an open lake hides the wreck) the dog can run up to 18 m ahead and look back. Whistling takes precedence, and wildlife alerts interrupt a search. Come within 12 m to pencil the location, year and parts onto the cockpit chart. Only site IDs are saved in `CareerState.discoveries`. The site histories are fictional. The parts list records what remains on site and adds no cargo or cash.

The world starts in autumn at the surveyed water level. In a development build, `window.__gg.season()` reports the current conditions. Pass `'spring-breakup'` for a 0.85 m flood, `'summer'` for normal warm water, `'autumn'` to restore the baseline, or `'winter'` for lake ice. Use `window.__gg.season('autumn', true)` for the optional 0.35 m drawdown. The same calls work on the running world's `world.season` and `career.season`. The override lasts for that world and leaves the story clock alone.

## Saves

`localStorage['gg-career']` holds the whole `CareerState` with `version`. `save.ts` runs migrations in order (`migrations[n]` turns version n into n+1). Version 0 is the pre-career game, whose `gg-time-*` best times are imported into the logbook. Version 2 adds `story`. A version 1 career starts the story on the day it loads. Fields missing from a save default from a fresh career. A save this game cannot read (damaged, or from a newer version) is never written over: it stays in its slot, and a separate career goes on in the next one (`gg-career-2`). A game that can read the first slot opens it again. The game saves every 30 s, right after jobs settle and flights end, and when the tab is hidden or closed.

One tab owns the career. Starting to play takes it over (`career.play()`), the title gives it up (`career.leave()`), and only the owner writes. Each write puts a new `stamp` on the save, and a career may replace only the save whose stamp it holds, so a stale tab is refused and says so.

`parked` holds the airplane, pilot, systems and air as `main.ts` left them, saved with the career so the two always match. **Carry on** at the title, a live reload and a code swap all resume from it. `world` names the survey the saved positions belong to (`src/build/extent.ts`). When the survey changes, `resurvey.ts` parks the airplane at home, brings freight and drowned builds to dry ground, and keeps strips that no longer fit until a later survey allows them. `snapshot()`/`restore()` carry state and queued radio lines across a live code swap.

## API

```ts
import { createCareer } from './career'
const career = createCareer(scene, {
  strips, altitude,                 // places come from the strip list: name, type, surface, heading
  obstacles: world.obstacles,       // keeps search sites out of the trees
  storage: localStorage,
  quiet: () => !crewRadioRecording, // hold radio lines while someone else needs speech
  muted: () => sound.muted,
  // optional: cargo (CargoPort from the on-foot system), fuel (FuelPort from the flight model),
  // weather: () => ({ windKt, windFromDeg, visibilityKm, ceilingFt, temperatureC }), timeScale (6)
  // the weather also gates story scenes such as Hank's low-visibility warning
})
career.attachCockpit(aircraftModel.root)        // kneeboard (and pilot legs) + cargo door
career.update(dt, { mode, plane: p, camera, eye })
career.interact()                               // use key on foot; returns why not, or null
career.notify({ type: 'cargo-loaded', id })     // also cargo-unloaded / cargo-moved / refueled
career.on((event) => ...)                       // say, job, money, flight, weather cues, story, ...
career.payload()                                // load sheet: grossKg, payloadKg, cg, overGrossKg
career.condition()                              // airframe, gear, tires, prop, engine hours
career.time()                                   // clock, date, dark, sunrise, sunset: for sky and weather
career.snapshot() / career.restore(s) / career.save() / career.reset() / career.dispose()
```

**Integration points for the other teams:**

- **On foot:** implement `CargoPort` (`spawn`, `move`, `remove`, `targets`, `update`), and report what the player does with `notify`. Until then, the built-in props handle carrying, loading through the door and passengers following you.
- **Flight model:** read `payload().grossKg` and `cg` for performance, and `condition()` for wear. Supplying `fuel: FuelPort` makes the career charge for real fuel uplift. Without it, the career keeps its own tank gauge.
- **Weather and sky** use the career clock. Call `career.model().weatherAt(station, minutes)` for local conditions and forecasts. `world.weather.set('auto')` releases a manual preset.
- **Cockpit:** remove the career's pilot legs with `legs: false` once there is a pilot body.

## Not done yet

- Slips are only posted at the home base. Village trading-post boards would reuse `office.ts`.
- Walking is leashed to 100 m from the airplane in main.ts, so search parties must be landed close to.
- A "lean in to read" camera for the kneeboard belongs in main.ts's camera. For now, zoom (mouse wheel) or binoculars make it readable.
