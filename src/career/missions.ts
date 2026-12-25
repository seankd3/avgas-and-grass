// Routine paid work: the economic backbone. Each day's board is generated from the career seed,
// so the same career always sees the same slips.
import { customers, type CustomerId } from './cast'
import { at, day as dayOf } from './clock'
import { fare, rates, type Quote } from './economy'
import { cub, maxTakeoffKg, usefulPayload, type Equipment } from './loadsheet'
import { distance, usable, type Place, type PlaceType } from './places'
import { between, int, mix, pick, rng, weighted, type Rng } from './rng'

export type Kind =
  | 'mail' | 'freight' | 'mine' | 'hunter' | 'angler' | 'fuel' | 'clinic' | 'haul' | 'meat' | 'pickup'
  | 'medical' | 'search'
export type CargoKind =
  | 'sack' | 'crate' | 'box' | 'can' | 'drum' | 'cooler' | 'bottle' | 'duffel' | 'rifle' | 'rods'
  | 'passenger' | 'lumber' | 'stove' | 'meat'
export interface CargoSpec {
  id: string
  job: string
  drop?: string
  label: string
  kind: CargoKind
  kg: number
  m3: number
  fragile?: boolean
  hazmat?: boolean
  passenger?: boolean
  name?: string
  hurt?: 'leg' | 'arm' | 'cold' | 'slow' // how a passenger moves: limping, nursing an arm, chilled through, or just slowly
}
export interface Search {
  x: number
  z: number
  what: 'hunters' | 'plane'
  elt: boolean
  smoke: boolean
  near: string // place id the search is described from
}
export interface Job {
  id: string
  serial: number
  kind: Kind
  customer: CustomerId
  title: string
  from: string
  to: string
  cargo: CargoSpec[]
  pay: number
  posted: number
  deadline: number
  urgent: boolean
  trips: number
  weather: { maxWindKt: number; minVisKm: number }
  notes: string[]
  search?: Search
  available?: number // the load waits at the origin until this time
  returnDays?: number // books the return pickup when delivered
  circuit?: { second: string; home: string }
  scenario?: string
  vars?: Record<string, string>
  optional?: boolean // a radio call: nothing is held against you if you don't go
}

// Each first name with the build and voice of the person who carries it (src/career/people).
const given = {
  Dale: 'm', Gary: 'm', Wes: 'm', Earl: 'm', Norm: 'm', Curt: 'm', Lyle: 'm', Duane: 'm', Rick: 'm', Vern: 'm', Doug: 'm', Terry: 'm',
  Linda: 'f', Carol: 'f', Darlene: 'f', Sue: 'f', Joanne: 'f', Marlys: 'f', Pete: 'm', Arnie: 'm', Randy: 'm', Glen: 'm',
} as const
export const firstNames = Object.keys(given)
export const sexOf = (name: string): 'f' | 'm' | undefined => given[name.split(' ')[0] as keyof typeof given]
export const lastNames = ['Whitcomb', 'Lunde', 'Pruitt', 'Hagen', 'Sorensen', 'Tulley', 'Ostrander', 'Kessler', 'Brandt',
  'McAllister', 'Fenske', 'Iverson', 'Dahlquist', 'Petrie', 'Gustafson', 'Rasmussen', 'Nicolai', 'Esai', 'Demientieff']
export const person = (r: Rng) => pick(r, firstNames) + ' ' + pick(r, lastNames)

export interface Context {
  seed: number
  serial: number
  standing: number
  reputation: (c: CustomerId) => number
  kit: Equipment
  weather: number // fare multiplier: 1 calm, up to 1.5 when nobody else is flying
}

// How much one trip can carry out of a place with 60% fuel.
export function tripCapacity(from: Place, kit: Equipment) {
  const fuelL = cub.fuelL * 0.6
  const byStrip =
    maxTakeoffKg(from.length, { surface: from.surface, elevationM: from.y, temperatureC: 8, headwindMs: 0, engine: 0.9 }, kit) -
    cub.emptyKg - cub.pilotKg - fuelL * cub.avgasKgPerL
  const byCabin = cub.stations.rear.maxKg + cub.stations.baggage.maxKg + (kit.pod ? cub.stations.pod.maxKg : 0)
  return Math.max(40, Math.min(usefulPayload(fuelL, kit), byStrip, byCabin))
}

