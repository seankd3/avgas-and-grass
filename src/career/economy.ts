// Money, prices and reputation. The ledger is the record of what happened; balances and
// standing are derived from it and from job history.
import type { CustomerId } from './cast'
import { cub, type Equipment } from './loadsheet'
import { damaged, estimate, intact, type State as Damage } from '../sim/damage'
import { capacity } from '../systems/electrics'
import { diagnoseSystems, healthy, readWear, serviceSystem, type ServiceJob, type ServiceTarget, type SystemsWear } from '../systems/maintenance'
import type { PlaceType } from './places'
import { worldScale } from './scale'

export interface Entry {
  at: number // game minutes
  amount: number // dollars, negative for costs
  memo: string
}
export const openingBalance = 2400

export const balance = (ledger: readonly Entry[]) => Math.round(ledger.reduce((t, e) => t + e.amount, 0) * 100) / 100

// Keep saves small: fold all but the latest entries into one brought-forward line.
export function compact(ledger: readonly Entry[], keep = 300): Entry[] {
  if (ledger.length <= keep) return [...ledger]
  const old = ledger.slice(0, ledger.length - keep)
  return [
    { at: old[old.length - 1].at, amount: balance(old), memo: 'Balance brought forward' },
    ...ledger.slice(-keep),
  ]
}

export interface Outcome {
  customer: CustomerId
  place: string // destination place id
  delta: number // reputation change
}
export const startingStanding = 50
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))
export function reputation(history: readonly Outcome[], customer: CustomerId) {
  return history.filter((h) => h.customer === customer).reduce((r, h) => clamp(r + h.delta, 0, 100), startingStanding)
}
export function trust(history: readonly Outcome[], place: string) {
  return history.filter((h) => h.place === place).reduce((r, h) => clamp(r + h.delta, 0, 100), startingStanding)
}
export function standing(history: readonly Outcome[]) {
  const recent = history.slice(-40)
  return recent.reduce((r, h) => clamp(r + h.delta * 0.6, 0, 100), startingStanding)
}

// 1997 bush rates. Alaska Fish and Game told hunters in 1991 to expect $120 to $300 an hour for a charter,
// with the empty legs billed too. A small Cub at $165 an hour, fuel included, is an estimate inside
// that. An hour of fares takes only a quarter hour of flying here (scale.ts), so the avgas the pilot
// never burns, about $25, is taken back off. Everything else here is an estimate as well.
export const rates = {
  charterPerHour: 140,
  cruiseKmh: 145,
  minimumHours: 0.5, // of block time, however short the hop
  perTrip: 20, // loading, tying down and signing for it
  perKg: 0.12, // lifting it twice
  hangarPerDay: 9,
  wagesPerWeek: 210, // Marge, thirty hours at $7
  notePerWeek: 115, // the hangar's note, every Monday: about $24,000 over five years at 9.5%
  overdraftPerDay: 0.0005,
}

export interface Quote {
  kg: number
  meters: number // one way
  trips: number
  urgent: boolean
  difficulty: number // 1 for a long gravel strip, up to ~1.6 for a short rough one
  weather: number // 1 in good weather, up to 1.5 when others won't fly
  standing: number // 0..100
}
export function fare(q: Quote) {
  const km = (q.meters / 1000) * worldScale
  const hours = Math.max(rates.minimumHours, (q.trips * 2 * km) / rates.cruiseKmh)
  const base = hours * rates.charterPerHour * q.difficulty + q.trips * rates.perTrip + q.kg * rates.perKg
  const repute = 0.9 + (q.standing / 100) * 0.25
  return Math.round(base * (q.urgent ? 1.35 : 1) * q.weather * repute)
}

// Pay on delivery after lateness and damage. Late freight loses value until the customer gives up.
export function settle(pay: number, posted: number, deadline: number, delivered: number, damage: number, urgent: boolean) {
  const late = Math.max(0, delivered - deadline)
  const window = Math.max(60, deadline - posted)
  const lateness = late ? Math.max(0, 1 - 0.25 - (0.75 * late) / Math.max(240, window * 0.5)) : 1
  const early = urgent && !late && deadline - delivered > window * 0.4 ? 1.1 : 1
  return Math.round(pay * lateness * early * Math.max(0, 1 - damage))
}
export const giveUpAfter = (posted: number, deadline: number, urgent: boolean, extended = 0) => {
  const base = deadline - extended
  return (urgent ? base : base + Math.max(240, (base - posted) * 0.5)) + extended
}

