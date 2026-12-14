// Authored adventures: the highlights between routine work. Each one is data: who calls, which
// places it plays out at (resolved from the world's strips), what has to be carried or found, and
// the beats of radio traffic and world changes that fire as it unfolds.
import type { CustomerId, SpeakerId } from './cast'
import { at, daylight, day as dayOf } from './clock'
import { tripCapacity, type CargoSpec, type Job, type Kind, type Search } from './missions'
import { stock } from './loadsheet'
import { distance, stripDistance, usable, type Place, type PlaceType } from './places'
import { between, pick, type Rng } from './rng'

// When a beat fires. `near:N` and `airborne:N` are metres and game minutes; `remaining:N` is
// minutes before the deadline; `unloaded` fires for each delivered item except the last.
// `pickup` is landing where the load waits, `arrived` is landing at the destination with some of
// it aboard, and `returned` is landing back at the origin with it still aboard: a turn-back.
export type Trigger =
  | 'call' | 'accepted' | 'loaded' | 'takeoff' | 'landed' | 'found' | 'unloaded' | 'delivered' | 'failed'
  | 'pickup' | 'arrived' | 'returned'
  | `near:${number}` | `airborne:${number}` | `remaining:${number}`
// Where a line is transmitted from, for signal strength: the base station, the job's places,
// the search site, a strong far-off station, or spoken in person beside the player.
export type From = 'base' | 'to' | 'from' | 'site' | 'sky' | 'person'
export type Line = [SpeakerId, string, From?]
// `flares` lights the destination strip; `lanterns` lights the strip where the load waits.
export type Effect = 'storm' | 'flares' | 'camp' | 'freeze' | 'lanterns'
// What the story must already hold for something to happen. Flags are story facts (see plot.ts);
// days count from the start of the story; `served` counts jobs done right for a customer.
export interface Need {
  all?: string[]
  none?: string[]
  any?: string[]
  day?: number
  until?: number
  hours?: [number, number] // may wrap past midnight
  after?: [string, number] // at least this many minutes after a flag was set
  dark?: boolean
  money?: [number, number?] // at least, and below
  served?: [CustomerId, number]
  under?: [CustomerId, number] // served fewer than
  weather?: { visBelowKm?: number; windAboveKt?: number }
}
export interface Beat {
  on: Trigger
  say?: Line[]
  when?: 'dark' | 'light'
  effects?: Effect[]
  need?: Need // fires only when the story holds this
  set?: string[] // story flags this beat sets
  stand?: boolean // the job is called off without fault once this beat plays
}
export interface Built {
  from: Place
  to: Place
  cargo: Omit<CargoSpec, 'id' | 'job'>[]
  deadline: number
  search?: Search
  vars: Record<string, string>
  notes: string[]
}
export interface World {
  places: readonly Place[]
  base: Place
  now: number
  altitude: (x: number, z: number) => number
  crowd?: (x: number, z: number, r: number) => number // trees and buildings within r metres
}
export interface Scenario {
  id: string
  title: string
  kind: Kind
  customer: CustomerId
  pay: number
  minStanding: number
  hours: [number, number] // window when the call can come, game hours; may wrap past midnight
  chance: number // per day
  cooldownDays: number
  build(r: Rng, w: World): Built | undefined
  beats: Beat[]
  remember: { saved: string; lost: string; stood?: string }
}

const remote = (w: World, types: PlaceType[]) => {
  const ok = w.places.filter((p) => !p.home && usable(p))
  const fit = ok.filter((p) => types.includes(p.type))
  return fit.length ? fit : ok
}
const farthest = (w: World, list: Place[]) =>
  list.reduce<Place | undefined>((best, p) => (!best || distance(p, w.base) > distance(best, w.base) ? p : best), undefined)