export function difficulty(p: Place) {
  const short = Math.max(0, Math.min(0.4, (320 - p.length) / 450))
  const rough = { tundra: 0.18, sand: 0.18, rock: 0.15, ice: 0.1, snow: 0.12, grass: 0.06, dirt: 0.05, gravel: 0, paved: 0, water: 0 }[p.surface]
  return 1 + short + rough
}

// Only a place of the right kind will do. A world without one simply doesn't get the job.
export function chooseDest(r: Rng, places: readonly Place[], types: readonly PlaceType[]) {
  const fit = places.filter((p) => !p.home && usable(p) && types.includes(p.type))
  return fit.length ? pick(r, fit) : undefined
}
// Who a job is really for, by what lives at the place.
const settled: PlaceType[] = ['village', 'town', 'lodge', 'camp', 'homestead', 'outpost'] // someone there to buy groceries
const moose: PlaceType[] = ['bar', 'strip', 'camp', 'outpost'] // river and brush country
const fuelCaches: PlaceType[] = ['mine', 'glacier', 'mountain', 'strip'] // the placer company's prospecting fuel
const cabins: PlaceType[] = ['homestead', 'camp', 'bar', 'beach', 'strip'] // ground someone could build on

type Draft = Omit<Job, 'id' | 'serial' | 'pay' | 'trips' | 'customer' | 'posted' | 'cargo'> & {
  cargo: Omit<CargoSpec, 'id' | 'job'>[]
  passengers?: number
}
interface Template {
  kind: Kind
  customer: CustomerId
  weight: number
  minRep: number
  make(r: Rng, places: readonly Place[], base: Place, posted: number): Draft | undefined
}

const sack = (kg: number) => ({ label: 'US Mail', kind: 'sack' as const, kg, m3: 0.04 + kg * 0.003 })
const box = (label: string, kg: number, fragile = false) => ({ label, kind: 'box' as const, kg, m3: 0.03 + kg * 0.0035, fragile })
const crate = (label: string, kg: number) => ({ label, kind: 'crate' as const, kg, m3: 0.05 + kg * 0.0028 })
const avgasCan = () => ({ label: 'Avgas 5 gal', kind: 'can' as const, kg: 16, m3: 0.028, hazmat: true })
const groceries = ['Groceries', 'Canned goods', 'Produce', 'Eggs, 30 doz', 'Coffee & flour', 'Pop, 6 cases']
const parts = ['Pump impeller', 'Hydraulic hoses', 'D8 track pins', 'Generator head', 'Sluice riffles', 'Welding rod']

