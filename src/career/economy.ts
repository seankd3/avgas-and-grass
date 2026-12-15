// Money, prices and reputation. The ledger is the record of what happened; balances and
// standing are derived from it and from job history.
import type { CustomerId } from './cast'
import { cub, type Equipment } from './loadsheet'
import { damaged, estimate, intact, type State as Damage } from '../sim/damage'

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

// 1997 bush rates.
export const rates = {
  charterPerHour: 140, // Super Cub wet rate
  cruiseKmh: 145,
  handlingHours: 0.3, // loading, taxi and paperwork for each trip
  perKg: { mail: 0.55, freight: 0.8, mine: 1.0, fuel: 1.1, haul: 1.05, passenger: 0, medical: 0, search: 0 },
  perPassenger: 340,
  medicalCall: 420,
  searchCall: 650,
  hangarPerDay: 9,
  insurancePerDay: 15,
  overdraftPerDay: 0.0005,
}
// The world is drawn at reduced scale; fares are figured on the distances the strips stand for.
export const fareScale = 12

export interface Quote {
  kg: number
  passengers: number
  meters: number
  trips: number
  kind: keyof typeof rates.perKg
  urgent: boolean
  difficulty: number // 1 for a long gravel strip, up to ~1.6 for a short rough one
  weather: number // 1 in good weather, up to 1.5 when others won't fly
  standing: number // 0..100
}
export function fare(q: Quote) {
  const km = (q.meters / 1000) * fareScale
  const hours = q.trips * (2 * (km / rates.cruiseKmh) + rates.handlingHours)
  const base =
    hours * rates.charterPerHour +
    q.kg * rates.perKg[q.kind] +
    q.passengers * rates.perPassenger +
    (q.kind === 'medical' ? rates.medicalCall : 0) +
    (q.kind === 'search' ? rates.searchCall : 0)
  const repute = 0.9 + (q.standing / 100) * 0.25
  return Math.round(base * (q.urgent ? 1.35 : 1) * q.difficulty * q.weather * repute)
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
export interface Condition {
  airframe: number
  gear: number
  tires: number
  prop: number
  smoh: number // engine hours since major overhaul
  sinceInspection: number // hours since the last 100-hour inspection
  damage: Damage
}
// A new career's airplane. Copy its damage too: the flight model changes that in place.
export const delivered: Condition = { airframe: 0.94, gear: 0.9, tires: 0.72, prop: 0.95, smoh: 1460, sinceInspection: 71, damage: intact() }
export const tbo = 2000
export const engineHealth = (c: Condition) => clamp(1 - Math.max(0, c.smoh - 1200) / (tbo * 0.75), 0.25, 1)

export type Work = 'damage' | 'airframe' | 'gear' | 'tires' | 'prop' | 'overhaul' | 'inspection'
// Parts and labor in 1997 dollars, and how many hours Hank needs.
export function workOrder(c: Condition, w: Work) {
  const shop = 48 // $/h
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
    case 'inspection':
      return { cost: c.sinceInspection < 1 ? 0 : 420 + 5 * shop, hours: c.sinceInspection < 1 ? 0 : 5 }
  }
}
export function repaired(c: Condition, w: Work): Condition {
  switch (w) {
    case 'overhaul':
      return { ...c, smoh: 0 }
    case 'inspection':
      return { ...c, sinceInspection: 0 }
    case 'damage':
      return { ...c, damage: intact() }
    default:
      return { ...c, [w]: 1 }
  }
}
// What the squawk sheet asks for, worst first.
export function squawks(c: Condition): Work[] {
  const list: [Work, boolean][] = [
    ['damage', damaged(c.damage)],
    ['airframe', c.airframe < 0.85],
    ['gear', c.gear < 0.8],
    ['prop', c.prop < 0.85],
    ['tires', c.tires < 0.45],
    ['inspection', c.sinceInspection >= 100],
    ['overhaul', c.smoh >= tbo],
  ]
  return list.filter(([, due]) => due).map(([w]) => w)
}

// Landing loads: vertical speed at touchdown in m/s.
export function landingWear(c: Condition, sink: number, surface: 'strip' | 'rough'): Condition {
  return {
    ...c,
    gear: clamp(c.gear - Math.max(0, sink - 2.2) * 0.15, 0, 1),
    airframe: clamp(c.airframe - Math.max(0, sink - 3) * 0.2, 0, 1),
    tires: clamp(c.tires - (surface === 'rough' ? 0.006 : 0.0025), 0, 1),
  }
}
export const crashDamage = (c: Condition): Condition => ({
  ...c,
  airframe: Math.min(c.airframe, 0.18),
  gear: Math.min(c.gear, 0.25),
  prop: 0,
})
export const salvage = 3800

export const upgrades = {
  vgs: { name: 'Vortex generators', price: 1150, note: 'Slower stall, shorter takeoff roll' },
  pod: { name: 'Belly cargo pod', price: 2350, note: '70 kg more freight, out of the cabin' },
  gross: { name: 'Gross weight increase kit', price: 2900, note: '2000 lb gross: 113 kg more useful load' },
  longRange: { name: '25 gal tip tanks', price: 3100, note: `${cub.longRangeFuelL} L of fuel` },
} as const satisfies Record<keyof Equipment, { name: string; price: number; note: string }>
export type Upgrade = keyof typeof upgrades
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
