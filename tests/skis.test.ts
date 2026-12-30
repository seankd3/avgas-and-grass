import { describe, expect, it } from 'vitest'
import { Plane, neutral, step, type Controls } from '../src/flight'
import { compile } from '../src/sim/parts/compile'
import * as Skis from '../src/sim/skis'
import { firm, wallow, type Going } from '../src/sim/soft'
import { strips } from '../src/land'

const cold = -10
/** Standing on the home strip with the engine stopped. */
function stand(skis: boolean, going: Partial<Going> = {}, celsius = cold, cargoKg = 0) {
  const p = new Plane()
  p.skis = skis
  p.weather = { temperature: celsius, minutes: 0 }
  if (cargoKg) p.setLoad({ baggage: cargoKg })
  p.going = [0, 1, 2].map(() => ({ ...firm(), ...going }))
  p.place(p.x, p.z, p.heading)
  fly(p, 1, { rpm: 0, pitch: 1 })
  return p
}
/** Holds the nose straight with the feet for some seconds, or until it flies. Returns the metres covered. */
function fly(p: Plane, seconds: number, c: Partial<Controls> | ((t: number) => Partial<Controls>)) {
  const { x, z, heading } = p
  for (let i = 0; i < seconds / step && !(p.speed > 18 && p.throttle > 0); i++) {
    const rudder = Math.max(-1, Math.min(1, -4 * (p.heading - heading) - p.yawRate))
    p.tick({ ...neutral, rudder, ...(typeof c === 'function' ? c(i * step) : c) })
  }
  return Math.hypot(p.x - x, p.z - z)
}
function push(p: Plane, speed: number) {
  p.vx = speed * Math.sin(p.heading)
  p.vz = -speed * Math.cos(p.heading)
}
const off = { rpm: 0, pitch: 1 }, full = { power: 1, pitch: 0.4 }

describe('skis', { timeout: 120_000 }, () => {
  it('weigh and drag as the parts list says, and stand level enough to see over', () => {
    const kg = (w: 'Standard' | 'Skis') => compile(w).emptyItems.reduce((n, i) => n + i.kg, 0) / 0.45359237
    expect(kg('Skis') - kg('Standard')).toBeCloseTo(58 + 7 - 10 - 21, 0)
    const p = new Plane()
    p.skis = true
    p.place(p.x, p.z, p.heading)
    expect(p.pitch).toBeGreaterThan(0.15)
    expect(p.pitch).toBeLessThan(0.21)
  })
  it('sink far less than wheels in deep snow', () => {
    const skis = stand(true, { fresh: 0.6 }), wheels = stand(false, { fresh: 0.6 })
    expect(skis.sunk[0]).toBeLessThan(0.04)
    expect(skis.sunk[0]).toBeLessThan(wheels.sunk[0] / 3)
    const drag = (w: 'Skis' | 'Tundra') => wallow(3500, compile(w).gear.contacts[0], { kind: 'gravel', compaction: 0.9 }, { ...firm(), fresh: 0.6 }).drag
    expect(drag('Skis')).toBeLessThan(drag('Tundra') / 10)
  })
  it('fly a loaded airplane out of 60 cm of powder that holds the same airplane on wheels', () => {
    const skis = stand(true, { fresh: 0.6 }, cold, 190), wheels = stand(false, { fresh: 0.6 }, cold, 190)
    expect(fly(skis, 12, full)).toBeLessThan(150)
    expect(skis.speed).toBeGreaterThan(18)
    fly(wheels, 9, full)
    expect(wheels.groundSpeed).toBeLessThan(9)
  })
  it('slide on after the power comes off, brakes or no brakes', () => {
    const run = (brake: boolean) => {
      const p = stand(true, { fresh: 0.1 })
      push(p, 10)
      return { far: fly(p, 6, { ...off, brake }), left: p.groundSpeed }
    }
    const free = run(false), braked = run(true)
    expect(free.left).toBeGreaterThan(4)
    expect(braked).toEqual(free)
  })
  it('grind to a stop on bare gravel without going over, and only drag off it light', () => {
    const p = stand(true, {}, 5)
    push(p, 10)
    expect(fly(p, 5, off)).toBeLessThan(25)
    expect(p.groundSpeed).toBeLessThan(0.1)
    expect(Math.abs(p.pitch)).toBeLessThan(0.3)
    expect(p.damage.parts.prop).toBe(0)
    const light = stand(true, {}, 5), heavy = stand(true, {}, 5, 190)
    expect(fly(light, 5, full)).toBeGreaterThan(3)
    expect(fly(heavy, 5, full)).toBeLessThan(3)
  })
  it('barely steer at a walk and answer the pedals at speed', () => {
    const turn = (speed: number) => {
      const p = stand(true, { fresh: 0.05 }), { heading } = p
      push(p, speed)
      for (let i = 0; i < 2 / step; i++) p.tick({ ...neutral, ...off, rudder: 1 })
      return ((p.heading - heading) * 180) / Math.PI
    }
    expect(turn(2)).toBeLessThan(8)
    expect(turn(12)).toBeGreaterThan(15)
  })
})

