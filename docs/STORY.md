# The first season

The story spine for Gravel & Gasoline's first season, from moose season in early September to freeze-up in October 1997. The story is data in `src/career/story.ts`. `src/career/plot.ts` runs it, and the career system (`docs/CAREER.md`) carries it. Everything happens in the world: on the radio, on the corkboard, on the kneeboard and in the logbook. Nothing appears on screen.

## Who you are

Arne Halvorsen came up the Alaska Highway in 1958 with a war-surplus parachute and a rebuilt Cub. In 1961 he started Spruce Creek Air Service at the end of the road. For thirty-six years he flew mail, freight, hunters, mothers in labor and the occasional body out of the country between the mountains and the coast. He died this July at seventy-four. His heart gave out while he was splitting wood. It was not an airplane.

He left everything to you, a grandchild of his sister, in a will nobody knew he'd written. You are a commercial pilot from Outside. You spent two teenage summers riding in his right seat, and you've flown freight in the Lower 48 since. What you inherited:

- **N72AK**, a 1958 PA-18-150 Super Cub he rebuilt twice. Hank swears it's the best Cub in the state.
- **The hangar and the office**, mortgaged against a line of credit at First National.
- **Marge**, who has run the radio and the books since 1974.
- **Hank**, who has kept the airplane flying since 1971.
- **The mail contract** and Arne's callsign, which everyone still answers to.

**The stakes.** By freeze-up the bank wants five thousand dollars in the account, or it wants the hangar. Royce Tulley of Tulley Air has offered $38,000 for the whole operation. Underneath the money is a harder question: will the people who counted on Arne count on you? Nobody tells you that on screen. Marge tells you on the radio and pins the bank's terms on the corkboard.

The pilot has no name, sex or face. People call you "Two Alpha Kilo", "hon" (Marge), "kid" (Hank), "Spruce Creek" or "Arne's family". Write every line so it fits anyone.

## The people

| Who | Where | Voice | What they want | Arc |
|---|---|---|---|---|
| **Marge** | Spruce Creek, the base radio | Warm, quick, dry | The business to survive, and you to come home | Running thread |
| **Hank Dorsey** | Spruce Creek, the shop | Low and slow | An airplane and a pilot that last | Opening, weather, consequences |
| **Agnes Esai** | Tamarack, the village clinic | Clear and direct | A pilot who comes when they say they will | Tamarack |
| **Elsie Esai** | Tamarack, Agnes's grandmother | Slow, unhurried | To winter at home | Tamarack |
| **Joe and Ada Nicolai** | Split Tail fish camp, from Tamarack | Easy | Silvers in the smokehouse | Tamarack (rescue call) |
| **Royce Tulley** | Otter Bar, Tulley Air | Gravel, fast | The mail contract and your business | The rival |
| **Lloyd Brandt** | Copper Jack, the placer claims | Deep and impatient | His wash plant turning | Opening, consequences |
| **Bev** | Loon Lake lodge | Bright | Paying guests and her pie prices | Color, routine work |
| **Ray Haskins** | Loon Lake, guide | Plain | Hunters home safe | Rescue calls |
| **Ruth Haldane** | Last Light homestead | Steady | To get to town before the baby comes | Last Light |
| **Sadie Haldane**, 9 | Last Light | A child's | To know if you're the new Arne | Last Light |
| **Vern Iverson** | Down the river from Last Light | Gruff | To help | Last Light |
| **Sgt. Pete Dahl** | State Troopers, by radio | Official, tired | People found before dark | Searches |
| **Elmer Pike** | Cape Seal, trapper | Old and slow | His winter outfit on the beach | Freeze-up |

Each has a distinct synthesized voice (`cast.ts`) and a home radio (`story.ts` `homes`), so a line from Tamarack crackles in from Tamarack.

### Tamarack, with care

Tamarack is a Dene (Athabascan) village on the lower river, a real community and not a backdrop. It has a clinic, a school, a store, a council, fish camps in summer and moose hunting in fall. The village runs its own affairs. In 1997 the health aide is the most capable medical person for a hundred miles, and Agnes is treated that way. She tests the new pilot because weather and unreliable flying have cost her patients before. She does not need rescuing. She needs a pilot who shows up. The village thanks you the way communities do: a dinner at the community hall, and the council voting to keep the clinic charter with Spruce Creek. Elsie remembers Arne flying her husband out in 1968, and she wants to look at the country on the way home. There are no invented Native-language phrases, no mysticism, no alcohol or poverty tropes, and no "noble" anything.

Everything else is fictional too. No character is a real person, and the story uses no brand names. The medicine is ceftriaxone, the fuel is white gas, and the hospital is "the hospital in Anchorage" or "town".

## The opening week (teaching without tutorials)

The opening teaches the game through people. Every instruction is something a person on the radio would say anyway.