const templates: Template[] = [
  {
    kind: 'mail', customer: 'mail', weight: 3, minRep: 0,
    make(r, places, base, posted) {
      const dest = chooseDest(r, places, ['village', 'town', 'lodge'])
      if (!dest) return
      const outbound = r() < 0.3
      const n = int(r, 2, 5)
      return {
        kind: 'mail', title: outbound ? 'Outbound mail' : 'Bypass mail & parcels',
        from: outbound ? dest.id : base.id, to: outbound ? base.id : dest.id,
        cargo: Array.from({ length: n }, () => sack(Math.round(between(r, 9, 23)))),
        deadline: at(dayOf(posted), 17), urgent: false,
        weather: { maxWindKt: 25, minVisKm: 3 },
        notes: [outbound ? 'Sacks at the post office shed.' : 'Postmaster signs for it.', 'Keep the sacks dry.'],
      }
    },
  },
  {
    kind: 'freight', customer: 'store', weight: 3, minRep: 0,
    make(r, places, base, posted) {
      const dest = chooseDest(r, places, settled)
      if (!dest) return
      const n = int(r, 2, 4)
      const cargo = Array.from({ length: n }, () => {
        const what = pick(r, groceries)
        return box(what, Math.round(between(r, 8, 22)), what.startsWith('Eggs'))
      })
      return {
        kind: 'freight', title: 'Store freight', from: base.id, to: dest.id, cargo,
        deadline: at(dayOf(posted) + int(r, 1, 2), 18), urgent: false,
        weather: { maxWindKt: 25, minVisKm: 3 },
        notes: cargo.some((c) => c.fragile) ? ['EGGS. Land soft.'] : ['Walt has the bill of lading.'],
      }
    },
  },
  {
    kind: 'mine', customer: 'mine', weight: 2, minRep: 0,
    make(r, places, base, posted) {
      const dest = chooseDest(r, places, ['mine'])
      if (!dest) return
      const cargo = [
        crate(pick(r, parts), Math.round(between(r, 24, 46))),
        box(pick(r, groceries), Math.round(between(r, 12, 20)), false),
        ...(r() < 0.5 ? [{ label: 'Propane, 20 lb', kind: 'bottle' as const, kg: 17, m3: 0.04, hazmat: true }] : []),
      ]
      return {
        kind: 'mine', title: 'Mining camp resupply', from: base.id, to: dest.id, cargo,
        deadline: at(dayOf(posted) + 1, 12), urgent: r() < 0.25,
        weather: { maxWindKt: 22, minVisKm: 5 },
        notes: ['Wash plant is down until the part arrives.', 'Lloyd meets you with the loader.'],
      }
    },
  },
  {
    kind: 'hunter', customer: 'guide', weight: 2, minRep: 10,
    make(r, places, base, posted) {
      const dest = chooseDest(r, places, moose)
      if (!dest) return
      const who = person(r)
      return {
        kind: 'hunter', title: 'Moose hunter drop-off', from: base.id, to: dest.id,
        cargo: [
          { label: who, kind: 'passenger', kg: Math.round(between(r, 78, 104)), m3: 0, passenger: true, name: who },
          { label: 'Duffel & tent', kind: 'duffel', kg: Math.round(between(r, 18, 27)), m3: 0.12 },
          { label: 'Rifle case', kind: 'rifle', kg: 6, m3: 0.03 },
        ],
        deadline: at(dayOf(posted) + 1, 12), urgent: false, returnDays: int(r, 3, 6),
        weather: { maxWindKt: 18, minVisKm: 5 },
        notes: [`Hunter: ${who}.`, 'Book the pickup at the drop-off.', 'No meat in the cabin without bags.'],
      }
    },
  },
  {
    kind: 'angler', customer: 'lodge', weight: 1, minRep: 0,
    make(r, places, base, posted) {
      const dest = chooseDest(r, places, ['bar', 'beach', 'lake', 'camp'])
      if (!dest) return
      const who = person(r)
      return {
        kind: 'angler', title: 'Silver salmon fisherman', from: base.id, to: dest.id,
        cargo: [
          { label: who, kind: 'passenger', kg: Math.round(between(r, 70, 98)), m3: 0, passenger: true, name: who },
          { label: 'Rod tube', kind: 'rods', kg: 4, m3: 0.02 },
          { label: 'Cooler', kind: 'cooler', kg: Math.round(between(r, 9, 16)), m3: 0.07 },
        ],
        deadline: at(dayOf(posted), 15), urgent: false, returnDays: int(r, 1, 2),
        weather: { maxWindKt: 18, minVisKm: 5 },
        notes: [`${who}, Kettle River Lodge guest.`, 'Silvers are running.'],
      }
    },
  },
  {
    kind: 'fuel', customer: 'mine', weight: 2, minRep: 0,
    make(r, places, base, posted) {
      const dest = chooseDest(r, places, fuelCaches)
      if (!dest) return
      return {
        kind: 'fuel', title: 'Fuel cache', from: base.id, to: dest.id,
        cargo: Array.from({ length: int(r, 4, 8) }, avgasCan),
        deadline: at(dayOf(posted) + 2, 18), urgent: false,
        weather: { maxWindKt: 25, minVisKm: 3 },
        notes: ['Hazmat. No passengers.', 'Stack the cans upwind of the strip.'],
      }
    },
  },
  {
    kind: 'clinic', customer: 'health', weight: 1, minRep: 30,
    make(r, places, base, posted) {
      const dest = chooseDest(r, places, ['village', 'town'])
      if (!dest) return
      return {
        kind: 'clinic', title: 'Clinic supplies', from: base.id, to: dest.id,
        cargo: [
          { label: 'Vaccine cooler', kind: 'cooler', kg: 8, m3: 0.05, fragile: true },
          box('Pharmacy', Math.round(between(r, 6, 14))),
        ],
        deadline: at(dayOf(posted), 16), urgent: true,
        weather: { maxWindKt: 25, minVisKm: 3 },
        notes: ['Flu vaccine. Do not freeze.', 'Health aide signs for it.'],
      }
    },
  },
  {
    kind: 'haul', customer: 'private', weight: 2, minRep: 15,
    make(r, places, base, posted) {
      const short = places.filter((p) => !p.home && usable(p) && cabins.includes(p.type)).sort((a, b) => difficulty(b) - difficulty(a))
      const dest = short.length ? short[Math.floor(r() * Math.min(2, short.length))] : undefined
      if (!dest) return
      const who = person(r)
      const cargo = [
        { label: 'Lumber, 2x6x6', kind: 'lumber' as const, kg: 34, m3: 0.11 },
        { label: 'Lumber, 2x6x6', kind: 'lumber' as const, kg: 34, m3: 0.11 },
        { label: 'Barrel stove', kind: 'stove' as const, kg: 38, m3: 0.16 },
        crate('Roofing tin', 29),
        box('Nails & hardware', 18),
      ]
      return {
        kind: 'haul', title: 'Cabin outfit', from: base.id, to: dest.id, cargo,
        deadline: at(dayOf(posted) + 3, 18), urgent: false,
        weather: { maxWindKt: 20, minVisKm: 5 },
        notes: [`${who} is building before snow.`, 'Short, rough strip. Light loads.'],
      }
    },
  },
  {
    kind: 'meat', customer: 'guide', weight: 1, minRep: 20,
    make(r, places, base, posted) {
      const from = chooseDest(r, places, moose)
      if (!from) return
      return {
        kind: 'meat', title: 'Moose meat haul', from: from.id, to: base.id,
        cargo: Array.from({ length: 4 }, (_, i) => ({
          label: ['Front quarter', 'Front quarter', 'Hind quarter', 'Hind quarter'][i],
          kind: 'meat' as const, kg: i < 2 ? 48 : 58, m3: 0.13,
        })),
        deadline: at(dayOf(posted) + 1, 18), urgent: false,
        weather: { maxWindKt: 22, minVisKm: 5 },
        notes: ['Game bags in the cooler box.', 'Bears around the kill site. Carry the shotgun.'],
      }
    },
  },
]

