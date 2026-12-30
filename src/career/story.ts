// The first season's story as data: who lives where, the chapters (story missions) and the scenes
// (radio moments between them). docs/STORY.md tells it in prose. plot.ts runs it.
//
// Chapters are scenarios with prerequisites. They are built, carried and flown exactly like the
// rescue calls in scenarios.ts, so every rule there (beats, triggers, effects, memory) applies.
// `post: 'board'` pins the work order on the office corkboard; `post: 'radio'` is a call that is
// live the moment it comes in. Place names in lines come from {roles} so the story still reads
// right if the map changes: {village} is Tamarack, {mine} Copper Jack, and so on.
import type { CustomerId, SpeakerId } from './cast'
import { at, day as dayOf, hour } from './clock'
import type { Upgrade } from './economy'
import { slug, usable, type Place, type PlaceType } from './places'
import type { CargoSpec } from './missions'
import { between, type Rng } from './rng'
import { darkBy, findSite, type Beat, type Built, type Line, type Need, type Scenario, type World } from './scenarios'

// The ten places and the part each plays. A role resolves to the strip with that name, or failing
// that a strip of the right kind nobody else has claimed.
export type Role = 'base' | 'outpost' | 'village' | 'mine' | 'lodge' | 'camp' | 'glacier' | 'pass' | 'beach' | 'homestead'
export const roles: Record<Role, { name: string; types: PlaceType[] }> = {
  base: { name: 'Spruce Creek', types: ['base'] },
  outpost: { name: 'Otter Bar', types: ['outpost', 'bar', 'strip'] },
  village: { name: 'Tamarack', types: ['village', 'town'] },
  mine: { name: 'Copper Jack', types: ['mine'] },
  lodge: { name: 'Loon Lake', types: ['lodge'] },
  camp: { name: 'Split Tail', types: ['bar', 'camp'] },
  glacier: { name: 'Blue Tongue', types: ['glacier', 'strip'] },
  pass: { name: 'Needle Pass', types: ['mountain', 'strip'] },
  beach: { name: 'Cape Seal', types: ['beach', 'bar'] },
  homestead: { name: 'Last Light', types: ['homestead', 'camp'] },
}
const roleList = Object.keys(roles) as Role[]
const memo = new WeakMap<readonly Place[], Record<Role, Place>>()
export function cast(places: readonly Place[]): Record<Role, Place> {
  const hit = memo.get(places)
  if (hit) return hit
  const base = places.find((p) => p.home) ?? places[0]
  const pool = places.filter((p) => !p.home && usable(p))
  const out = {} as Record<Role, Place>
  const used = new Set<Place>()
  for (const role of roleList) {
    const p = role === 'base' ? base : pool.find((x) => x.id === slug(roles[role].name))
    if (p) (out[role] = p), used.add(p)
  }
  for (const role of roleList) {
    if (out[role]) continue
    const fit = (x: Place) => roles[role].types.includes(x.type)
    out[role] = pool.find((x) => fit(x) && !used.has(x)) ?? pool.find((x) => !used.has(x)) ?? pool.find(fit) ?? pool[0] ?? base
    used.add(out[role])
  }
  memo.set(places, out)
  return out
}
export const named = (places: readonly Place[]) =>
  Object.fromEntries(roleList.map((r) => [r, cast(places)[r].name])) as Record<Role, string>

// Where each character's radio is, for signal strength when a line doesn't say.
export const homes: Partial<Record<SpeakerId, Role>> = {
  marge: 'base', hank: 'base', agnes: 'village', elsie: 'village', royce: 'outpost', lloyd: 'mine',
  bev: 'lodge', ray: 'lodge', joe: 'camp', ruth: 'homestead', sadie: 'homestead', vern: 'homestead', elmer: 'beach',
}

export type Outcome = 'saved' | 'lost' | 'stood'
export interface Chapter extends Scenario {
  arc: 'opening' | 'tamarack' | 'rival' | 'homestead' | 'freeze-up'
  need: Need
  post: 'radio' | 'board'
  rescue: boolean // counts as a save in the logbook and writes a thank-you card
  sets?: Partial<Record<Outcome, string[]>>
}
type Draft = Omit<Chapter, 'minStanding' | 'hours' | 'chance' | 'cooldownDays'>
// Chapters never roll at random: plot.ts calls them when their need is met.
const chapterOf = (d: Draft): Chapter => ({ minStanding: 0, hours: d.need.hours ?? [0, 24], chance: 0, cooldownDays: 9999, ...d })

type Load = Omit<CargoSpec, 'id' | 'job'>
const sack = (kg: number): Load => ({ label: 'US Mail', kind: 'sack', kg, m3: 0.04 + kg * 0.003 })
const passenger = (name: string, kg: number, note = '', hurt?: Load['hurt']): Load => ({ label: name + (note ? ` (${note})` : ''), kind: 'passenger', kg, m3: 0, passenger: true, name, ...(hurt && { hurt }) })
// Today at an hour, or tomorrow if that leaves less than an hour and a half.
const by = (w: World, h: number) => (at(dayOf(w.now), h) - w.now > 90 ? at(dayOf(w.now), h) : at(dayOf(w.now) + 1, h))
const built = (w: World, b: Omit<Built, 'vars'> & { vars?: Record<string, string> }): Built => ({ ...b, vars: { ...named(w.places), ...b.vars } })
const role = (w: World, r: Role) => cast(w.places)[r]

const impeller: Load[] = [
  { label: 'Wash-plant pump impeller', kind: 'crate', kg: 31, m3: 0.09 },
  { label: 'Gaskets & bolts', kind: 'box', kg: 6, m3: 0.02 },
]