| When | What happens | What it teaches |
|---|---|---|
| First morning | Marge: "That's Arne's callsign you're answering to now." Hank: fuel, sumps, oil, prop nicks, 8 psi in the big tires. | Who you are. The walk-around. |
| Walking at the base | Hank: "Start at the door and go around her the same way every time." | Looking at the airplane on foot. |
| First time in the seat | Hank talks through the start: fuel on, mixture rich, prime, mags, crack the throttle, clear, starter, oil pressure in thirty seconds. | Starting the engine. |
| First takeoff | Hank: "Let the tail come up on its own." Royce introduces himself; his written offer goes on the corkboard. | Taildragger takeoff. The rival. |
| **Tamarack mail** (corkboard) | Marge pins the first work order and points you at it: three sacks, follow the river south. Agnes meets the plane: "We'll see about you." | The corkboard, the pad, loading, navigating by the river, unloading. |
| Back at base | Marge: logbook and ledger on the counter, squawk sheet on the board. Hank: flip the sign to turn in; the radio will wake you. | The office, sleeping, night calls. |
| Day 2: the bank | Marge relays First National's terms. A card goes on the corkboard. | The season's goal. |
| **Impeller for Copper Jack** (radio) | Lloyd needs a pump part today. Snow is forecast in the high country. Airborne, Flight Service and a Beaver pilot report it closing. Hank: "The impeller will keep. You won't." | **The first weather turn-back.** |
| ↳ you turn back | Land back at Spruce Creek with the crate. The job is called off without fault. Hank buys the coffee. Next morning, in clear air, Lloyd gets his part and tells you about the pilot who didn't turn back in '82. | Turning back is the skill. |
| ↳ you push on | You deliver, and Lloyd pays a premium. Hank goes quiet, and later tells you how reputations become headstones. From then on Lloyd calls you "the pilot who flies when the rest won't". | The world remembers. |
| Day 2 to 3 | The flu vaccine for Agnes (fragile: land soft) and the Haldanes' order at Last Light, both on the corkboard. | Fragile freight, short strips, new places. |
| A week in | Marge and Hank: "You fly her a little like he did." The random rescue calls open up. | The real season starts. |

## The arcs

Story days count from the first morning of the story. Each chapter calls when its prerequisites are met. Each one can end saved, lost or stood down, and the next part of the arc adapts. Nothing dead-ends: a missed chapter still moves the story on, but the world remembers it.

### Tamarack: "We'll see about you"

1. **Tamarack mail** (opening). You meet Agnes.
2. **Flu vaccine** (day 2+, corkboard). A soft landing sets `agnes-trusts`. A hard one breaks vials, the kids wait two more weeks, and Agnes says so.
3. **Medicine down the river at night** (day 5+, 19:30–23:00, radio). Agnes's six-year-old nephew Danny has pneumonia. The medevac won't come. Royce has the drug at Otter Bar and won't fly the river at night ("Nobody sane does"). You pick it up from him in person ("keep that cooler inside your coat"). Snow is coming up from the coast, and the village lines the strip with trucks and snowmachines. **Saved:** Danny goes home, Agnes invites you to the community hall, and Royce: "You're either good or lucky." **Lost:** Danny goes out on the morning medevac. Agnes: "I know you would have come if you could."
4. **Bringing Elsie home** (day 20+, radio). Agnes's grandmother comes home from the hospital before the river freezes. If you saved Danny, Agnes asked for you by name. Elsie talks about the country on the way, and the whole village meets the plane. **Then** the council votes to keep the clinic charter with Spruce Creek for the winter: an $800 retainer and a card on the board.

### The rival: Royce Tulley

1. **Royce's offer** on the first takeoff: a card on the corkboard.
2. **Royce's lost hunters** (day 4+, radio search). Royce dropped the Fenske brothers above Needle Pass, and they moved camp. Trooper Dahl calls, and Royce searches the north side while you take the south. Find their smoke, land, walk in, and fly them out one at a time before dark. **Saved:** Royce thanks you on the radio, sets `royce-owes`.
3. **The mail contract** (day 13+). Derived from your record: four or more mail runs on time since the story began keeps the contract, with a $600 renewal. Fewer, and it goes to Tulley Air. If Royce owes you, he apologizes ("I tried to pull my bid"). If not: "Business is business."
4. **Tulley's down in the pass** (day 15+, radio ELT search). Royce's 185 goes down below Needle Pass in snow. Hank: "If the pass is down, you come back." Home in on the ELT, find him beside the wreck ("Don't tell Marge I was glad to see you"), and fly him out. **Saved:** he hands you his hunting customers while he heals. **Lost:** the Guard gets him at first light, he loses toes, and he sells Tulley Air.

### Last Light: the Haldanes