function finish(d: Draft, t: Template, ctx: Context, places: readonly Place[], posted: number, serial: number): Job {
  const from = places.find((p) => p.id === d.from)!,
    to = places.find((p) => p.id === d.to)!
  const id = 'wo' + serial
  const cargo = d.cargo.map((c, i) => ({ ...c, id: id + '-' + i, job: id }))
  const freight = cargo.filter((c) => !c.passenger).reduce((s, c) => s + c.kg, 0)
  const passengers = cargo.filter((c) => c.passenger).length
  const capacity = tripCapacity(from, ctx.kit)
  const trips = Math.max(passengers, Math.ceil(cargo.reduce((s, c) => s + c.kg, 0) / capacity))
  const quote: Quote = {
    kg: freight,
    meters: distance(from, to),
    trips,
    urgent: d.urgent,
    difficulty: Math.max(difficulty(from), difficulty(to)),
    weather: ctx.weather,
    standing: ctx.reputation(t.customer),
  }
  return { ...d, id, serial, customer: t.customer, posted, cargo, trips, pay: fare(quote) }
}

export function generateBoard(places: readonly Place[], dayNumber: number, ctx: Context): Job[] {
  const base = places.find((p) => p.home)
  if (!base) return []
  const r = rng(mix(ctx.seed, 'board', dayNumber))
  const posted = at(dayNumber, 6)
  const open = templates.filter((t) => ctx.reputation(t.customer) >= t.minRep)
  const jobs: Job[] = []
  const count = int(r, 4, 7)
  let serial = ctx.serial
  for (let tries = 0; jobs.length < count && tries < count * 4; tries++) {
    const t = weighted(r, open.map((o) => [o, o.weight] as const))
    const d = t.make(r, places, base, posted)
    if (!d) continue
    jobs.push(finish(d, t, ctx, places, posted, serial++))
  }
  return jobs
}