export function outcomeDelta(r: { late: boolean; damage: number; failed: boolean; urgent: boolean; abandoned?: boolean }) {
  if (r.abandoned) return -6
  if (r.failed) return r.urgent ? -18 : -12
  let d = r.urgent ? 7 : 4
  if (r.late) d = -3
  return Math.round(d - r.damage * 10)
}

// The airplane's condition. Each part is 0 (failed) to 1 (new); the engine wears by the hour.
// `damage` is what it has hit, part by part (src/sim/damage): the flight model flies with it.
// `wear` is its systems' wear by cause (src/systems/maintenance): the flight wears it in place, and
// the career keeps the copy that is saved.
export interface Condition {
  airframe: number
  gear: number
  tires: number
  prop: number
  smoh: number // engine hours since major overhaul
  sinceInspection: number // hours since the last 100-hour inspection
  damage: Damage
  wear: SystemsWear
  lineWater?: number // L of free water already past the gascolator (systems.fuel.water)
  charge?: number // Wh remaining in the battery (systems.electrics.charge); undefined = full capacity
  fuel?: [number, number] // L in the left and right wing tanks (systems.fuel.{left, right})
  rebuild?: Work[] // work on a wreck that its one bill has already paid for
}
// A new career's airplane. Copy its damage and wear too: the flight model changes them in place.
export const delivered: Condition = { airframe: 0.94, gear: 0.9, tires: 0.72, prop: 0.95, smoh: 1460, sinceInspection: 71, damage: intact(), wear: healthy() }
export const tbo = 2000
export const engineHealth = (c: Condition) => clamp(1 - Math.max(0, c.smoh - 1200) / (tbo * 0.75), 0.25, 1)

// Hank's systems work (src/systems/maintenance's jobs): parts in 1997 dollars, his hours, what
// the squawk sheet calls it and how it reads on the ledger.
export const service = {
  plugs: { title: 'SPARK PLUGS', parts: 24, hours: 1.5, memo: 'plugs pulled, cleaned, gapped and rotated' },
  alternator: { title: 'ALTERNATOR BELT', parts: 38, hours: 1, memo: 'alternator belt replaced and tensioned' },
  battery: { title: 'BATTERY', parts: 165, hours: 1, memo: 'Gill G-35 battery, replaced and charged' },
  'fuel-sump': { title: 'WATER IN FUEL', parts: 0, hours: 0.5, memo: 'sumps and gascolator drained' },
  'fuel-filter': { title: 'GASCOLATOR SCREEN', parts: 6, hours: 1, memo: 'gascolator screen cleaned, new bowl gasket' },
} as const satisfies Record<ServiceJob, { title: string; parts: number; hours: number; memo: string }>
export const isService = (w: Work): w is ServiceJob => w in service
// The systems target a work order services on the airplane: its own job, or all of them at the
// 100-hour, which Hank does as an annual.
export function serviceTarget(w: Work): ServiceTarget | undefined {
  return w === 'inspection' ? 'all' : isService(w) ? w : undefined
}
// The work done on a copy of the wear: the airplane's own record is never changed in place.
function serviced(wear: SystemsWear, target: ServiceTarget) {
  const copy = readWear(wear)
  return { wear: copy, done: serviceSystem(copy, target) }
}

function liveConditions(c: Condition) {
  return { charge: c.charge, line: c.lineWater ?? 0 }
}
// Charging a healthy flat battery is labor only; sulfation replaces the battery.
function serviceParts(c: Condition, job: ServiceJob) {
  if (job === 'battery' && c.wear.battery < 0.05) return 0
  return service[job].parts
}