// A flat, open spot away from the strips where a Cub could get down: the kind of bench a lost
// party climbs to so it can be seen.
export function findSite(r: Rng, w: World, near: Place, min = 450, max = 1500) {
  let best: { x: number; z: number; score: number } | undefined
  for (let i = 0; i < 160; i++) {
    const a = r() * Math.PI * 2,
      d = between(r, min, max)
    const x = near.x + Math.cos(a) * d,
      z = near.z + Math.sin(a) * d
    const y = w.altitude(x, z)
    if (y < 3) continue // water
    if (w.places.some((p) => stripDistance(p, x, z) < 250)) continue
    let slope = 0
    for (const [dx, dz] of [[25, 0], [-25, 0], [0, 25], [0, -25], [60, 0], [0, 60]])
      slope = Math.max(slope, Math.abs(w.altitude(x + dx, z + dz) - y) / Math.hypot(dx, dz))
    // Trees within a Cub's landing run rule a spot out; a few at the edges are fine.
    const trees = w.crowd ? w.crowd(x, z, 90) : 0
    const score = (slope > 0.09 ? 5 + slope : slope) + trees * 0.03 + r() * 0.01
    if (!best || score < best.score) best = { x, z, score }
  }
  return best
}

export const darkBy = (now: number) => {
  const { dusk } = daylight(now)
  const today = dayOf(now)
  return at(today, dusk)
}

