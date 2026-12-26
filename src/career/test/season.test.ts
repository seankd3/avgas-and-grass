import { describe, expect, it } from 'vitest'
import { altitude, strips } from '../../land'
import { squawks, workOrder, wreckBill } from '../economy'
import { Career, freshState } from '../model'
import { placesFrom } from '../places'
import { season, styles } from '../season'
import { flat, places as fixture } from './fixtures'

// The full run is `npm run season`; this is a month on the shipped land.
const places = placesFrom(strips)
const [careful, , careless] = styles
const run = (seed: number, style = careful, days = 30) => season(places, altitude, seed, style, days)

describe('a month of work', () => {
  it('keeps the same books for the same seed', () => {
    expect(run(5, careful, 14)).toEqual(run(5, careful, 14))
  })
  it('gives a careful pilot a thin, steady living and never a red day', () => {
    for (const seed of [1997, 2004, 31]) {
      const s = run(seed)
      expect(s.crashes).toBe(0)
      expect(s.redDays, String(seed)).toBe(0)
      const net = (s.end - 2400) / s.days
      expect(net, String(seed)).toBeGreaterThan(20)
      expect(net, String(seed)).toBeLessThan(300)
      expect(Object.keys(s.jobs).length).toBeGreaterThanOrEqual(5)
    }
  })
  it('costs a careless pilot far more than the shortcuts earn, over whole seasons', () => {
    // One reckless season can get lucky, so this asks a dozen, and counts the repairs still owed.
    const seeds = Array.from({ length: 12 }, (_, i) => 500 + i * 13)
    const steady = seeds.map((s) => run(s, careful, 90).worth), wild = seeds.map((s) => run(s, careless, 90).worth)
    const mean = (v: number[]) => v.reduce((t, n) => t + n, 0) / v.length
    expect(mean(steady) - mean(wild)).toBeGreaterThan(10000)
    expect(mean(wild)).toBeLessThan(2400) // less than they started with
    expect(seeds.filter((_, i) => steady[i] > wild[i]).length).toBeGreaterThanOrEqual(10)
  })
})

it('charges one bill for a wreck and rebuilds the airplane for it, every time', () => {
  const c = new Career(fixture, freshState(3), { altitude: flat, story: false })
  const at = { mode: 'flight' as const, x: 0, z: -190, agl: 0, speed: 0, throttle: 0, touchdown: 0 }
  for (let wreck = 0; wreck < 3; wreck++) {
    c.observe({ ...at, ground: false, speed: 40, agl: 50, crash: '' }, 2)
    const before = c.money
    c.observe({ ...at, ground: true, crash: 'wrecked' }, 0.1)
    expect(c.money).toBe(before - wreckBill)
    c.observe({ ...at, ground: true, crash: '' }, 0.1)
    expect(squawks(c.state.plane)).toEqual(expect.arrayContaining(['airframe', 'gear', 'prop']))
    for (const w of ['airframe', 'gear', 'prop'] as const) {
      expect(workOrder(c.state.plane, w).cost).toBe(0)
      expect(c.repair(w)).toBe(true)
    }
    expect(c.state.plane).toMatchObject({ airframe: 1, gear: 1, prop: 1 })
    expect(c.state.ledger.some((e) => /^Hank: (airframe|gear|prop)/.test(e.memo))).toBe(false)
  }
  // Wearing the gear out afterwards is the pilot's own bill.
  c.state.plane.gear = 0.5
  const paid = c.money
  c.repair('gear')
  expect(paid - c.money).toBeGreaterThan(500)
})