export type Work = 'damage' | 'airframe' | 'gear' | 'tires' | 'prop' | 'overhaul' | 'inspection' | ServiceJob
const shop = 48 // $/h
// Parts and labor in 1997 dollars, and how many hours Hank needs.
export function workOrder(c: Condition, w: Work) {
  const order = priced(c, w)
  return c.rebuild?.includes(w) ? { ...order, cost: 0 } : order
}
function priced(c: Condition, w: Work) {
  switch (w) {
    case 'damage': {
      const e = estimate(c.damage)
      return { cost: e.cost, hours: e.hours }
    }
    case 'airframe': {
      const h = (1 - c.airframe) * 70
      return { cost: Math.round((1 - c.airframe) * 5200 + h * shop), hours: h }
    }
    case 'gear': {
      const h = (1 - c.gear) * 14
      return { cost: Math.round((1 - c.gear) * 1900 + h * shop), hours: h }
    }
    case 'tires':
      return { cost: c.tires > 0.98 ? 0 : 760 + 2 * shop, hours: c.tires > 0.98 ? 0 : 2 }
    case 'prop': {
      const h = c.prop > 0.98 ? 0 : 3
      return { cost: Math.round((1 - c.prop) * 2600 + h * shop), hours: h }
    }
    case 'overhaul':
      return { cost: c.smoh < 50 ? 0 : 14500, hours: c.smoh < 50 ? 0 : 40 }
    case 'inspection': {
      if (c.sinceInspection < 1) return { cost: 0, hours: 0 }
      // The labor of whatever systems work it finds is in the inspection's hours; parts are billed
      // only for diagnosed faults, matching what the squawk sheet reports.
      const due = systemsDue(c.wear, liveConditions(c))
      const parts = due.reduce((t, j) => t + serviceParts(c, j), 0)
      return { cost: 420 + 5 * shop + parts, hours: 5 }
    }
    default: {
      const due = systemsDue(c.wear, liveConditions(c)).includes(w)
      const liveEligible =
        due ||
        serviced(c.wear, w).done.length > 0 ||
        (w === 'fuel-sump' && (c.lineWater ?? 0) > 0) ||
        (w === 'battery' && c.charge !== undefined && c.charge < capacity(c.wear) - 1e-6)
      if (!liveEligible) return { cost: 0, hours: 0 }
      const s = service[w]
      return { cost: Math.round(serviceParts(c, w) + s.hours * shop), hours: s.hours }
    }
  }
}
export function repaired(c: Condition, w: Work): Condition {
  const next = mended(c, w)
  return c.rebuild ? { ...next, rebuild: c.rebuild.filter((r) => r !== w) } : next
}
function mended(c: Condition, w: Work): Condition {
  switch (w) {
    case 'overhaul':
      return { ...c, smoh: 0 }
    case 'inspection': {
      const next = { ...c, sinceInspection: 0, wear: serviced(c.wear, 'all').wear }
      delete next.lineWater
      delete next.charge
      return next
    }
    case 'damage':
      return { ...c, damage: intact() }
    case 'airframe':
    case 'gear':
    case 'tires':
    case 'prop':
      return { ...c, [w]: 1 }
    case 'battery': {
      const next = { ...c, wear: serviced(c.wear, 'battery').wear }
      delete next.charge
      return next
    }
    case 'fuel-sump': {
      const next = { ...c, wear: serviced(c.wear, 'fuel-sump').wear }
      delete next.lineWater
      return next
    }
    default:
      return { ...c, wear: serviced(c.wear, w).wear }
  }
}
// The systems work the airplane's wear and live charge/line state call for, worst first
// (in standard air: which jobs are due does not depend on the weather, only how they show).
export function systemsDue(wear: SystemsWear, live?: { charge?: number; line?: number }): ServiceJob[] {
  const findings = diagnoseSystems(wear, live).findings.sort((a, b) => b.severity - a.severity)
  return [...new Set(findings.map((f) => f.job))]
}
// What the squawk sheet asks for, worst first. When the 100-hour annual is due, it sits ahead
// of the individual systems jobs it includes so signing the top line gets the annual price.
export function squawks(c: Condition): Work[] {
  const list: [Work, boolean][] = [
    ['damage', damaged(c.damage)],
    ['airframe', c.airframe < 0.85],
    ['gear', c.gear < 0.8],
    ['prop', c.prop < 0.85],
    ['inspection', c.sinceInspection >= 100],
    ...systemsDue(c.wear, liveConditions(c)).map((j): [Work, boolean] => [j, true]),
    ['tires', c.tires < 0.45],
    ['overhaul', c.smoh >= tbo],
  ]
  return list.filter(([, due]) => due).map(([w]) => w)
}