// The return leg booked when a hunter or fisherman is dropped off.
export function returnLeg(job: Job, now: number, serial: number, ctx: Context, places: readonly Place[]): Job {
  const id = 'wo' + serial
  const pickupDay = dayOf(now) + (job.returnDays ?? 3)
  const people = job.cargo.filter((c) => c.passenger)
  const r = rng(mix(ctx.seed, 'return', job.id))
  const cargo = [
    ...job.cargo.map((c, i) => ({ ...c, id: id + '-' + i, job: id })),
    ...(job.kind === 'hunter' && r() < 0.6
      ? [0, 1].map((i) => ({ id: id + '-m' + i, job: id, label: 'Moose quarter', kind: 'meat' as const, kg: 52, m3: 0.13 }))
      : []),
  ]
  const from = places.find((p) => p.id === job.to)!
  const trips = Math.max(people.length, Math.ceil(cargo.reduce((s, c) => s + c.kg, 0) / tripCapacity(from, ctx.kit)))
  return {
    ...job,
    id, serial, kind: 'pickup', title: (job.kind === 'hunter' ? 'Hunter' : 'Fisherman') + ' pickup',
    from: job.to, to: job.from, cargo, trips,
    posted: now, available: at(pickupDay, 9), deadline: at(pickupDay, 19), urgent: false,
    returnDays: undefined,
    pay: Math.round(job.pay * (cargo.length > job.cargo.length ? 1.25 : 1)),
    notes: [`${people.map((p) => p.name).join(', ')} waiting at ${from.name}.`, 'Do not leave them out there.'],
  }
}

export const describeCustomer = (c: CustomerId) => customers[c].name
export const totalKg = (job: Job) => job.cargo.reduce((s, c) => s + c.kg, 0)

// Monday's standing order. Both outbound loads leave home together. The second
// customer has a return shipment ready only after signing for the supplies.
export function valleyRun(places: Place[], day: number, serial: number): Job | undefined {
  const home = places.find(p => p.home)
  const [first, second] = places.filter(p => !p.home && usable(p) && settled.includes(p.type))
  if (!home || !second || day % 7 !== 1) return
  const id = 'wo' + serial
  // Once round all three legs, billed as the single trip it is; three sets of paperwork.
  const round = distance(home, first) + distance(first, second) + distance(second, home)
  const pay = fare({
    kg: 148, meters: round / 2, trips: 1, urgent: false, difficulty: Math.max(difficulty(first), difficulty(second)), weather: 1, standing: 50,
  }) + 2 * rates.perTrip
  return {
    id, serial, kind: 'freight', customer: 'store', title: 'Valley supply circuit',
    from: home.id, to: first.id, posted: at(day, 6), deadline: at(day + 1, 18),
    urgent: false, trips: 3, pay, weather: { maxWindKt: 22, minVisKm: 4 },
    notes: [`Crate to ${first.name}, food to ${second.name}. Bring their returns home.`],
    circuit: { second: second.id, home: home.id },
    cargo: [
      { ...crate('Crate', 68), id: id + '-1', job: id, drop: first.id },
      { ...box('Food', 42), id: id + '-2', job: id, drop: second.id },
    ],
  }
}
