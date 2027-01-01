// N72AK compiled from its parts, checked against the PA-18-150 owner's handbook (Section I
// specifications: standard airplane at 1,750 lb gross, standard sea-level air) and the type
// certificate (1A2). Each check prints what it measured; the report's table is these numbers.
import { describe, expect, it } from 'vitest'
import { Plane } from '../src/flight'
import { compile, defaultLoad, envelope, massProperties } from '../src/sim/parts/compile'
import * as H from './handbook'

const results: Record<string, unknown> = {}
const note = (name: string, value: unknown) => {
  results[name] = value
  console.log('handbook', name, JSON.stringify(value))
}

describe('N72AK from its parts list', { timeout: 30_000 }, () => {
  it('weighs the handbook\'s standard empty weight, its centre of gravity inside the TCDS range when loaded', () => {
    const empty = massProperties(compile('Standard'), { pilot: 0, passenger: 0, baggage: 0, fuel: [0, 0], oil: 0, cargo: [] })
    note('empty', { lb: empty.weight, arm: empty.arm })
    // POH: 998 lb standard empty (on 8.00-4 tyres). The TCDS gives no empty-weight range; Super
    // Cubs weigh in between about +12 and +15 in.
    expect(empty.weight).toBeCloseTo(998, 0)
    expect(empty.arm).toBeGreaterThan(12)
    expect(empty.arm).toBeLessThan(15)
    // As the game flies it: one pilot, full tanks, on tundra tyres.
    const solo = massProperties(compile('Tundra'), defaultLoad())
    const [fwd, aft] = envelope(solo.weight)
    note('default loading', { lb: solo.weight, arm: solo.arm, fwd, aft })
    expect(solo.arm).toBeGreaterThan(fwd)
    expect(solo.arm).toBeLessThan(aft)
    // At gross with two aboard, baggage and full tanks.
    const g = H.gross().balance
    note('gross loading', g)
    expect(g.weight).toBeCloseTo(1750, 0)
    expect(g.within).toBe(true)
  })
  it('changes its weight, balance and handling when loaded: setLoad drives mass, centre of gravity and inertia', () => {
    const p = new Plane()
    const before = { mass: p.mass, arm: p.balance.arm }
    p.setLoad({ baggage: 22.7 })
    expect(p.mass - before.mass).toBeCloseTo(22.7, 3)
    expect(p.balance.arm).toBeGreaterThan(before.arm)
    // Burning the left tank moves the centre of gravity right, toward the full tank.
    p.setLoad({ fuel: [0, p.load.fuel[1]] })
    expect(p.cg[2]).toBeGreaterThan(0.01)
    // Tundra tyres weigh 41 lb more than the 8.00s.
    const tundra = p.mass
    p.wheels = 'Standard'
    expect(tundra - p.mass).toBeCloseTo(41 * 0.4536, 1)
  })
})

describe('PA-18-150 handbook figures at 1,750 lb, standard sea level', { timeout: 30_000 }, () => {
  it('stalls at 47 mph indicated flaps up and 43 with full flap, power off', () => {
    const clean = H.stall(H.gross(), 0),
      flaps = H.stall(H.gross(), 1)
    note('stall', { clean, flaps })
    expect(clean.stalled).toBeGreaterThan(0.5)
    expect(flaps.stalled).toBeGreaterThan(0.5)
    // Flaps up: the airspeed installation's error is fitted to this one (n72ak.ts, pitot).
    expect(Math.abs(clean.indicated - 47)).toBeLessThan(1.5)
    // Full flap: the independent check of the wing and flap, ±2 mph.
    expect(Math.abs(flaps.indicated - 43)).toBeLessThan(2)
    expect(flaps.calibrated).toBeLessThan(clean.calibrated - 2)
  })
  it('turns 2,350 to 2,450 rpm in a full-throttle static run (TCDS 1A2 item 5(a))', () => {
    const rpm = H.staticRun(H.gross())
    note('static rpm', rpm)
    expect(rpm).toBeGreaterThan(2350)
    expect(rpm).toBeLessThan(2450)
  })
  it('climbs 960 ft/min at 75 mph, ±10 %, near its best rate', () => {
    const rates = [60, 70, 75, 80, 90].map((mph) => H.climb(H.gross(), mph).rate)
    note('climb', { 60: rates[0], 70: rates[1], 75: rates[2], 80: rates[3], 90: rates[4] })
    expect(Math.abs(rates[2] / 960 - 1)).toBeLessThan(0.1)
    expect(rates[2]).toBeGreaterThan(Math.max(...rates) * 0.97)
  })
  it('cruises at 115 mph on 75 % power at 2,400 to 2,450 rpm, ±5 %', () => {
    const r = H.level(H.gross(), 0.75)
    note('cruise 75 %', r)
    expect(Math.abs(r.speed / 115 - 1)).toBeLessThan(0.05)
    expect(r.rpm).toBeGreaterThan(2350)
    expect(r.rpm).toBeLessThan(2500)
  })
  it('reaches 130 mph flat out, ±7 %', () => {
    const r = H.level(H.gross(), 1)
    note('top speed', r)
    expect(Math.abs(r.speed / 130 - 1)).toBeLessThan(0.07)
  })
  it('glides best near the handbook\'s 70 mph, about 9 to 1', () => {
    const speeds = [55, 60, 65, 70, 75, 80]
    const ratios = speeds.map((mph) => H.glide(H.gross(), mph).ratio)
    note('glide', Object.fromEntries(speeds.map((s, i) => [s, ratios[i]])))
    // The handbook gives the speed, not the ratio. Its top speed and glide speed together put the
    // best ratio near 10 (C_D0 ≈ 0.042 from 130 mph at 150 hp and 80 % propeller efficiency,
    // span efficiency 0.75): 8 to 11. At 70 mph it must be within 5 % of the best.
    const best = Math.max(...ratios)
    expect(best).toBeGreaterThan(8)
    expect(best).toBeLessThan(11)
    expect(ratios[speeds.indexOf(70)]).toBeGreaterThan(best * 0.95)
  })
  it('measures the final wheel release and the 50 ft crossing on a full-flap takeoff', () => {
    const r = H.takeoff(H.gross())
    note('take-off', r)
    expect(r.crash).toBe('')
    // The acceleration check uses true speed. The handbook only gives
    // distances, and the airspeed indicator reads low at high incidence.
    expect(Math.abs(r.to43 / 200 - 1)).toBeLessThan(0.15)
    // Missing events must fail too. Keep the original distance ceilings.
    expect(r.roll).toBeGreaterThan(0)
    expect(r.over).toBeGreaterThan(r.roll)
    expect(r.at50).toBeGreaterThan(0)
    expect(r.roll).toBeLessThan(2 * 200)
    expect(r.over).toBeLessThan(1.7 * 500)
  })
  it('stops in 350 ft from a full-flap touchdown with the brakes, ±30 %', () => {
    const p = H.gross()
    const r = H.landing(p)
    note('landing roll', r)
    expect(r.crash).toBe('')
    // First contact at low speed, close to three points, without a hard arrival.
    expect(r.touchdown).toBeGreaterThan(0)
    expect(r.touchdown).toBeLessThan(1.5)
    expect(r.speed).toBeLessThan(48)
    expect(Math.abs(r.pitch - p.gear.threePoint)).toBeLessThan(2 * Math.PI / 180)
    expect(Math.abs(r.roll / 350 - 1)).toBeLessThan(0.3)
  })
})