export const chapters: Chapter[] = [
  // ── The opening week ─────────────────────────────────────────────────────────────────────
  chapterOf({
    id: 'first-mail',
    arc: 'opening',
    title: 'Tamarack mail',
    kind: 'mail',
    customer: 'mail',
    pay: 140,
    post: 'board',
    rescue: false,
    need: { all: ['prologue'], after: ['prologue', 20], hours: [6, 15] },
    build: (_r, w) =>
      built(w, {
        from: w.base,
        to: role(w, 'village'),
        cargo: [sack(14), sack(19), sack(11)],
        deadline: by(w, 17),
        notes: ['Follow the river south.', 'Agnes meets the plane.', 'First run. Take your time. M.'],
      }),
    beats: [
      {
        on: 'call',
        say: [['marge', "{short}, Spruce Creek. Postmaster left three sacks for {to} on my counter. I pinned the work order on the board by the door, it's the one with my writing on it. Easy one. Follow the river south till it opens out, and {to}'s right there on the bank."]],
      },
      { on: 'accepted', say: [['marge', "That's the one. Sacks are on the pad. Put them in the back and strap them down. Mail that falls in the river is a federal matter."]] },
      { on: 'takeoff', say: [['marge', "Spruce Creek copies you off for {to}. I'm right here if you need me, hon. I'm not going anywhere."]] },
      {
        on: 'airborne:4',
        say: [
          ['agnes', 'Spruce Creek, {to} clinic. Marge, is that the new pilot coming?', 'to'],
          ['marge', "That's them, Agnes. Be nice."],
          ['agnes', "I'm always nice. The kids are already down at the strip.", 'to'],
        ],
      },
      { on: 'near:1200', say: [['agnes', "I see you. Wind's light out of the north. I made the kids sit on the fuel drums, so the strip's clear.", 'to']] },
      {
        on: 'arrived',
        say: [
          ['agnes', "So you're Arne's family. I'm Agnes. I'm the health aide here, I run the clinic.", 'person'],
          ['agnes', "He used to bring the kids frozen push-ups from town in a cooler. I'm not saying you have to. I'm just saying they remember.", 'person'],
        ],
      },
      {
        on: 'delivered',
        set: ['met-agnes'],
        say: [
          ['agnes', "When I call for the clinic, I need somebody who comes when they say they will. Arne always did. We'll see about you.", 'person'],
          ['marge', "Copy, {to} signed for it. That's your first one, hon. He'd have liked that."],
        ],
      },
      { on: 'failed', say: [['marge', 'Postmaster called about the {to} mail. He says it can go tomorrow. He says it like somebody keeping score.']] },
    ],
    remember: { saved: 'First mail run to {to}. Agnes met the plane.', lost: 'The first {to} mail sat in the shed an extra day.' },
  }),
  chapterOf({
    id: 'turn-back',
    arc: 'opening',
    title: 'Impeller for Copper Jack',
    kind: 'mine',
    customer: 'mine',
    pay: 240,
    post: 'radio',
    rescue: false,
    need: { all: ['first-mail'], day: 1, hours: [8, 12] },
    build: (_r, w) =>
      built(w, {
        from: w.base,
        to: role(w, 'mine'),
        cargo: impeller,
        deadline: at(dayOf(w.now), 17),
        notes: ['Wash plant down.', 'Snow showers in the high country p.m.', 'Rock strip, slopes. Land uphill.'],
      }),
    beats: [
      {
        on: 'call',
        say: [
          ['lloyd', "Spruce Creek, Copper Jack. Lloyd Brandt. Who's flying for you now, Marge?", 'to'],
          ['marge', "Arne's family, Lloyd. Go ahead."],
          ['lloyd', "Wash plant's down. Impeller cracked clean through, and the new one came up on the truck last night. It's in your freight shed. Every day that plant sits costs me two thousand dollars. I need it today.", 'to'],
          ['marge', "{call}, the crate's on the pad. {to}'s up in the high country. It's a rock strip, it's short, and it slopes, so land uphill. Flight Service has snow showers moving in up there this afternoon. Go early or don't go."],
        ],
      },
      { on: 'takeoff', effects: ['storm'], say: [['hank', "Kid, Hank. Keep one eye on the ridges. If you can't see the tops, you can't see the rocks."]] },
      {
        on: 'airborne:4',
        set: ['warned-copper'],
        say: [
          ['fss', 'Pilot reports, {to} area. Ceilings lowering below the ridge tops. Snow showers. Visibility one mile or less in snow.', 'sky'],
          ['pilotA', "Yeah, that's me. I turned around short of the mine. It's going to hell up there.", 'sky'],
        ],
      },
      {
        on: 'airborne:7',
        say: [['hank', "Kid, it's Hank. You hear that Beaver? That man's got eleven thousand hours and he turned around. The impeller will keep. You won't. Arne turned back more times than I could count. That's how he got to be seventy-four."]],
      },
      {
        on: 'returned',
        need: { all: ['warned-copper'] },
        stand: true,
        say: [
          ['hank', "There you are. Good. That was the right call. Coffee's on me."],
          ['marge', "I'll tell Lloyd. He won't like it."],
          ['lloyd', 'Yeah, I heard. Fine. First thing tomorrow, if it lifts.', 'to'],
        ],
      },
      { on: 'near:1500', say: [['lloyd', "I can hear you. Uphill end's clearer. Come in slow, the rocks don't move.", 'to']] },
      {
        on: 'delivered',
        need: { all: ['warned-copper'] },
        say: [
          ['lloyd', "Well, I'll be damned. You came through that.", 'person'],
          ['lloyd', "Don't make a habit of it. There's a little extra in there for your trouble.", 'person'],
          ['marge', "{to} paid. Hank's not talking to anybody right now."],
        ],
      },
      { on: 'delivered', need: { none: ['warned-copper'] }, say: [['lloyd', 'Plant will be turning by supper. Tell Marge I said so.', 'person']] },
      { on: 'failed', say: [['lloyd', 'Part is still sitting in your shed, I hear. Real nice.', 'to'], ['marge', "Don't listen to him, hon."]] },
    ],
    sets: { saved: ['pushed-on'], stood: ['turned-back'] },
    remember: {
      saved: "Pushed through snow to get Lloyd's impeller into {to}. Hank didn't say a word all night.",
      lost: "Lloyd's impeller sat in the freight shed.",
      stood: 'Turned back short of {to} in snow. Hank bought the coffee.',
    },
  }),
  chapterOf({
    id: 'impeller-again',
    arc: 'opening',
    title: 'Copper Jack, second try',
    kind: 'mine',
    customer: 'mine',
    pay: 210,
    post: 'radio',
    rescue: false,
    need: { all: ['turn-back:stood'], after: ['turn-back', 600], hours: [7, 11] },
    build: (_r, w) =>
      built(w, { from: w.base, to: role(w, 'mine'), cargo: impeller, deadline: at(dayOf(w.now), 16), notes: ['Same crate. Better weather.', 'Land uphill.'] }),
    beats: [
      {
        on: 'call',
        say: [
          ['marge', "{call}, morning. Flight Service says it lifted overnight. Lloyd's been on the radio since five."],
          ['lloyd', 'Clear as a bell up here. Bring me my impeller.', 'to'],
        ],
      },
      { on: 'takeoff', say: [['marge', 'Better day for it, hon.']] },
      {
        on: 'arrived',
        say: [
          ['lloyd', 'Hank says you turned around yesterday.', 'person'],
          ['lloyd', "Good. The pilot I had before Arne didn't, in eighty-two. We found his airplane in June. Bring that crate over to the loader.", 'person'],
        ],
      },
      { on: 'delivered', set: ['lloyd-respects'], say: [['lloyd', "Plant's turning. Tell Marge I'll pay on time this month. Don't get used to it.", 'to']] },
      { on: 'failed', say: [['lloyd', "Two days now. I'm starting to think that part's a rumor.", 'to']] },
    ],
    remember: { saved: 'Got the impeller to {to} on a clear morning. Lloyd said thanks, more or less.', lost: 'Lloyd sent a truck for his impeller in the end.' },
  }),

  // ── Tamarack: the clinic ─────────────────────────────────────────────────────────────────
  chapterOf({
    id: 'clinic-cooler',
    arc: 'tamarack',
    title: 'Flu vaccine for Tamarack',
    kind: 'clinic',
    customer: 'health',
    pay: 190,
    post: 'board',
    rescue: false,
    need: { all: ['first-mail'], day: 2, hours: [6, 12] },
    build: (_r, w) =>
      built(w, {
        from: w.base,
        to: role(w, 'village'),
        cargo: [
          { label: 'Flu vaccine cooler', kind: 'cooler', kg: 8, m3: 0.05, fragile: true },
          { label: 'Clinic supplies', kind: 'box', kg: 12, m3: 0.07 },
          { label: 'Pharmacy order', kind: 'box', kg: 5, m3: 0.03, fragile: true },
        ],
        deadline: at(dayOf(w.now), 17),
        notes: ['Cold, not frozen.', 'LAND SOFT. Glass vials.', 'Agnes signs.'],
      }),
    beats: [
      {
        on: 'call',
        say: [['marge', "{call}, flu vaccine came up on the mail truck for the {to} clinic. It's on the board. Agnes says cold, not frozen, and it can't get bounced around. So land like there's eggs in the back. There kind of are."]],
      },
      { on: 'accepted', say: [['agnes', 'Spruce Creek, Agnes. Marge says you are bringing my vaccine. Good. The school nurse comes next week and I want every kid done before she gets here.', 'to']] },
      {
        on: 'delivered',
        need: { none: ['clinic-cooler:damaged'] },
        set: ['agnes-trusts'],
        say: [['agnes', 'Not one vial broke. Okay. Okay, Spruce Creek.', 'person']],
      },
      {
        on: 'delivered',
        need: { all: ['clinic-cooler:damaged'] },
        say: [
          ['agnes', 'Some of these broke. I have to reorder, and it comes by mail, so the little ones wait two more weeks.', 'person'],
          ['agnes', 'Land softer next time.', 'person'],
        ],
      },
      { on: 'failed', say: [['agnes', 'Spruce Creek, Agnes. My vaccine never came. Arne would have called if he could not make it.', 'to']] },
    ],
    remember: { saved: 'Flu vaccine to the {to} clinic.', lost: 'The {to} vaccine went back on the mail truck.' },
  }),
  chapterOf({
    id: 'antibiotics',
    arc: 'tamarack',
    title: 'Medicine down the river at night',
    kind: 'medical',
    customer: 'health',
    pay: 620,
    post: 'radio',
    rescue: true,
    need: { all: ['clinic-cooler'], day: 5, hours: [19.5, 23] },
    build: (r, w) =>
      built(w, {
        from: role(w, 'outpost'),
        to: role(w, 'village'),
        cargo: [
          { label: 'Ceftriaxone, keep from freezing', kind: 'cooler', kg: 6, m3: 0.04, fragile: true },
          { label: 'Pediatric oxygen', kind: 'bottle', kg: 11, m3: 0.03 },
        ],
        deadline: w.now + Math.round(between(r, 100, 125)),
        vars: { patient: 'Danny' },
        notes: ["Royce has the medicine at Otter Bar.", 'Weather coming up the river.', 'Strip lit by trucks.'],
      }),
    beats: [
      {
        on: 'call',
        effects: ['storm'],
        say: [
          ['agnes', 'Spruce Creek, Spruce Creek, {to} clinic. Marge, you there?', 'to'],
          ['marge', 'Go ahead, Agnes.'],
          ['agnes', "It's my sister's boy, Danny. He's six. Fever is a hundred and four and his breathing is bad. Real bad. The doctor in Anchorage says pneumonia, start the shot tonight. I don't have it. The medevac won't come. They say the weather is coming up the river.", 'to'],
          ['marge', 'Stand by, Agnes.'],
          ['royce', "Marge, Tulley. I've got a case of that stuff on the shelf at {from}. Came in on my last town run. I'm not flying the river at night in what's coming. Nobody sane does.", 'from'],
          ['marge', "{call}, you heard him. The medicine's at {from}. Weather's supposed to close the river about {time}. It's your call, hon. Nobody will think less of you either way."],
        ],
      },
      {
        on: 'loaded',
        say: [
          ['royce', "So you're going. Keep that cooler inside your coat if you have to. It can't freeze.", 'person'],
          ['royce', "The lights at {to} will be trucks and snowmachines. Land between them and don't float it.", 'person'],
        ],
      },
      { on: 'takeoff', when: 'dark', effects: ['flares'], say: [['marge', '{short}, Spruce Creek. Agnes says they lined the strip with every truck and snowmachine in the village, headlights on. Land between them.']] },
      { on: 'takeoff', when: 'light', say: [['marge', "{short}, base. You've still got a little light. Use it."]] },
      { on: 'airborne:6', say: [['fss', 'Pilot report. Snow moving up the river from the coast. Visibility one mile or less and lowering. Moderate turbulence below two thousand.', 'sky']] },
      { on: 'remaining:30', say: [['agnes', "Spruce Creek, Agnes. He's getting tired. That's the bad kind of tired. Tell your pilot please.", 'to']] },
      { on: 'near:1000', say: [['agnes', "I hear you. I hear an airplane. Wind's out of the south and gusty. Everybody's out here.", 'to']] },
      {
        on: 'delivered',
        say: [
          ['agnes', "I got it. Okay. I'm giving it to him right now.", 'person'],
          ['marge', "Good job, {call}. Stay in {to} tonight. Nobody's flying back up that river in this."],
        ],
      },
      { on: 'failed', say: [['marge', "{call}, Spruce Creek. Agnes called. The river's closed in. She's keeping him going on what she has until the medevac can come at first light. That's not on you."]] },
    ],
    remember: {
      saved: 'Flew medicine down the river to {to} at night. Danny pulled through.',
      lost: 'The medicine never reached {to} before the river closed. Danny went out on the morning medevac.',
    },
  }),
  chapterOf({
    id: 'elder-home',
    arc: 'tamarack',
    title: 'Bringing Elsie home',
    kind: 'pickup',
    customer: 'health',
    pay: 210,
    post: 'radio',
    rescue: false,
    need: { all: ['antibiotics'], day: 20, hours: [9, 14] },
    build: (_r, w) =>
      built(w, {
        from: w.base,
        to: role(w, 'village'),
        cargo: [passenger('Elsie Esai', 48, 'age 86', 'slow'), { label: 'Suitcase', kind: 'duffel', kg: 9, m3: 0.06 }, { label: 'Box from town', kind: 'box', kg: 7, m3: 0.04 }],
        deadline: darkBy(w.now),
        notes: ['Elsie Esai, home from the hospital.', 'Before the river freezes.', 'Gentle. She wants to see the country.'],
      }),
    beats: [
      {
        on: 'call',
        need: { all: ['antibiotics:saved'] },
        say: [['marge', "{call}, Agnes called. Her grandma's coming home from the hospital in town on today's mail truck. Elsie Esai. She's eighty-six, and she wants to winter at home before the river freezes. Agnes asked for you by name."]],
      },
      {
        on: 'call',
        need: { none: ['antibiotics:saved'] },
        say: [['marge', "{call}, Agnes called. Her grandma's coming home from the hospital in town on today's mail truck. Elsie Esai. She's eighty-six, and she wants to winter at home before the river freezes. Agnes asked if we'd take her."]],
      },
      {
        on: 'loaded',
        say: [
          ['elsie', "You're Arne's family. He flew my husband to the hospital in sixty-eight, in his first airplane. Before that it was the dog team or the boat.", 'person'],
          ['elsie', "Don't fly too fast. I want to look at the country.", 'person'],
        ],
      },
      { on: 'airborne:4', say: [['elsie', 'There. That slough is where my father had his fish camp. The river moved since then. Everything moves.', 'person']] },
      { on: 'near:1500', say: [['agnes', "Spruce Creek, Agnes. The whole village is down at the strip. Don't be nervous.", 'to']] },
      { on: 'arrived', say: [['elsie', 'Soft. Good. Arne always bounced.', 'person']] },
      {
        on: 'delivered',
        say: [
          ['agnes', 'Thank you for bringing her home.', 'person'],
          ['marge', "{to} says she's home. Agnes says the council is meeting tonight. I don't know what about."],
        ],
      },
      { on: 'failed', say: [['agnes', "Spruce Creek, Agnes. Gram is staying in town another week. She's not happy. Neither am I.", 'to']] },
    ],
    remember: { saved: 'Brought Elsie Esai home to {to} before freeze-up. The whole village met the plane.', lost: 'Elsie Esai waited in town another week.' },
  }),

  // ── The rival ────────────────────────────────────────────────────────────────────────────
  chapterOf({
    id: 'royce-hunters',
    arc: 'rival',
    title: "Royce's lost hunters",
    kind: 'search',
    customer: 'troopers',
    pay: 900,
    post: 'radio',
    rescue: true,
    need: { all: ['turn-back'], day: 4, hours: [8, 12] },
    build(r, w) {
      const near = role(w, 'pass')
      const site = findSite(r, w, near)
      if (!site) return
      return built(w, {
        from: w.base,
        to: w.base,
        cargo: [passenger('Curt Fenske', 92, 'hypothermic', 'cold'), passenger('Wes Fenske', 80)],
        deadline: darkBy(w.now),
        search: { x: site.x, z: site.z, what: 'hunters', elt: false, smoke: true, near: near.id },
        vars: { near: near.name },
        notes: ['Curt & Wes Fenske, 2 days overdue.', `Dropped by Tulley above ${near.name}.`, 'Royce takes north side. Smoke. Orange.'],
      })
    },
    beats: [
      {
        on: 'call',
        say: [
          ['dahl', 'Spruce Creek base, Trooper Dahl.', 'sky'],
          ['marge', 'Morning, Pete. Go ahead.'],
          ['dahl', 'Two hunters, brothers, Curt and Wes Fenske out of Fairbanks. Royce Tulley dropped them on a bench above {near} for a five-day hunt. That was seven days ago. Royce went in yesterday and could not find them. Our helicopter is in the shop until Friday.', 'sky'],
          ['royce', "They weren't where I left them, Pete. They moved camp. I told them not to.", 'sky'],
          ['dahl', 'Royce is working the north side. If your pilot can take the benches south of {near}, the state pays standby.', 'sky'],
          ['marge', '{call}, your call. Look for smoke, or anything orange.'],
        ],
      },
      { on: 'takeoff', say: [['royce', "Two Alpha Kilo, Tulley. I'm on the north side at four thousand. You take the benches south of the pass. They'll be up high where they can see. That's what I'd do.", 'sky']] },
      { on: 'near:1400', say: [['royce', 'Anything? Me neither. Keep looking.', 'sky']] },
      {
        on: 'found',
        say: [
          ['rescued', "Over here! Oh, man. Curt's been shaking since last night. He went through the ice on a beaver pond. We ran out of food two days ago.", 'person'],
          ['rescued', "Take him first. I've got a fire. I can wait.", 'person'],
        ],
      },
      { on: 'unloaded', say: [['marge', "Base copies one home. Pete has the ambulance at the hangar. Go get the other one, {call}. The light's going."]] },
      { on: 'remaining:45', say: [['marge', "{call}, about forty-five minutes of light left. Don't get caught out there."]] },
      {
        on: 'delivered',
        say: [
          ['dahl', "Spruce Creek, Dahl. Both Fenskes are at the clinic. Curt's core temperature was ninety-two. One more night and we'd be having a different conversation.", 'sky'],
          ['royce', 'Two Alpha Kilo, Tulley. Thanks. I mean it. I put them there.', 'sky'],
        ],
      },
      {
        on: 'failed',
        say: [
          ['dahl', 'We will go in with the helicopter when it flies. They have another cold night ahead.', 'sky'],
          ['royce', 'My fault. That one is on me.', 'sky'],
        ],
      },
    ],
    sets: { saved: ['royce-owes'] },
    remember: {
      saved: 'Found the Fenske brothers above {near} after Royce lost them. Royce said thank you, out loud, on the radio.',
      lost: 'The Fenske brothers spent another night out above {near}.',
    },
  }),
  chapterOf({
    id: 'royce-down',
    arc: 'rival',
    title: "Tulley's down in the pass",
    kind: 'search',
    customer: 'troopers',
    pay: 850,
    post: 'radio',
    rescue: true,
    need: { all: ['mail-contract'], day: 15, hours: [10, 15] },
    build(r, w) {
      const near = role(w, 'pass')
      const site = findSite(r, w, near, 350, 1100)
      if (!site) return
      return built(w, {
        from: w.base,
        to: w.base,
        cargo: [passenger('Royce Tulley', 96, 'broken leg', 'leg')],
        deadline: darkBy(w.now),
        search: { x: site.x, z: site.z, what: 'plane', elt: true, smoke: false, near: near.id },
        vars: { near: near.name },
        notes: ['ELT on 121.5 below ' + near.name + '.', "Tulley's 185, 2 hrs overdue.", 'Snow in the pass. Listen.'],
      })
    },
    beats: [
      {
        on: 'call',
        effects: ['storm'],
        say: [
          ['fss', 'Attention all aircraft in the vicinity of {near}. An ELT on one twenty-one point five has been reported by an airliner overhead. Aircraft able to assist, contact Spruce Creek base.', 'sky'],
          ['marge', "{call}, that's Royce. He left {outpost} for town through {near} two hours ago and he isn't answering. Snow's in the pass. The Guard can't launch till it clears."],
        ],
      },
      { on: 'call', need: { all: ['mail-lost'] }, say: [['hank', "I don't care whose mail he flies. Go get him."]] },
      { on: 'call', need: { all: ['royce-owes'] }, say: [['marge', "He'd come for you. After the Fenske boys, he would."]] },
      { on: 'takeoff', say: [['hank', "Kid. If the pass is down, you come back. I mean it. One airplane in the rocks today is enough."]] },
      { on: 'near:900', say: [['marge', "Guard says the signal's steady. He's down close to you. Look on the flats below the pass."]] },
      {
        on: 'found',
        say: [
          ['royce', "About time. Leg's broke, I think. Bent my airplane, that's for sure.", 'person'],
          ['royce', "Don't tell Marge I was glad to see you.", 'person'],
        ],
      },
      { on: 'delivered', say: [['marge', "He's on his way to town in the ambulance. He told the medic you fly like a drunk moose. Then he cried. Don't tell him I told you."]] },
      { on: 'failed', say: [['dahl', 'Spruce Creek, Dahl. The Guard got Tulley out at first light. Hypothermic, broken leg. He is alive. He will lose some toes.', 'sky']] },
    ],
    remember: {
      saved: "Homed in on Royce Tulley's ELT below {near} and flew him out.",
      lost: 'Royce Tulley spent the night beside his wrecked One-Eighty-Five below {near}.',
    },
  }),

  // ── Last Light: the homestead ────────────────────────────────────────────────────────────
  chapterOf({
    id: 'homestead-supply',
    arc: 'homestead',
    title: 'Last Light order',
    kind: 'freight',
    customer: 'private',
    pay: 230,
    post: 'board',
    rescue: false,
    need: { all: ['first-mail'], day: 3, hours: [6, 12] },
    build: (_r, w) =>
      built(w, {
        from: w.base,
        to: role(w, 'homestead'),
        cargo: [
          { label: 'Stovepipe & damper', kind: 'crate', kg: 9, m3: 0.1 },
          { label: 'Groceries', kind: 'box', kg: 20, m3: 0.08 },
          { label: 'Chicken feed', kind: 'sack', kg: 23, m3: 0.07 },
          { label: 'Kerosene, 2 cans', kind: 'can', kg: 15, m3: 0.03, hazmat: true },
        ],
        deadline: at(dayOf(w.now) + 1, 18),
        notes: ['Haldane family.', 'Grass strip, short. Moose.', 'Ruth pays cash.'],
      }),
    beats: [
      {
        on: 'call',
        say: [['marge', "{call}, the Haldanes out at {to} sent an order in with the store. Stovepipe, groceries, chicken feed. It's on the board. {to}'s way out east. Grass strip, little short. Ruth's the one you'll talk to. Tom works up on the Slope, two weeks on, two off."]],
      },
      { on: 'near:1200', say: [['ruth', "Spruce Creek airplane, this is Ruth at {to}. I have you in sight. Strip's dry. There's usually a cow moose at the far end about now. Just so you know.", 'to']] },
      {
        on: 'arrived',
        say: [
          ['sadie', "Mom! It's not Arne! Are you the new Arne?", 'person'],
          ['ruth', "Sadie, let them get out of the airplane. Hi. Ruth Haldane. I'm sorry about Arne. He always stayed for coffee.", 'person'],
        ],
      },
      {
        on: 'delivered',
        set: ['met-haldanes'],
        say: [['ruth', 'Thank you. Tom gets home on the twentieth. The baby comes in November, and I will be in town way before then. Tom made me promise.', 'person']],
      },
      { on: 'failed', say: [['ruth', "Spruce Creek, Ruth at {to}. We're out of chicken feed. The chickens have opinions.", 'to']] },
    ],
    remember: { saved: 'Groceries and stovepipe to the Haldanes at {to}. Sadie asked if I was the new Arne.', lost: 'The Haldane order sat at the store.' },
  }),
  chapterOf({
    id: 'last-light-labor',
    arc: 'homestead',
    title: 'Night medevac from Last Light',
    kind: 'medical',
    customer: 'private',
    pay: 600,
    post: 'radio',
    rescue: true,
    need: { all: ['homestead-supply'], day: 17, hours: [20.5, 1.5] },
    build: (_r, w) =>
      built(w, {
        from: role(w, 'homestead'),
        to: w.base,
        cargo: [passenger('Ruth Haldane', 74, 'in labor', 'slow')],
        deadline: w.now + 120,
        notes: ['Six weeks early.', 'Lanterns on the strip.', 'Ambulance at our hangar.'],
      }),
    beats: [
      {
        on: 'call',
        effects: ['lanterns'],
        say: [
          ['sadie', "Is anybody there? Hello? This is Sadie at {from}. My mom says the baby's coming and it's too early. My dad's not here.", 'from'],
          ['marge', 'Sadie, this is Marge at Spruce Creek. You did exactly right, honey. Can your mom talk?'],
          ['ruth', "Marge. It's six weeks early. My water broke. They're four minutes apart. I can't do this out here.", 'from'],
          ['marge', "{call}, you heard. The ambulance will meet you at our hangar, we're the end of the road. Sadie, can you put lanterns along the strip? Both sides, like Christmas."],
          ['sadie', "Uh huh. Vern's coming on his four-wheeler. I'll do the lanterns.", 'from'],
        ],
      },
      { on: 'takeoff', when: 'dark', say: [['marge', "{short}, Sadie says the lanterns are out. Both sides. Land between them."]] },
      { on: 'near:1200', say: [['sadie', "I hear you! I hear the airplane! Mom, it's coming!", 'from']] },
      { on: 'pickup', say: [['vern', "Vern Iverson, from down the river. I'll stay with the girl. Go.", 'person']] },
      { on: 'loaded', say: [['ruth', "Go. Just go. Don't hit anything.", 'person']] },
      { on: 'airborne:5', say: [['ruth', "I'm breathing. I'm breathing. Keep flying.", 'person']] },
      { on: 'remaining:40', say: [['marge', "{call}, ambulance is at the hangar with the lights on. You'll see it."]] },
      { on: 'delivered', say: [['marge', 'Ambulance has her. Go get some sleep, {call}. I mean it.']] },
      { on: 'failed', say: [['marge', "{call}. Ruth had the baby at home. Vern's wife and Sadie helped. A little girl. The Guard is flying them both to town at first light. They're okay. By some miracle, they're both okay."]] },
    ],
    remember: {
      saved: 'Flew Ruth Haldane out of {from} at night by lantern light. A girl, four pounds eleven ounces.',
      lost: "Ruth Haldane's baby was born at {from} before anyone got there. Both made it.",
    },
  }),

  // ── Freeze-up ────────────────────────────────────────────────────────────────────────────
  chapterOf({
    id: 'winter-outfit',
    arc: 'freeze-up',
    title: "Elmer Pike's winter outfit",
    kind: 'haul',
    customer: 'private',
    pay: 1100,
    post: 'radio',
    rescue: false,
    need: { all: ['opening'], day: 26, hours: [7, 10] },
    build: (_r, w) =>
      built(w, {
        from: w.base,
        to: role(w, 'beach'),
        cargo: [
          { label: 'Barrel stove', kind: 'stove', kg: 38, m3: 0.16 },
          { label: 'White gas, 2 cans', kind: 'can', kg: 21, m3: 0.04, hazmat: true },
          ...Array.from({ length: 4 }, (): Load => ({ label: 'Dog food', kind: 'sack', kg: 23, m3: 0.07 })),
          { label: 'Chainsaw & bar oil', kind: 'box', kg: 14, m3: 0.06 },
          { label: 'Traps & wire', kind: 'crate', kg: 19, m3: 0.06 },
          { label: 'Flour, beans, coffee', kind: 'box', kg: 24, m3: 0.08 },
        ],
        deadline: at(dayOf(w.now) + 2, 16),
        vars: { trapper: 'Elmer Pike' },
        notes: ["Elmer Pike's winter outfit.", 'Barge froze in at the mouth.', 'Several loads. Arctic front in 2 days.'],
      }),
    beats: [
      {
        on: 'call',
        say: [
          ['marge', "{call}, I've got Elmer Pike on the cannery radio at {to}. His barge froze in at the mouth of the river. He needs his whole winter outfit or he walks out."],
          ['elmer', 'Stove, white gas, dog food, traps, the saw. Three loads, maybe four. I pay in marten in the spring, or cash now. Your choice.', 'to'],
          ['marge', "The arctic front comes in two days. After that nobody's landing on that beach until it's hard enough for skis."],
        ],
      },
      { on: 'unloaded', say: [['elmer', "That's another load in the cache. Keep them coming.", 'to']] },
      { on: 'remaining:300', effects: ['freeze'], say: [['fss', 'Area forecast update. Strong arctic front moving into the interior this evening. Temperatures falling well below zero. Gusty north winds.', 'sky']] },
      {
        on: 'delivered',
        say: [
          ['elmer', "That's the lot. I'm set till breakup. Tell Marge cash, I changed my mind.", 'person'],
          ['marge', "Elmer's set for winter. That's the last of it, hon. The country's closing."],
        ],
      },
      { on: 'failed', say: [['marge', "Elmer's walking down the beach to the cannery for the last boat out. He is mad as a wet cat."]] },
    ],
    remember: { saved: "Got Elmer Pike's winter outfit onto the beach at {to} before freeze-up.", lost: 'Elmer Pike gave up on wintering at {to}.' },
  }),
]
export const chapter = (id: string | undefined) => chapters.find((c) => c.id === id)
// Random rescue calls (scenarios.ts) that a chapter already tells: they wait for the season's end.
export const retold = ['pass-antibiotics', 'freeze-up']

