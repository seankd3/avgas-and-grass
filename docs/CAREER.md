# Sandbox and optional work

Start at Spruce Creek with N72AK on 8 September 1997. Fly, explore, build and maintain equipment at your own pace. Only taking an order starts a job. There is no campaign, cast, compulsory dispatch or end date.

## Taking work

1. **Morning at the office.** At 06:00 a new set of work orders is pinned to the corkboard on the office porch (`src/career/office.ts`). Each slip is a carbon-copy work order: customer, route, load and weights, trips needed, deadline, weather minimums, pay and handwritten notes. Look at a slip and press **E** (on foot) or **B** (Xbox) to take it. You can carry up to three jobs.
2. **Load.** Each shipment waits at its origin. Carry tagged items to the airplane, choose where to stow them and secure them. Check weight and balance on the kneeboard.
3. **Fly.** The kneeboard lists each job and marks each item as waiting, aboard or delivered. The GPS points to the next stop for accepted work.
4. **Land and get out.** At the destination, use the airplane's door to unload. Anything set down within 80 m of the destination strip counts as delivered. When the last item is delivered, the job pays into the ledger and goes into the history that drives reputation.
5. **Back at base.** Check the logbook, ledger and maintenance sheet. Sign for repairs or buy upgrades, including skis and floats. Use the RETURNS tray to abandon an unloaded order, or the BACK AT 6 sign to sleep until morning.

## Routine work (`src/career/missions.ts`)

Generated each day from the career seed, so the same career always sees the same board. Each template picks destinations from the world's strips by type (`village`, `mine`, `lodge`, `camp`, `bar`, `strip`, `town`, `outpost`, `homestead`, `beach`, `glacier`, `mountain`). `places.ts` holds the one table from the world's own words to these. A world without the right kind of place doesn't offer the job.

| Job | Customer | Load | Notes |
| --- | --- | --- | --- |
| Bypass mail & parcels / outbound mail | U.S. Mail | 2–5 sacks, 9–23 kg | same-day 17:00 |
| Store freight | Tanana Valley Trading | groceries, eggs (fragile) | 1–2 days |
| Hunting equipment | Guide service | duffel, tent, rifle | return pickup 3–6 days later, possibly with moose meat |
| Fishing equipment | Kettle River Lodge | rods, cooler | return pickup 1–2 days later |
| Mining camp resupply | Caribou Bench Placer | parts, groceries, sometimes propane | due by noon the next day |
| Fuel cache | Caribou Bench Placer | 4–8 five-gallon avgas cans | hazmat |
| Clinic supplies | Public Health Nursing | vaccine cooler, pharmacy | needs standing 30 |
| Cabin outfit | private | lumber, barrel stove, roofing tin | to the shortest, roughest strip, several trips |
| Moose meat haul | Guide service | four quarters, 48–58 kg | backhaul to base, two trips |

**Pricing** (`economy.ts`): a charter by the hour, both ways, at 1997 Cub rates, with a half-hour minimum, plus a small charge for each trip and each kilogram handled. Short or rough strips, urgency, bad weather and your standing raise it. Distances are figured at `worldScale` (`scale.ts`), the same number radio range is divided by. On today's map that is about $97 for a 2 km hop, $150 for a 15 km job and $1,450 for a light 180 km run. The dollar figures are estimates; the comment beside `rates` says what they lean on. Late delivery loses value until the customer gives up. Damage reduces pay. Urgent jobs fail at the deadline.

Fuel, nightly hangar rent, overdraft interest, repairs and inspections are operating costs. The ledger records actual payments.

**Checking the balance:** `npm run season -- 12 90` plays twelve careers of ninety days with a careful, a learning and a careless pilot (`season.ts`) and prints what each earned and spent. `test/season.test.ts` keeps a short version.

## Weather decisions

In the cockpit with bus power, select a strip or Needle Pass with **N** on the GPS. Press **J** for Flight Service. The report gives local time, wind from in degrees and knots, visibility in meters, ceiling above the field in feet, precipitation, temperature, altimeter setting and a one-hour outlook. The Gulf, divide and valley fronts move with career time, including time spent asleep. The same seed and clock restore the same weather.

For ordinary freight, select the **job destination** on the GPS and stop at a strip. If several orders go there, dispatch handles the first eligible one on the kneeboard per call. The destination or a pass within 3.5 km of the direct route must be below the slip minima, in heavy precipitation or deteriorating.

- **Shift + J** at origin requests a hold. At an alternate after flying the load it declares a diversion. Either grants one two-hour extension per order. Freight stays where you put it.
- **Shift + U** back at origin after flying freight returns the intact load, aboard or unloaded. All undelivered items must be present. The customer pays the delivered share subject to lateness. You keep your standing and cover the fuel, hours and time.
- The RETURNS tray abandons work at a reputation cost. The ledger and office receipts record the difference. Multi-stop circuits follow their own rules.

## Radio (`radio.ts`, `chatter.ts`, `signal.ts`)

