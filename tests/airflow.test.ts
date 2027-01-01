import { describe, expect, it } from 'vitest'
import { Plane, neutral, rad, step } from '../src/flight'
import { setCloseRelief } from '../src/land'
import { Atmosphere } from '../src/weather/atmosphere'

const still = { x: 0, y: 0, z: 0 }
function approach(heading = 0) {
  const p = new Plane()
  p.reset(0, true)
  p.y += 400
  p.heading = heading
  p.bank = p.pitch = p.vy = 0
  p.vx = 26 * Math.sin(heading)
  p.vz = -26 * Math.cos(heading)
  p.coordinate = false
  return p
}

describe('air across the Cub', () => {
  it('keeps a gust in place as the camera streams in finer terrain', () => {
    const p = new Plane(), air = new Atmosphere()
    p.reset(0, true)
    air.set('rain', 0)
    const before = air.windAt(p.x, p.y, p.z)
    try {
      setCloseRelief(() => 0.18)
      expect(air.windAt(p.x, p.y, p.z)).toEqual(before)
    } finally { setCloseRelief() }
  })

  it('keeps the uniform-wind trajectory identical, including in a bank', () => {
    const a = approach(), b = approach()
    const wind = { x: 5, y: -2, z: 3 }
    a.weather.wind = wind
    a.bank = b.bank = 0.51
    for (let i = 0; i < 240; i++) {
      b.sampleWind(wind, () => wind)
      a.tick(neutral)
      b.tick(neutral)
    }
    expect([b.x, b.y, b.z, b.pitch, b.bank, b.heading, b.rpm]).toEqual([a.x, a.y, a.z, a.pitch, a.bank, a.heading, a.rpm])
  })

  it('lifts the wing that meets the updraft and reverses with the heading', () => {
    const crossing = (heading: number, strength: number) => {
      const p = approach(heading)
      const edge = p.x
      p.sampleWind(still, x => ({ ...still, y: strength * Math.max(0, x - edge) }))
      p.tick(neutral)
      return p.rollRate / rad
    }
    const north = crossing(0, 0.6) - crossing(0, 0)
    const south = crossing(Math.PI, 0.6) - crossing(Math.PI, 0)
    console.log('east updraft, first step roll change (deg/s)', { north, south })
    expect(north).toBeLessThan(-0.1)
    expect(south).toBeGreaterThan(0.1)
    expect(north).toBeCloseTo(-south, 1)
  })

  it('distinguishes a tail gust from a gust at the propeller', () => {
    const clean = approach(), tail = approach(), prop = approach()
    tail.sampleWind(still, (_, __, z) => z > tail.z + 2 ? { ...still, y: 3 } : still)
    prop.sampleWind(still, (_, __, z) => z < prop.z - 1 ? { ...still, z: 4 } : still)
    for (const p of [clean, tail, prop]) p.tick(neutral)
    expect(tail.pitchRate).toBeLessThan(clean.pitchRate)
    expect(tail.thrust).toBe(clean.thrust)
    expect(prop.thrust).toBeLessThan(clean.thrust)
  })

  it('drums on the wing that separates and clears on recovery', () => {
    const p = approach()
    p.pitch = 9 * rad
    p.sampleWind(still, x => ({ ...still, y: 2 * Math.max(0, x - p.x) }))
    p.tick(neutral)
    expect(p.stalled).toBeGreaterThan(0)
    expect(p.buffetRight).toBeGreaterThan(0.1)
    expect(p.buffetLeft).toBe(0)
    p.weather.wind = undefined
    p.pitch = 0
    p.tick(neutral)
    expect(p.buffetRight).toBe(0)
  })

  it('flies through a seeded storm with different loads from a point sample', () => {
    const p = approach(), reference = approach(), air = new Atmosphere()
    air.set('rain', 0)
    let peak = 0
    for (let i = 0; i < 360; i++) {
      air.advance(step, p)
      p.sampleWind(air.wind, (x, y, z) => air.windAt(x, y, z))
      reference.weather.wind = air.wind
      p.tick(neutral)
      reference.tick(neutral)
      peak = Math.max(peak, Math.abs(p.bank - reference.bank) / rad)
    }
    console.log('3 s rain encounter, max bank difference (deg)', peak)
    expect(peak).toBeGreaterThan(0.01)
    expect(peak).toBeLessThan(45)
    expect(p.crash).toBe('')
  })
})