// ── Scenes ───────────────────────────────────────────────────────────────────────────────
export type Cue = 'tick' | 'walk' | 'seated' | 'takeoff' | 'landed' | 'hard-landing' | 'stopped' | 'crash' | 'delivered'
export interface Scene {
  id: string
  on: Cue
  at?: Role // only here: where the airplane landed, stopped or stands, or where a job was delivered
  customer?: CustomerId // for 'delivered'
  need?: Need
  say?: Line[] // lines default to the speaker's radio; 'person' is someone standing beside you
  set?: string[]
  gives?: Upgrade // Hank hands it over for nothing
  note?: string // a card pinned on the office corkboard
  pay?: [number, string] // into the ledger
  weather?: { cue: 'storm' | 'freeze'; inMinutes: number }
  again?: number // minutes before it can play again; once if absent
}

export const scenes: Scene[] = [
  // The opening: the first morning, the walk-around, the start, the first flight.
  {
    id: 'prologue',
    on: 'tick',
    need: { none: ['prologue'], hours: [6, 21] },
    set: ['prologue'],
    say: [
      ['marge', "{call}, Spruce Creek. Morning, hon. That's Arne's callsign you're answering to now. Takes some getting used to. It does for me too. Coffee's on in the office."],
      ['hank', "Morning, kid. Hank. She's fueled, but you check it anyway, every time. Walk all the way around her. Drain the sumps, look at the oil, look at the prop for nicks, wiggle everything that moves. Those big tires want about eight pounds. He flew her thirty-six years and never once skipped the walk-around."],
    ],
  },
  {
    id: 'walkaround',
    on: 'walk',
    at: 'base',
    need: { all: ['prologue'], none: ['preflight'] },
    say: [['hank', "That's it. Start at the door and go around her the same way every time. Fabric on the bottom of the wings, look for tears. Struts, look for dents. You find something you don't like, you come get me. That's what I'm for."]],
  },
  {
    id: 'preflight',
    on: 'seated',
    at: 'base',
    need: { all: ['prologue'], none: ['preflight'] },
    set: ['preflight'],
    say: [['hank', "Okay, you're in. Fuel on. Mixture full rich. Couple shots of prime, she's cold. Mags on both. Crack the throttle about a quarter inch. Look outside, holler clear, and hit the starter. Watch that oil pressure. If it isn't up in thirty seconds, shut her down and come get me."]],
  },
  {
    id: 'first-takeoff',
    on: 'takeoff',
    need: { none: ['flown'] },
    set: ['flown'],
    say: [['hank', "Let the tail come up on its own. Don't horse it. She'll fly when she's ready. He always said she flies herself, you just keep her company."]],
  },
  {
    id: 'royce-intro',
    on: 'takeoff',
    need: { all: ['flown'], none: ['met-royce'] },
    set: ['met-royce'],
    note: 'TULLEY AIR, Otter Bar. Offer for Spruce Creek Air Service, N72AK, and the mail contract: $38,000. Good till freeze-up. R. Tulley',
    say: [
      ['royce', "Two Alpha Kilo, Tulley Air, {outpost}. So you're the one Arne left it to. Royce Tulley. Welcome to the country. My offer's in writing on Marge's desk. Fair price, too. Look at it again after your first winter."],
      ['marge', "Ignore him, hon. He's been trying to buy Arne out since nineteen seventy-nine."],
    ],
  },
  {
    id: 'hank-worry',
    on: 'stopped',
    at: 'base',
    need: { all: ['turn-back:saved'] },
    say: [['hank', "Lloyd's telling everybody you'll fly in anything. That's how you get a reputation. It's also how you get a headstone. Arne turned around a hundred times and nobody ever wrote a song about any of them. He died in bed at seventy-four. Think about it."]],
  },
  {
    id: 'logbook',
    on: 'stopped',
    at: 'base',
    need: { all: ['first-mail'] },
    say: [
      ['marge', "Welcome back. Logbook and ledger are on the counter. He wrote up every flight, every night. Squawk sheet's on the board. If she does anything funny, write it down. Hank reads it with his coffee."],
      ['hank', "And when you're done for the day, flip the sign on the door. If anybody needs us in the night, the radio will wake you."],
    ],
  },
  {
    id: 'bank',
    on: 'tick',
    need: { all: ['first-mail'], day: 1, hours: [9, 17] },
    set: ['bank'],
    note: 'Mr. Pruitt, First National: the account needs to show $5,000 by freeze-up or they want to talk about the hangar. Fly the work. M.',
    say: [['marge', "{short}, base. Mr. Pruitt from the bank called. Arne had the hangar up against a line of credit. They want five thousand in the account by freeze-up, or they want to talk about the hangar. I'm only telling you so you know. Fly the work, hon. That's all any of us can do."]],
  },
  {
    id: 'lloyd-pushed',
    on: 'landed',
    at: 'mine',
    need: { all: ['turn-back:saved'] },
    say: [['lloyd', "Here's the pilot who flies when the rest won't. I'll remember that when I need something.", 'person']],
  },
  {
    id: 'opening',
    on: 'tick',
    need: { all: ['first-mail', 'turn-back'], day: 6, hours: [17, 23] },
    set: ['opening'],
    say: [
      ['marge', "{call}, base. That's a week. Hank and I were just saying. You fly her a little like he did. Not all the way. A little."],
      ['hank', "She's running good. You're treating her right. Now the real work starts. Hunting season's on, and the radio's going to start calling at night."],
    ],
  },

  // Tamarack remembers.
  {
    id: 'danny-better',
    on: 'tick',
    need: { all: ['antibiotics:saved'], after: ['antibiotics', 1800], hours: [9, 18] },
    note: "Dinner at the Tamarack community hall Saturday. Agnes says it's not a question.",
    say: [['agnes', "Spruce Creek, Agnes at the clinic. Danny's home. He's eating everything in the house. There's a dinner at the community hall Saturday and my mom says you have to come. That's not a question."]],
  },
  {
    id: 'danny-medevac',
    on: 'tick',
    need: { all: ['antibiotics:lost'], after: ['antibiotics', 1440], hours: [9, 18] },
    say: [['agnes', "Spruce Creek, Agnes. Danny's in Anchorage. They say he'll be okay. I know you would have come if you could."]],
  },
  {
    id: 'royce-after-tamarack',
    on: 'tick',
    need: { all: ['antibiotics:saved'], after: ['antibiotics', 600], hours: [8, 20] },
    say: [['royce', "Two Alpha Kilo, Tulley. Heard you made {village} last night. You're either good or lucky. In this country it doesn't matter which, right up until it does."]],
  },
  {
    id: 'clinic-charter',
    on: 'tick',
    need: { all: ['elder-home:saved'], after: ['elder-home', 120], hours: [8, 20] },
    pay: [800, 'Tamarack clinic: winter charter retainer'],
    set: ['clinic-charter'],
    note: 'Tamarack council voted: the clinic charter stays with Spruce Creek, all winter.',
    say: [['marge', "{call}, Agnes says the council voted last night. The clinic charter stays with Spruce Creek, all winter. First check came with the mail. Arne would be proud of you, hon."]],
  },
  {
    id: 'agnes-regular',
    on: 'delivered',
    at: 'village',
    need: { all: ['met-agnes'] },
    again: 3 * 1440,
    say: [['agnes', "Thanks, Spruce Creek. Stop by the clinic if you want coffee. It's terrible, but it's hot.", 'person']],
  },

  // The rival: the mail contract, Royce's crash, what comes after.
  {
    id: 'mail-kept',
    on: 'tick',
    need: { all: ['royce-hunters'], none: ['mail-contract'], day: 13, hours: [10, 17], served: ['mail', 4] },
    set: ['mail-contract', 'mail-kept'],
    pay: [600, 'U.S. Mail: route contract renewal'],
    note: 'Postal contract renewed through spring. Royce bid 80 cents a pound. They kept us anyway. Reliability.',
    say: [['marge', "{call}, letter from the postal people. We keep the mail contract through spring. Royce bid it at eighty cents a pound and they kept us anyway. The letter says reliability. I'm framing it."]],
  },
  {
    id: 'mail-lost-sorry',
    on: 'tick',
    need: { all: ['royce-hunters:saved'], none: ['mail-contract'], day: 13, hours: [10, 17], under: ['mail', 4] },
    set: ['mail-contract', 'mail-lost'],
    say: [
      ['marge', "{call}, the postal people gave the mail contract to Tulley Air. Not enough runs on time, they said."],
      ['royce', "Spruce Creek, Tulley. I tried to pull my bid after the Fenske thing. Too late. I'm sorry. I mean that."],
    ],
  },
  {
    id: 'mail-lost',
    on: 'tick',
    need: { all: ['royce-hunters'], none: ['mail-contract'], day: 13, hours: [10, 17], under: ['mail', 4] },
    set: ['mail-contract', 'mail-lost'],
    say: [
      ['marge', "{call}, the postal people gave the mail contract to Tulley Air. Not enough runs on time, they said."],
      ['royce', "Spruce Creek, Tulley. Guess you heard about the mail. No hard feelings. Business is business."],
    ],
  },
  {
    id: 'royce-hospital',
    on: 'tick',
    need: { all: ['royce-down:saved'], after: ['royce-down', 1440], hours: [9, 18] },
    set: ['royce-friend'],
    note: "Royce called from the hospital: his hunting customers are ours till he's walking. Gave them our frequency.",
    say: [['marge', "{call}, Royce called from the hospital. He says his hunting customers are yours until he's walking. He gave them our frequency. And he says don't scratch his airplane, which I pointed out is in pieces in the pass."]],
  },
  {
    id: 'royce-selling',
    on: 'tick',
    need: { all: ['royce-down:lost'], after: ['royce-down', 2880], hours: [9, 18] },
    say: [['marge', "{call}. Royce is selling Tulley Air. He says he's done. His customers are calling here now. I don't feel good about it, and I don't think you should either, but there it is."]],
  },

  // Last Light remembers.
  {
    id: 'baby',
    on: 'tick',
    need: { all: ['last-light-labor:saved'], after: ['last-light-labor', 900], hours: [8, 20] },
    note: 'Margaret Haldane. 4 lb 11 oz. Mother and baby fine.',
    say: [['marge', "{call}. Tom called from town. It's a girl. Four pounds eleven ounces, and loud. They named her Margaret. Don't you say one word."]],
  },
  {
    id: 'baby-at-home',
    on: 'tick',
    need: { all: ['last-light-labor:lost'], after: ['last-light-labor', 1440], hours: [8, 20] },
    say: [['ruth', "Spruce Creek, Ruth Haldane, calling from town. We're fine. She's fine. Sadie wants you to know she did the lanterns perfect, and you should have seen them."]],
  },

  // The end of the season. One of these plays, depending on the account and who owes whom.
  {
    id: 'season-black',
    on: 'tick',
    need: { all: ['winter-outfit'], none: ['season-one'], after: ['winter-outfit', 600], hours: [9, 18], money: [5000] },
    set: ['season-one'],
    gives: 'skis',
    note: 'First National: account in good standing. Note renewed through spring.',
    say: [
      ['marge', "{call}. Mr. Pruitt called. The account's in the black. They'll carry us through the winter. Hon, we made it."],
      ['hank', "Then it's time to put her on skis. Bring her in the hangar."],
    ],
  },
  {
    id: 'season-royce',
    on: 'tick',
    need: { all: ['winter-outfit', 'royce-down:saved'], none: ['season-one'], after: ['winter-outfit', 600], hours: [9, 18], money: [-1e9, 5000] },
    set: ['season-one'],
    gives: 'skis',
    note: 'Note co-signed by R. Tulley, Tulley Air. "Don\'t make me regret it."',
    say: [
      ['marge', "{call}. The account came up short. Mr. Pruitt called."],
      ['royce', "Spruce Creek, Tulley. I talked to Pruitt this morning. I co-signed your note. Don't make me regret it. And don't thank me, either."],
      ['hank', "Well. Time to put her on skis."],
    ],
  },
  {
    id: 'season-hank',
    on: 'tick',
    need: { all: ['winter-outfit'], none: ['season-one', 'royce-down:saved'], after: ['winter-outfit', 600], hours: [9, 18], money: [-1e9, 5000] },
    set: ['season-one'],
    gives: 'skis',
    note: "Hank's boat and shop tools put up against the note. Don't argue with him. M.",
    say: [
      ['marge', "{call}. The account came up short. Hank put his boat and his shop tools up against the note. Don't argue with him. He already signed."],
      ['hank', "Arne did it for me in seventy-one. Now go get her on skis. We've got a winter to fly."],
    ],
  },

  // Anywhere, any time.
  {
    id: 'first-night',
    on: 'takeoff',
    need: { dark: true },
    say: [['marge', '{short}, it is dark out there. Arne said the trick to night flying in this country is not to do it. If you have to, keep it high and keep the river in sight.']],
  },
  {
    id: 'low-vis',
    on: 'takeoff',
    need: { weather: { visBelowKm: 3 } },
    again: 1440,
    say: [['hank', "Kid, Hank. Visibility's down. There is no job on that board worth flying into the side of a hill."]],
  },
  {
    id: 'hard',
    on: 'hard-landing',
    again: 2 * 1440,
    say: [['hank', 'Felt that one from the shop. The gear is bungees and steel tube, not magic. Write it on the squawk sheet if anything feels loose.']],
  },
  {
    id: 'crash',
    on: 'crash',
    again: 60,
    say: [
      ['hank', "Kid! Kid, you okay? Marge, call Pete."],
      ['hank', "Okay. Okay. Airplanes get fixed. People are harder. Stay with the airplane, we're coming."],
    ],
  },
  {
    id: 'bev-intro',
    on: 'landed',
    at: 'lodge',
    say: [['bev', "You must be the new Spruce Creek. Bev. I run this place. Coffee's always on and pie is three dollars. Arne paid two for thirty years and I'm not starting that again.", 'person']],
  },
  {
    id: 'joe-intro',
    on: 'landed',
    at: 'camp',
    say: [['joe', "You're the new one at Spruce Creek. Joe Nicolai, from {village}. Agnes is my wife's cousin, so be good to her. Silvers are still running, you want some to take back for Marge?", 'person']],
  },
  {
    id: 'royce-porch',
    on: 'landed',
    at: 'outpost',
    say: [['royce', "Well. Spruce Creek comes to visit. Coffee's not free here, but I'll make an exception the first time. Arne and I didn't agree on much. He was a good pilot. I'll say that.", 'person']],
  },
]
