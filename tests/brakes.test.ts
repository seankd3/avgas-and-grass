// The brake key and the A button as a player works them: all or nothing, held to a stop.
import { describe, expect, it } from 'vitest'
import { Plane, kt, neutral, rad, step, type Wheels } from '../src/flight'
import { easeRudder } from '../src/gamepad'
import { strips } from '../src/land'

type Stop = { stick?: number; wheels?: Wheels; aside?: number; wind?: number }
// Up to `knots` as a player gets there, steering on the bumpers, then power off and the brakes held.
function stop(knots: number, { stick = 0, wheels = 'Tundra', aside = 0, wind = 0 }: Stop = {}) {
  const p = new Plane()
  p.wheels = wheels
  p.reset()
  if (aside) p.place(strips[0].x + aside, strips[0].z + 100, 0)
  p.weather.wind = { x: wind, y: 0, z: 0 }
  let foot = 0
  while (p.speed * kt < knots && p.time < 30) {
    const off = p.heading + 0.3 * p.yawRate
    foot = easeRudder(foot, Math.abs(off) < 0.02 ? 0 : -Math.sign(off), step)
    p.tick({ ...neutral, power: 1, rudder: foot })
  }
  const { heading, x, z } = p
  let lowest = p.pitch, turned = 0, t = 0
  for (; t < 20 && p.groundSpeed > 0.1; t += step) {
    foot = easeRudder(foot, 0, step)
    p.tick({ ...neutral, power: -1, pitch: stick, rudder: foot, brake: true, brakeLeft: 1, brakeRight: 1 })
    lowest = Math.min(lowest, p.pitch)
    turned = Math.max(turned, Math.abs(p.heading - heading) / rad)
  }
  return { p, t, lowest: lowest / rad, turned, far: Math.hypot(p.x - x, p.z - z) }
}

describe('the brake held to a stop', { timeout: 120_000 }, () => {
  it('stops the Cub straight and on its wheels, at any speed on the ground, the stick at rest or held back', () => {
    for (const wheels of ['Tundra', 'Standard'] as const)
      for (const stick of [0, 1])
        for (const knots of [5, 10, 20, 30, 40]) {
          const r = stop(knots, { stick, wheels }), name = `${wheels} ${knots} kt, stick ${stick}`
          expect(r.p.groundSpeed, name).toBeLessThan(0.1)
          expect(r.lowest, name).toBeGreaterThan(-2)
          expect(r.p.damage.parts.prop, name).toBe(0)
          // At 40 kt with the stick held back it lifts off again, and drops.
          const hops = knots === 40 && stick
          expect(r.turned, name).toBeLessThan(hops ? 10 : 5)
          if (!hops) expect(r.p.damage.parts.legLeft + r.p.damage.parts.legRight, name).toBeLessThan(0.02)
        }
  })
  it('keeps it straight in ten knots across the strip, the stick at rest', () => {
    for (const wheels of ['Tundra', 'Standard'] as const)
      for (const wind of [-5, 5])
        for (const knots of [10, 20, 30, 35, 40]) {
          const r = stop(knots, { wheels, wind }), name = `${wheels} ${knots} kt, wind ${wind}`
          expect(r.p.groundSpeed, name).toBeLessThan(0.1)
          expect(r.lowest, name).toBeGreaterThan(-2)
          expect(r.turned, name).toBeLessThan(5)
          expect(r.p.damage.parts.legLeft + r.p.damage.parts.legRight, name).toBeLessThan(0.02)
        }
  })
  it('stops it firmly', () => {
    expect(stop(10).far).toBeLessThan(30)
    expect(stop(20, { stick: 1 }).far).toBeLessThan(60)
    expect(stop(30, { stick: 1 }).far).toBeLessThan(100)
  })
  it('does so on the tussocks beside the strip too', () => {
    for (const knots of [15, 30]) {
      const r = stop(knots, { aside: 45 })
      expect(r.lowest).toBeGreaterThan(-2)
      expect(r.turned).toBeLessThan(5)
    }
  })
  it('still puts it on its nose at speed with the stick pushed forward', () => {
    for (const knots of [20, 30, 40]) {
      const r = stop(knots, { stick: -1 })
      expect(r.lowest).toBeLessThan(-40)
      expect(r.p.damage.parts.prop).toBeGreaterThan(0)
      expect(r.p.crash).toBe('')
    }
  })
})

describe('steering a taxi with the stick', () => {
  // Rolling at about `knots`, then the stick held over for `seconds`, and the pedals as given.
  function turn(knots: number, roll: number, rudder = 0, seconds = 3) {
    const p = new Plane()
    p.reset()
    while (p.speed * kt < knots) p.tick({ ...neutral, power: 1, rudder: -5 * p.heading - p.yawRate })
    while (p.throttle > 0.15) p.tick({ ...neutral, power: -1, rudder: -5 * p.heading - p.yawRate })
    const from = p.heading
    for (let t = 0; t < seconds; t += step) p.tick({ ...neutral, roll, rudder })
    return { p, turned: (p.heading - from) / rad }
  }
  it('turns the way it is pushed below 15 kt', () => {
    for (const knots of [3, 5]) {
      expect(turn(knots, 1).turned).toBeGreaterThan(12)
      expect(turn(knots, -1).turned).toBeLessThan(-12)
    }
  })
  it('leaves the pedals to the pilot whose feet are on them', () => {
    expect(turn(5, 1, -1).turned).toBeLessThan(0.8 * turn(5, 0, -1).turned)
  })
  it('never moves them on a take-off run, or in the air', () => {
    const p = new Plane()
    while (p.speed * kt < 25) p.tick({ ...neutral, power: 1, rudder: -5 * p.heading - p.yawRate })
    for (let t = 0; t < 1; t += step) p.tick({ ...neutral, roll: 0.3 })
    expect(p.pedal).toBe(0)
  })
})
