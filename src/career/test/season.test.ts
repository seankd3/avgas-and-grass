import { describe, expect, it } from 'vitest'
import { altitude, strips } from '../../land'
import { crashDamage, hullClaim, rates, salvage, workOrder } from '../economy'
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
  it('costs a careless pilot more than the shortcuts earn', () => {
    const net = (style: typeof careful) => [1997, 2004, 31, 8].reduce((t, seed) => t + run(seed, style, 60).end, 0)
    expect(net(careless)).toBeLessThan(net(careful))
  })
})

it('pays for a wreck from the hull policy, once, and raises the premium', () => {
  const c = new Career(fixture, freshState(3), { altitude: flat, story: false })
  const at = { mode: 'flight' as const, x: 0, z: -190, agl: 0, speed: 0, throttle: 0, touchdown: 0 }
  c.observe({ ...at, ground: false, speed: 40, agl: 50, crash: '' }, 2)
  const before = c.money
  c.observe({ ...at, ground: true, crash: 'wrecked' }, 0.1)
  expect(c.money).toBe(before - salvage)
  c.observe({ ...at, ground: true, crash: '' }, 0.1)
  expect(workOrder(crashDamage(c.state.plane), 'airframe').cost).toBeGreaterThan(5000)
  const nights = Math.floor(c.state.minutes / 1440)
  for (const w of hullClaim) c.repair(w)
  const slept = Math.floor(c.state.minutes / 1440) - nights
  expect(slept).toBeGreaterThan(0)
  expect(before - salvage - c.money).toBeLessThan((rates.hangarPerDay + rates.insurancePerDay * 1.5) * slept + rates.notePerWeek + rates.wagesPerWeek + 10)
  expect(c.state.ledger.some((e) => e.memo === 'Hangar rent & hull insurance' && e.amount === -(rates.hangarPerDay + rates.insurancePerDay * 1.5))).toBe(true)
  // Wearing the gear out afterwards is the pilot's own bill.
  c.state.plane.gear = 0.5
  const paid = c.money
  c.repair('gear')
  expect(paid - c.money).toBeGreaterThan(500)
  // Two wrecks are bad luck. The insurer won't pay for the third.
  const wreck = () => {
    c.observe({ ...at, ground: false, speed: 40, agl: 50, crash: '' }, 2)
    c.observe({ ...at, ground: true, crash: 'wrecked' }, 0.1)
    c.observe({ ...at, ground: true, crash: '' }, 0.1)
  }
  wreck()
  expect(c.state.claim).toEqual(hullClaim)
  wreck()
  expect(c.state.claim).toEqual([])
})