// Avgas from a drum brings water and dirt aboard with it, per litre drawn: none from Hank's
// filtered drums at the base, a little from a town's fuel truck, more from a village's or a
// lodge's drums standing out in the weather. Water is litres per litre; sediment is the share of
// the gascolator screen it blocks. A full 60 L fill from a drum leaves about 0.025 L in the sumps,
// a quarter of what the gascolator traps, so it shows on the sump drain long before the engine coughs.
export const drumFuel: Record<PlaceType, { water: number; sediment: number }> = {
  base: { water: 0, sediment: 0 },
  town: { water: 0.00008, sediment: 0.0001 },
  village: { water: 0.0004, sediment: 0.0005 },
  lodge: { water: 0.0004, sediment: 0.0005 },
  outpost: { water: 0.0004, sediment: 0.0005 },
  mine: { water: 0.0006, sediment: 0.0008 },
  homestead: { water: 0.0006, sediment: 0.0008 },
  beach: { water: 0.0006, sediment: 0.0008 },
  glacier: { water: 0.0006, sediment: 0.0008 },
  mountain: { water: 0.0006, sediment: 0.0008 },
  camp: { water: 0.0006, sediment: 0.0008 },
  bar: { water: 0.0006, sediment: 0.0008 },
  strip: { water: 0.0006, sediment: 0.0008 },
  lake: { water: 0.0006, sediment: 0.0008 },
}
export function drumDose(type: PlaceType, liters: number) {
  const d = drumFuel[type]
  const l = Math.max(0, liters)
  return { water: d.water * l, sediment: d.sediment * l }
}

// Landing loads: vertical speed at touchdown in m/s. The struts soak up a firm arrival; what is left
// over bends metal, and grows with its square.
export function landingWear(c: Condition, sink: number, surface: 'strip' | 'rough'): Condition {
  return {
    ...c,
    gear: clamp(c.gear - Math.max(0, sink - 2.2) ** 2 * 0.15, 0, 1),
    airframe: clamp(c.airframe - Math.max(0, sink - 3) ** 2 * 0.2, 0, 1),
    tires: clamp(c.tires - (surface === 'rough' ? 0.006 : 0.0025), 0, 1),
  }
}
export const crashDamage = (c: Condition): Condition => ({
  ...c,
  airframe: Math.min(c.airframe, 0.18),
  gear: Math.min(c.gear, 0.25),
  prop: 0,
  rebuild: ['damage', 'airframe', 'gear', 'prop'],
})
export const wreckBill = 3800 // hauling it home and putting it right, all in one

export const upgrades = {
  vgs: { name: 'Vortex generators', price: 1150, note: 'Slower stall, shorter takeoff roll' },
  pod: { name: 'Belly cargo pod', price: 2350, note: '70 kg more freight, out of the cabin' },
  gross: { name: 'Gross weight increase kit', price: 2900, note: '2000 lb gross: 113 kg more useful load' },
  longRange: { name: '25 gal tip tanks', price: 3100, note: `${cub.longRangeFuelL} L of fuel` },
  // Judgement for a used pair in 1997, with new cables and bungees.
  skis: { name: 'Federal A2000A skis', price: 1450, note: 'For snow and ice. No brakes. Hank swaps wheels and skis at Spruce Creek, no charge' },
  // A used, resealed pair with the Super Cub rigging: judgement for 1997, from about $15,000 asked for
  // such a set today (barnstormers.com). Bare hulls go for far less, new ones for more.
  floats: { name: 'EDO 2000 straight floats', price: 9800, note: 'Rebuilt pair, 263 lb. Hank swaps wheels and floats at Spruce Creek, no charge' },
} as const satisfies Record<keyof Equipment | 'skis' | 'floats', { name: string; price: number; note: string }>
export type Upgrade = keyof typeof upgrades
export const forSale = (owned: readonly Upgrade[]) => (Object.keys(upgrades) as Upgrade[]).filter((u) => !owned.includes(u))
export const equipment = (owned: readonly Upgrade[]): Equipment => ({
  pod: owned.includes('pod'),
  gross: owned.includes('gross'),
  longRange: owned.includes('longRange'),
  vgs: owned.includes('vgs'),
})

// A weather extension is available once per order. Returning freight earns
// only the delivered share, without the urgent completion bonus.
export const holdMinutes = 120
export const minimumCeilingFt = 500
export function returnPay(pay: number, done: number, total: number, posted: number, deadline: number, now: number) {
  return settle(pay * done / total, posted, deadline, now, 0, false)
}
