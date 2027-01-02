import { describe, expect, it } from 'vitest'
import { Plane, neutral, rad, step } from '../src/flight'
import { localPoint, setCloseRelief, strips, surveyAltitude } from '../src/land'
import { Atmosphere } from '../src/weather/atmosphere'
import { airFloor, ridgeFlow } from '../src/weather/ridge'
import { leeBench } from './spots'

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

it('loads the two wings differently beside the trees at Loon Lake', () => {
  const field = strips.find(s => s.name === 'Loon Lake')!
  const { x, z } = localPoint(field, -40, 151)
  const wx = 12 * field.cos, wz = 12 * field.sin
  function pass(woods: boolean, drawEvery: number) {
    const p = approach(field.heading), air = new Atmosphere()
    air.set({ wx, wz, gust: 0, cover: 0, convection: 0 }, 0)
    Object.assign(p, { x, z, y: airFloor(x, z) + 24 })
    const sample = (a: number, b: number, c: number) => woods
      ? air.windAt(a, b, c)
      : ridgeFlow(a, b, c, airFloor(a, c), wx, wz)
    let initial = 0
    for (let i = 0; i < 120; i++) {
      air.advance(step, p)
      p.sampleWind(sample(p.x, p.y, p.z), sample)
      p.tick(neutral)
      if (!i) initial = p.rollRate / rad
      if (i % drawEvery === 0) air.windAt(p.x + 2560, 12, p.z)
    }
    expect(p.crash).toBe('')
    return { initial, bank: p.bank / rad, x: p.x, y: p.y, z: p.z }
  }
  const sheltered = pass(true, 4), open = pass(false, 4)
  console.log('Loon Lake, bank after one second (deg), open and sheltered', open.bank, sheltered.bank)
  expect(sheltered).toEqual(pass(true, 1))
  // The left wing, nearer the trees, enters stronger descending air.
  expect(sheltered.initial).toBeLessThan(open.initial)
  expect(Math.abs(sheltered.bank - open.bank)).toBeGreaterThan(.1)
})

it('loads the low wing in the returning air below a surveyed cliff', () => {
  const { x, z } = leeBench(), y = airFloor(x, z) + 8
  const air = new Atmosphere()
  air.set({ wx: 12, wz: 0, cover: 0, gust: 0, convection: 0 }, 0)
  const centre = air.windAt(x, y, z)
  const roll = (flatten: boolean) => {
    const p = approach(Math.PI / 2)
    Object.assign(p, { x, y, z, bank: .5, pitch: .08 })
    const { left, right } = p.airStations()
    const high = air.windAt(left.x, left.y, left.z), low = air.windAt(right.x, right.y, right.z)
    expect(low.x).toBeLessThan(0)
    expect(low.x).toBeLessThan(high.x)
    // Keep the vertical and crosswind samples, removing only the
    // difference in headwind to isolate its rolling moment.
    p.sampleWind(centre, (a, b, c) => {
      const wind = air.windAt(a, b, c)
      if (flatten) wind.x = centre.x
      return wind
    })
    p.tick(neutral)
    expect(p.crash).toBe('')
    console.log('Bench wing wind and roll rate', { flatten, high: high.x, low: low.x, roll: p.rollRate / rad })
    return p.rollRate
  }
  expect(roll(false)).toBeLessThan(roll(true))
})

it('rolls across a surveyed ridge without depending on how often the world draws', () => {
  const air = new Atmosphere()
  air.set({ wx: 12, gust: 0, convection: 0, cover: 0 }, 0)
  // Fly north where the two tips cross the strongest change of lift.
  const z = -1200
  let x = 0, y = 0, difference = 0
  for (let i = -3300; i < 3300; i += 20) {
    const height = Math.max(0, surveyAltitude(i, z)) + 85
    const spread = air.windAt(i + 5, height, z).y - air.windAt(i - 5, height, z).y
    if (Math.abs(spread) > Math.abs(difference)) {
      difference = spread
      x = i
      y = height
    }
  }
  expect(Math.abs(difference)).toBeGreaterThan(.05)
  const crossing = (frameSteps: number, flatten = false) => {
    const p = approach()
    const weather = new Atmosphere()
    weather.set(air.conditions, 0)
    const start = air.windAt(x, y, z)
    Object.assign(p, { x, y, z, vx: start.x, vy: start.y, vz: start.z - 26 })
    let initial = 0
    for (let i = 0; i < 120; i++) {
      weather.advance(step, p)
      // Isolate the rolling moment from vertical shear. Leave the
      // horizontal wind and the reference point identical on the first tick.
      p.sampleWind(weather.wind, (a, b, c) => {
        const wind = weather.windAt(a, b, c)
        if (flatten) wind.y = weather.wind.y
        return wind
      })
      p.tick(neutral)
      if (!i) initial = p.rollRate / rad
      // The renderer samples the air at other heights for water and smoke.
      if (!(i % frameSteps)) weather.windAt(p.x + 220, 10, p.z - 220)
    }
    expect(p.crash).toBe('')
    return { initial, bank: p.bank / rad, x: p.x, y: p.y, z: p.z, pitch: p.pitch, rpm: p.rpm }
  }
  const flight = crossing(1), flat = crossing(1, true)
  expect(crossing(4)).toEqual(flight)
  const roll = flight.initial - flat.initial
  console.log('Surveyed crossing, spanwise updraft difference (m/s) and first roll change (deg/s)', x, z, difference, roll)
  expect(roll * Math.sign(difference)).toBeLessThan(-.001)
})