1. **Last Light order** (day 3+, corkboard). Stovepipe and chicken feed. Sadie: "Are you the new Arne?" Ruth is pregnant, due in November, and promised Tom she'd be in town early.
2. **Night medevac from Last Light** (day 17+, 20:30–01:30, radio). Six weeks early. Tom is on the Slope. Sadie keys the mic. Marge talks her through putting lanterns along the strip "like Christmas", and Vern arrives on his four-wheeler. Fly Ruth to the ambulance at the end of the road. **Saved:** a girl, four pounds eleven ounces, named Margaret. Marge: "Don't you say one word." **Lost:** the baby is born at home and both are flown out at first light. Sadie wants you to know she did the lanterns perfect.

### Freeze-up and the end of the season

1. **Elmer Pike's winter outfit** (day 26+, radio). Elmer's barge froze in at the river mouth. Haul a stove, white gas, dog food, traps and the saw onto the beach at Cape Seal in several loads before the arctic front closes it until there's ice for skis. Elmer acknowledges each load.
2. **The season ends** (after freeze-up). One of three endings plays:
   - **In the black** (≥ $5,000): the bank renews. Hank: "Time to put her on skis."
   - **Short, but you saved Royce:** Royce co-signs the note. "Don't make me regret it. And don't thank me, either."
   - **Short, and nobody else can:** Hank puts his boat and shop tools up against the note. "Arne did it for me in seventy-one."

The random rescue calls (`scenarios.ts`) continue between story chapters once the opening week is over. Elmer's random freeze-up call waits for the season to end so his story isn't told twice.

## What the world remembers

| Consequence | Where you see it |
|---|---|
| Story flags (`turned-back`, `agnes-trusts`, `royce-owes`, `mail-lost`, …) | Lines that change: Lloyd's attitude, Agnes's tone, Royce's apology, Hank's worry, the elder's call |
| Cards on the office corkboard | Royce's offer, the bank's terms, the community hall invitation, the clinic charter, Margaret's birth, the renewed note. Grey cards mark what didn't happen. |
| Logbook "Saves" | Story rescues count. Routine story work doesn't. |
| Reputation and trust | Story jobs settle like any job: on time, late, damaged, saved. Trust of 75+ at a place still means cheaper fuel there. |
| The ledger | The mail renewal, the clinic retainer, story fares |
| The airplane | Hard landings on story jobs wear the gear and break fragile freight like any other job |

## How it works

- **Flags** (`state.story.flags`) are the one record of what happened: a name and the game minute it became true. Resolving a chapter sets `id`, `id:saved|lost|stood` and `id:damaged`. A chapter's `sets` and a beat's `set` add their own. Everything else is derived from flags, the job history and the ledger.
- **Needs** gate chapters, scenes and individual beats: flags (`all`, `none`, `any`), story day (`day`, `until`), hour windows that may wrap midnight, `after` (minutes since a flag), `dark`, `money`, `served` / `under` (jobs done right for a customer) and `weather` (visibility, wind).
- **Chapters** are scenarios: built from the world's places by role, with cargo, a deadline, beats and memory. `post: 'board'` pins a work order on the corkboard. `post: 'radio'` is a call that is live at once. A radio chapter waits while another rescue call is on the kneeboard. Sleeping wakes you for a night call. Beats can carry a `need`, `set` flags, or `stand` (call the job off without fault). There are three new triggers: `pickup` (landed where the load waits), `arrived` (landed at the destination with it aboard) and `returned` (landed back at the origin with it still aboard: a turn-back).
- **Scenes** are radio moments keyed to a cue: `tick`, `walk`, `seated`, `takeoff`, `landed`, `hard-landing`, `stopped`, `crash` or `delivered`. A scene can require a place (`at`), a customer and a need. It can set flags, pin a card, pay into the ledger or cue weather. Scenes play once, or again after `again` minutes. At most one plays per cue, so the radio never piles up.
- **Roles** name the ten places: `{village}` is Tamarack, `{outpost}` Otter Bar, `{mine}` Copper Jack, `{lodge}` Loon Lake, `{camp}` Split Tail, `{glacier}` Blue Tongue, `{pass}` Needle Pass, `{beach}` Cape Seal and `{homestead}` Last Light. Each resolves by name first, then by type, so the story survives a map change.
- **Saves** are version 2. A version 1 career already under way starts the story on the day it loads, with no flags, so the opening week plays from there. The random rescue calls pause until that opening week ends.

To add a chapter, append it to `chapters` with a `need`, then write its beats and `remember` lines. To react to it later, write scenes that need `chapter-id:saved` or `chapter-id:lost`. `src/career/test/story.test.ts` shows each arc played through.

## Next

- Night and weather need the sky to follow `career.time()` and the weather team to act on `weather` cues. The main.ts patch in the handoff does the second.
- Villages need their own boards and people standing at the strip (on-foot and buildings teams). Right now in-person lines come from "beside you".
- Winter: skis, Hank's annual, a sled-dog race checkpoint, spring breakup. That's the second season.