Listen in the cockpit, beside the airplane or on the office porch. A powered receiver carries [Flight Service and anonymous traffic](VOICES.md).
- **Signal:** line of sight over the terrain out to a VHF radio horizon that grows with height, divided by `worldScale`. The path is walked in steps no longer than its clearance allows, so a ridge counts at any range. Behind a ridge or on the ground far from base, static rises and words drop out into hiss. An unreadable urgent call is repeated later ("I say again…").
Reports use the simulated weather, strip conditions and local time. Other aircraft report positions and conditions. Radio traffic never issues jobs.
- **The ground** (`ground.ts`): `survey` looks down a strip at the same going the wheels roll through and `describe` names the one thing worth saying about it, such as breakable crust or a boggy north end. Pilots report it, most often about the strip the work goes to next. Flight Service adds it after a weather report when it calls for care, and the load sheet gets a line, red when a load this heavy would stay put.
- **Sharing speech:** lines wait while `quiet()` returns false (main.ts passes "the crew radio isn't recording") and while any fallback `speechSynthesis` is speaking or pending. They keep a short gap after any speech, so they never talk over the crew radio or the player.

## Weight and the airplane (`loadsheet.ts`)

PA-18-150 on tundra tires: empty 476 kg, max gross 794 kg (907 kg with the gross weight kit), pilot 82 kg, 136 L of fuel (189 L with tip tanks), CG limits +7.0 to +20.0 in. Stations: rear seat or cargo (125 kg, 0.42 m³), baggage (45 kg, 0.22 m³), belly pod (70 kg, 0.2 m³, upgrade). The load sheet reports gross, overweight and CG. `takeoffRoll` and `maxTakeoffKg` scale the Cub's ~61 m ground roll for weight, surface, density altitude, wind, engine health and VGs. Jobs out of short, high strips plan lighter loads.

The airplane's condition is airframe, gear, tires and prop (0–1), plus engine hours since overhaul and hours since the last inspection. Hard touchdowns wear the gear and airframe and break fragile freight. A crash wrecks the prop and airframe and loses everything aboard.

## Wilderness field notes

On foot, listen for two quick yips. Within 65 m of an unrecorded site (or its nearest dry shore vantage when an open lake hides the wreck) the dog can run up to 18 m ahead and look back. Whistling takes precedence, and wildlife alerts interrupt a search. Come within 12 m to pencil the location, year and parts onto the cockpit chart. Only site IDs are saved in `CareerState.discoveries`. The site histories are fictional. The parts list records what remains on site and adds no cargo or cash.

The world starts in autumn at the surveyed water level. In a development build, `window.__gg.season()` reports the current conditions. Pass `'spring-breakup'` for a 0.85 m flood, `'summer'` for normal warm water, `'autumn'` to restore the baseline, or `'winter'` for lake ice. Use `window.__gg.season('autumn', true)` for the optional 0.35 m drawdown. The same calls work on the running world's `world.season` and `career.season`. The override lasts for that world and leaves the simulation clock alone.

## Saves

The save lives in `localStorage['gg-career']`. Version 4 retires old scripted and passenger orders, their loads, queued calls, forced weather and story flags. Ordinary freight, its receipts, logbook, ledger, upgrades, equipment, discoveries and builds carry over. Retired orders have no cancellation fee or reputation penalty. Earlier best times still import into the logbook.

One tab owns the career. Starting to play takes it over (`career.play()`), the title gives it up (`career.leave()`), and only the owner writes. Each write puts a new `stamp` on the save, and a career may replace only the save whose stamp it holds, so a stale tab is refused and says so.

`parked` holds the airplane, pilot, systems and air as `main.ts` left them, saved with the career so the two always match. **Carry on** at the title, a live reload and a code swap all resume from it. `world` names the survey the saved positions belong to (`src/build/extent.ts`). When the survey changes, `resurvey.ts` parks the airplane at home, brings freight and drowned builds to dry ground, and keeps strips that no longer fit until a later survey allows them. `snapshot()`/`restore()` carry state and queued radio lines across a live code swap.

## API

```ts
import { createCareer } from './career'
const career = createCareer(scene, {
  strips, altitude,                 // places come from the strip list: name, type, surface, heading
  storage: localStorage,
  quiet: () => !crewRadioRecording, // hold radio lines while someone else needs speech
  muted: () => sound.muted,
  // Optional fuel port and local weather for the freight quote.
  // weather: () => ({ windKt, windFromDeg, visibilityKm, ceilingFt, temperatureC }), timeScale (6)
})
career.attachCockpit(aircraftModel.root)
career.update(dt, { mode, plane: p, camera, eye })
career.interact()                               // use key on foot; returns why not, or null
career.on((event) => ...)                       // radio, jobs, money and flights
career.payload()                                // load sheet: grossKg, payloadKg, cg, overGrossKg
career.condition()                              // airframe, gear, tires, prop, engine hours
career.time()                                   // clock, date, dark, sunrise, sunset: for sky and weather
career.snapshot() / career.restore(s) / career.save() / career.reset() / career.dispose()
```
## Not done yet

- Slips are only posted at the home base. Village trading-post boards would reuse `office.ts`.
- A "lean in to read" camera for the kneeboard belongs in main.ts's camera. For now, zoom (mouse wheel) or binoculars make it readable.