export const scenarios: Scenario[] = [
  {
    id: 'pass-antibiotics',
    title: 'Antibiotics before the pass closes',
    kind: 'medical',
    customer: 'health',
    pay: 950,
    minStanding: 30,
    hours: [19.5, 1.5],
    chance: 0.45,
    cooldownDays: 6,
    build(r, w) {
      const to = farthest(w, remote(w, ['village', 'town']))
      if (!to) return
      const eta = Math.round(between(r, 95, 125))
      return {
        from: w.base,
        to,
        cargo: [
          { label: 'Ceftriaxone, keep from freezing', kind: 'cooler', kg: 7, m3: 0.05, fragile: true },
          { label: 'Pediatric oxygen', kind: 'bottle', kg: 11, m3: 0.03 },
        ],
        deadline: w.now + eta,
        vars: { patient: 'the Evan boy', aide: 'Agnes' },
        notes: ['Snow closing the pass.', 'Strip lit by trucks.', 'Cooler must not freeze.'],
      }
    },
    beats: [
      {
        on: 'call',
        effects: ['storm'],
        say: [
          ['agnes', 'Spruce Creek, Spruce Creek, this is Agnes at the {to} clinic. You there, Marge?', 'to'],
          ['marge', 'Go ahead, Agnes.'],
          ['agnes', "I got a little boy here, six years old. Fever's a hundred and four and his breathing is real bad. The doctor in Anchorage says start him on ceftriaxone tonight, and I don't have any. Medevac won't come, they say the weather.", 'to'],
          ['marge', "Copy, Agnes. Stand by. {call}, you hear all that? There's a cooler on my counter with the medicine. Snow's supposed to close the pass about {time}. Your call, hon. Nobody'll think less of you."],
        ],
      },
      { on: 'loaded', say: [['marge', "Cooler's aboard? Keep it off the floor, it can't freeze. I'll tell Agnes you're coming."]] },
      { on: 'takeoff', when: 'dark', effects: ['flares'], say: [['marge', '{short}, Spruce Creek. Agnes says they put the trucks at both ends of the strip with the headlights on. Land between them.']] },
      { on: 'takeoff', when: 'light', say: [['marge', "{short}, Spruce Creek. Agnes'll be at the strip. Watch the pass."]] },
      { on: 'airborne:9', say: [['fss', 'Pilot report. Moderate turbulence and snow showers at the pass, visibility one mile or less, lowering.', 'sky']] },
      { on: 'remaining:35', say: [['agnes', "Spruce Creek, Agnes. His fever's still going up. Tell your pilot please hurry.", 'to']] },
      { on: 'near:900', say: [['agnes', "I hear an airplane! Is that you? Wind's out of the north, kind of gusty. We're at the end of the strip.", 'to']] },
      {
        on: 'delivered',
        say: [
          ['agnes', "I got it. I got it. Thank you. I'm starting the IV right now.", 'person'],
          ['marge', "Good job, {call}. Stay put tonight if you want. Nobody's flying back through that."],
        ],
      },
      { on: 'failed', say: [['marge', "{call}, Spruce Creek. Agnes called. The pass is closed. They're keeping him going till morning. That's not on you."]] },
    ],
    remember: {
      saved: 'Flew antibiotics into {to} ahead of the snow. The Evan boy pulled through.',
      lost: 'The antibiotics never reached {to} before the pass closed.',
    },
  },
  {
    id: 'overdue-hunters',
    title: 'Overdue hunting party',
    kind: 'search',
    customer: 'troopers',
    pay: 1400,
    minStanding: 35,
    hours: [8, 15],
    chance: 0.35,
    cooldownDays: 7,
    build(r, w) {
      const near = pick(r, remote(w, ['bar', 'strip', 'camp']))
      if (!near) return
      const site = findSite(r, w, near)
      if (!site) return
      return {
        from: w.base,
        to: w.base,
        cargo: [
          { label: 'Dale Whitcomb (bad ankle)', kind: 'passenger', kg: 95, m3: 0, passenger: true, name: 'Dale Whitcomb' },
          { label: 'Gary Lunde', kind: 'passenger', kg: 88, m3: 0, passenger: true, name: 'Gary Lunde' },
        ],
        deadline: darkBy(w.now),
        search: { x: site.x, z: site.z, what: 'hunters', elt: false, smoke: true, near: near.id },
        vars: { near: near.name },
        notes: ['Two moose hunters, 4 days overdue.', `Last known: drainage above ${near.name}.`, 'Look for smoke. Back before dark.'],
      }
    },
    beats: [
      {
        on: 'call',
        say: [
          ['dahl', 'Spruce Creek base, Trooper Dahl.'],
          ['marge', 'Morning, Pete. Go ahead.'],
          ['dahl', "Two moose hunters out of {near}, Dale Whitcomb and Gary Lunde. They're four days overdue on a three-day hunt. Boat's still on the bar, no sign of them. Our helicopter's down for maintenance till tomorrow. If your pilot could take a look up the drainage above {near}, we'd appreciate it."],
          ['marge', "{call}, you copy that? Troopers pay standby rates. They'd have a fire going if they can. Look for smoke."],
        ],
      },
      { on: 'takeoff', say: [['ray', "{short}, this is Ray Haskins. I know Dale. If he's hurt, he'll get up high where he can be seen. Look on the benches, not down in the brush."]] },
      { on: 'near:1300', say: [['marge', "{short}, base. Pete says they'll have an orange tarp. Dale always packs one."]] },
      {
        on: 'found',
        say: [
          ['rescued', "Oh thank God. Thank God. Dale's ankle is busted, he can't put weight on it. We ran out of food two days ago.", 'person'],
          ['rescued', 'I know your plane only takes one. Take Dale first. I can wait.', 'person'],
        ],
      },
      { on: 'unloaded', say: [['marge', 'Base copies one home. Go get the other one, {call}. Light is going.']] },
      { on: 'remaining:45', say: [['marge', '{call}, about forty-five minutes of light left. Do not get caught out there.']] },
      { on: 'delivered', say: [['dahl', "Spruce Creek, Dahl. Both hunters are at the clinic. Doc says Dale keeps his foot. Hell of a job."]] },
      { on: 'failed', say: [['dahl', "We'll go in with the helicopter at first light. They've got a cold night ahead of them."]] },
    ],
    remember: {
      saved: 'Found Dale Whitcomb and Gary Lunde on a bench above {near} and flew them out.',
      lost: 'Whitcomb and Lunde spent a fifth night out above {near}.',
    },
  },
  {
    id: 'fish-camp-medevac',
    title: 'Medevac from fish camp at dusk',
    kind: 'medical',
    customer: 'health',
    pay: 780,
    minStanding: 15,
    hours: [17, 19.5],
    chance: 0.4,
    cooldownDays: 5,
    build(r, w) {
      const camp = pick(r, remote(w, ['bar', 'camp']))
      if (!camp) return
      return {
        from: camp,
        to: w.base,
        cargo: [{ label: 'Ada Nicolai (deep cut)', kind: 'passenger', kg: 64, m3: 0, passenger: true, name: 'Ada Nicolai' }],
        deadline: darkBy(w.now) + 15,
        vars: { patient: 'Ada' },
        notes: ['Fish camp on the bar.', 'Woman cut badly cleaning fish.', 'Too dark to land there after dusk.'],
      }
    },
    beats: [
      {
        on: 'call',
        effects: ['camp'],
        say: [
          ['joe', 'Anybody on this channel, this is Joe Nicolai at our fish camp on {from}. Anybody hear me?', 'from'],
          ['marge', 'Joe, this is Spruce Creek. Go ahead.'],
          ['joe', "My wife cut her hand real bad cleaning fish. Real deep. We got it wrapped tight but it keeps bleeding through. Can somebody come get her? The bar's good and dry, we cleared the drift off it.", 'from'],
          ['marge', "{call}, the Nicolai camp is on the {from} bar. You've got till about {time} before it's too dark to land there. I'll call the clinic."],
        ],
      },
      { on: 'takeoff', say: [['marge', "Clinic says keep her arm up and keep her warm. The health aide will meet you at the strip."]] },
      { on: 'near:900', say: [['joe', "I hear you! I'm putting more wood on the fire so you can see the wind.", 'from']] },
      { on: 'landed', say: [['joe', "She's ready. Watch out for the soft spot down by the water.", 'person']] },
      { on: 'loaded', say: [['joe', 'Thank you. You take good care of her.', 'person']] },
      { on: 'remaining:20', say: [['marge', "It's getting dark out there, {call}. Don't push it."]] },
      { on: 'delivered', say: [['marge', "Clinic's got her. Eleven stitches and two units of blood. Joe says he owes you a winter's worth of smoked salmon."]] },
      { on: 'failed', say: [['marge', "Joe says she's stable. They'll bring her down in the skiff at first light. Long night for them."]] },
    ],
    remember: {
      saved: 'Flew Ada Nicolai out of fish camp at dusk. Joe sent down a box of smoked salmon.',
      lost: 'Ada Nicolai waited out the night at fish camp.',
    },
  },
  {
    id: 'elt-downed-cub',
    title: 'ELT on 121.5',
    kind: 'search',
    customer: 'troopers',
    pay: 1250,
    minStanding: 40,
    hours: [9, 17],
    chance: 0.3,
    cooldownDays: 8,
    build(r, w) {
      const near = farthest(w, remote(w, ['strip', 'bar', 'mine', 'lodge']))
      if (!near) return
      const site = findSite(r, w, near, 350, 1100)
      if (!site) return
      return {
        from: w.base,
        to: w.base,
        cargo: [{ label: 'Mike Sorensen (broken wrist)', kind: 'passenger', kg: 84, m3: 0, passenger: true, name: 'Mike Sorensen' }],
        deadline: darkBy(w.now),
        search: { x: site.x, z: site.z, what: 'plane', elt: true, smoke: false, near: near.id },
        vars: { near: near.name },
        notes: ['ELT on 121.5 near ' + near.name + '.', 'Sorensen PA-18, overdue 1 hr.', 'Listen: louder when close.'],
      }
    },
    beats: [
      {
        on: 'call',
        say: [
          ['fss', 'Attention all aircraft in the vicinity of {near}. An ELT signal on one twenty-one point five has been reported by an overflying airliner. Aircraft able to assist, contact Spruce Creek base.', 'sky'],
          ['marge', "{call}, Spruce Creek. That's got to be Mike Sorensen. He was due in from {near} an hour ago and he's not answering. You'll hear the ELT on your radio. It gets louder the closer you get."],
        ],
      },
      { on: 'takeoff', say: [['marge', "His wife's here at the counter. Just find him, okay?"]] },
      { on: 'near:700', say: [['marge', "{short}, base. Coast Guard says the signal's steady. He's down near you somewhere."]] },
      {
        on: 'found',
        say: [
          ['rescued', "Hey! Hey, over here. I'm okay, I think. Busted my wrist. Gust got me on short final and rolled her right over.", 'person'],
          ['rescued', "I shut off the ELT. Let's go home.", 'person'],
        ],
      },
      { on: 'delivered', say: [['marge', "He's home. His wife says thank you. She's crying too hard to say it herself, so I'm saying it for her."]] },
      { on: 'failed', say: [['dahl', "The Coast Guard Herc found Sorensen at first light. He's hypothermic, but he's alive."]] },
    ],
    remember: {
      saved: 'Homed in on an ELT near {near} and flew Mike Sorensen home.',
      lost: 'Mike Sorensen spent the night beside his wrecked plane near {near}.',
    },
  },
  {
    id: 'freeze-up',
    title: 'Race against freeze-up',
    kind: 'haul',
    customer: 'private',
    pay: 1650,
    minStanding: 20,
    hours: [7, 11],
    chance: 0.3,
    cooldownDays: 10,
    build(_r, w) {
      const to = farthest(w, remote(w, ['camp', 'strip', 'bar']))
      if (!to) return
      return {
        from: w.base,
        to,
        cargo: [
          { label: 'Barrel stove', kind: 'stove', kg: 38, m3: 0.16 },
          { label: 'White gas, 2 cans', kind: 'can', kg: 21, m3: 0.04, hazmat: true },
          ...Array.from({ length: 4 }, () => ({ label: 'Dog food', kind: 'sack' as const, kg: 23, m3: 0.07 })),
          { label: 'Chainsaw & bar oil', kind: 'box', kg: 14, m3: 0.06 },
          { label: 'Stovepipe & tin', kind: 'crate', kg: 11, m3: 0.12 },
          { label: 'Sled runners', kind: 'lumber', kg: 18, m3: 0.1 },
          { label: 'Traps & wire', kind: 'crate', kg: 19, m3: 0.06 },
          { label: 'Flour, beans, coffee', kind: 'box', kg: 24, m3: 0.08 },
          { label: 'Rifle shells & lamp mantles', kind: 'box', kg: 9, m3: 0.03 },
        ],
        deadline: at(dayOf(w.now) + 2, 17),
        vars: { trapper: 'Elmer Pike' },
        notes: ["Elmer Pike's winter outfit.", 'Barge never made it.', 'Three loads. Arctic front in 2 days.'],
      }
    },
    beats: [
      {
        on: 'call',
        say: [
          ['marge', "{call}, got a call from Elmer Pike. He's wintering at {to} again and his freight barge never made it up. He needs his whole outfit in before freeze-up. That's three loads at least. Weather service says the first real cold comes in two days."],
        ],
      },
      { on: 'unloaded', say: [['marge', "Elmer radioed. Says that's another load in the cache. Keep 'em coming."]] },
      { on: 'remaining:300', effects: ['freeze'], say: [['fss', 'Area forecast update. Strong arctic front moving into the interior this evening. Temperatures falling well below zero, gusty north winds.', 'sky']] },
      { on: 'delivered', say: [['marge', "Elmer's set for winter. He says he'll send marten skins down in the spring to settle up. I told him cash works too."]] },
      { on: 'failed', say: [['marge', "Elmer's walking down to the river to catch the last barge out. He is mad as a wet cat."]] },
    ],
    remember: {
      saved: "Got Elmer Pike's winter outfit into {to} before freeze-up.",
      lost: 'Elmer Pike gave up on wintering at {to}.',
    },
  },
]