describe('what they slide on', () => {
  const on = (kind: 'gravel' | 'ice', fresh: number, celsius: number, speed = 8) => Skis.glide({ kind, moisture: 0 }, { fresh, old: 0 }, celsius, speed)
  it('is slick when cold, sticky when wet, bad on stones, and slickest on ice', () => {
    expect(on('gravel', 0.1, -10).drag).toBeCloseTo(0.05, 2)
    expect(on('gravel', 0.1, 2).drag).toBeGreaterThan(0.1)
    expect(on('gravel', 0, 5).drag).toBeGreaterThan(0.35)
    expect(on('ice', 0, -10).drag).toBeLessThan(0.05)
    expect(on('ice', 0, -10).edge).toBeLessThan(0.05)
    expect(on('gravel', 0.1, -10).edge).toBeGreaterThan(on('gravel', 0.1, -10, 1.5).edge)
  })
})

describe('frozen down', { timeout: 120_000 }, () => {
  const night = () => {
    const p = stand(true, { fresh: 0.1 }, -15)
    p.weather.minutes = 600
    return p
  }
  it('takes a while and needs the cold', () => {
    const p = stand(true, { fresh: 0.1 }, -15)
    p.weather.minutes = 3
    expect(p.frozen).toBe(0)
    p.weather.minutes = 60
    expect(p.frozen).toBe(1)
    p.weather.temperature = 1
    expect(p.frozen).toBe(0)
    const wheels = stand(false, { fresh: 0.1 }, -15)
    wheels.weather.minutes = 600
    expect(wheels.frozen).toBe(0)
  })
  it('holds against a steady pull, and lets go when the tail is worked', () => {
    const still = night()
    expect(fly(still, 5, (t) => ({ power: t < 1 ? 1 : 0, pitch: 1, rudder: 0 }))).toBeLessThan(0.3)
    expect(still.thrust).toBeGreaterThan(0.3 * still.mass * 9.81)
    expect(still.frozen).toBeGreaterThan(0.4)
    const rocked = night()
    fly(rocked, 7, (t) => ({ power: 1, pitch: t % 1 < 0.5 ? 1 : 0.2, rudder: t % 1 < 0.5 ? 1 : -1 }))
    expect(rocked.frozen).toBe(0)
    expect(rocked.groundSpeed).toBeGreaterThan(2)
    expect(rocked.crash).toBe('')
  })
  it('tears loose at full power before it goes over on its nose', () => {
    const p = night()
    fly(p, 6, { power: 1, pitch: 1 })
    expect(p.groundSpeed).toBeGreaterThan(2)
    expect(p.damage.parts.prop).toBe(0)
  })
  it('gives to a few kicks from the pilot on foot', () => {
    const p = night()
    let kicks = 0
    while (p.frozen > 0 && kicks < 9) (p.rock(), kicks++)
    expect(kicks).toBeGreaterThan(1)
    expect(kicks).toBeLessThan(5)
  })
})

describe('in the shop', () => {
  it('go on and come off at home only, and stay on through a save', () => {
    const p = new Plane()
    expect(p.next(false, true)).toBe('Standard')
    p.swap(false, true)
    expect(p.next(false, true)).toBe('Skis')
    expect(p.next()).toBe('Tundra')
    p.swap(false, true)
    expect([p.skis, p.floats, p.footing]).toEqual([true, false, 'Skis'])
    const back = new Plane()
    back.restore(JSON.parse(JSON.stringify(p.snapshot())))
    expect(back.skis).toBe(true)
    const { skis: _, rested: __, ...old } = new Plane().snapshot()
    back.restore(old)
    expect([back.skis, back.fitted]).toEqual([false, 'Tundra'])
    const away = strips[1]
    p.place(away.x, away.z, away.heading)
    expect(p.next(true, true)).toBeUndefined()
    p.place(strips[0].x, strips[0].z, 0)
    p.swap()
    expect([p.skis, p.wheels]).toEqual([false, 'Tundra'])
  })
})