// Routine jobs get short dispatcher traffic too.
export const routineBeats: Beat[] = [
  { on: 'accepted', say: [['marge', "It's on your board, {call}. {load}"]] },
  { on: 'remaining:45', say: [['marge', "{short}, {customer} is asking after their {title}. They need it by {time}."]] },
  { on: 'delivered', say: [['marge', 'Copy, {to} signed for it. {pay} on the books.']] },
  { on: 'failed', say: [['marge', '{customer} called. They found another way. Might be a while before they call us again.']] },
]

export const scenario = (id: string | undefined) => scenarios.find((s) => s.id === id)

// Whether today brings this scenario's call, and when. Deterministic per career seed and day.
export function scheduled(s: Scenario, r: Rng, dayNumber: number) {
  if (r() >= s.chance) return undefined
  const [a, b] = s.hours
  const span = (b - a + 24) % 24 || 24
  return at(dayNumber, a + r() * span)
}

export function instantiate(s: Scenario, b: Built, w: World, serial: number): Job {
  const id = 'wo' + serial
  return {
    id,
    serial,
    kind: s.kind,
    customer: s.customer,
    title: s.title,
    from: b.from.id,
    to: b.to.id,
    cargo: b.cargo.map((c, i) => ({ ...c, id: id + '-' + i, job: id })),
    pay: s.pay,
    posted: w.now,
    deadline: b.deadline,
    urgent: true,
    trips: Math.max(b.cargo.filter((c) => c.passenger).length, Math.ceil(b.cargo.reduce((t, c) => t + c.kg, 0) / tripCapacity(b.from, stock))),
    weather: { maxWindKt: 30, minVisKm: 1.5 },
    notes: b.notes,
    search: b.search,
    scenario: s.id,
    vars: b.vars,
    optional: true,
  }
}
