import { expect, it } from 'vitest'
import { lake, leeBench, nearest } from '../../tests/spots'
import { contactHeight, surveyAltitude } from '../land'
import { sampleFront } from './fronts'
import { Atmosphere } from './atmosphere'
import { airFloor, ridgeFlow, windShear } from './ridge'

function steady() {
  const air = new Atmosphere()
  air.set({ wx: 12, wz: 0, cover: 0, convection: 0, gust: 0 }, 0)
  return air
}

it('does not turn the seabed into a permanent offshore updraft', () => {
  const { x, z } = nearest((x, z) => [220, 90, 0, -90, -220, -440, -660, -880].every(d => surveyAltitude(x + d, z) < -5), 100)
  const air = steady()
  const wind = air.windAt(x, 45, z)
  console.log('Open water, bed depth and vertical wind', x, z, -surveyAltitude(x, z), wind.y)
  expect(wind.y).toBe(0)
})

it('measures the flight and station winds from the surface of a lake', () => {
  const { x, z } = lake()
  const air = steady(), water = contactHeight(x, z)
  expect(water - surveyAltitude(x, z)).toBeGreaterThan(1.5)
  expect(airFloor(x, z)).toBe(water)
  const mast = sampleFront(1997, 0, x, z, water, undefined, air.conditions)
  const wind = air.windAt(x, water + 4, z)
  expect([wind.x, wind.z]).toEqual([mast.windX, mast.windZ])
  expect(Math.abs(air.windAt(x, water, z).y)).toBe(0)
})

it('keeps a steady ridge flow fixed to the survey in the absence of gusts', () => {
  const air = steady()
  const z = -1200
  let peak = 0, change = 0, at = 0
  for (let x = -3300; x < 3300; x += 40) {
    const y = Math.max(0, surveyAltitude(x, z)) + 70
    const first = air.windAt(x, y, z, 0).y
    const later = air.windAt(x, y, z, 10).y
    peak = Math.max(peak, Math.abs(first))
    if (Math.abs(first - later) > change) {
      change = Math.abs(first - later)
      at = x
    }
  }
  console.log('Steady ridge, peak and largest 10 s change (m/s)', peak, change, at)
  expect(peak).toBeGreaterThan(.5)
  expect(change).toBe(0)
})

it('puts the lift ahead of a crest, sink behind it and a weaker return farther downwind', () => {
  const hill = (x: number) => 160 * Math.exp(-((x / 135) ** 2))
  const across = (x: number, wx = 12, h = 80) =>
    ridgeFlow(x, hill(x) + h, 0, hill(x), wx, 0, undefined, hill)
  const top = across(0)
  expect(across(-150).y).toBeGreaterThan(1)
  expect(across(150).y).toBeLessThan(-1)
  expect(Math.abs(top.y)).toBeLessThan(.01)
  expect(top.x).toBeGreaterThan(12 * windShear(hill(0) + 80, 80))
  expect(across(150).lee).toBeGreaterThan(across(-150).lee)
  expect(across(440).y).toBeGreaterThan(.25)
  expect(across(440).y).toBeLessThan(across(-150).y)
  expect(across(880).y).toBeLessThan(-.25)
  // In a light breeze only the hill's symmetric shoulders contribute.
  expect(across(440, 2).y).toBeCloseTo(-across(-440, 2).y, 8)
  let flux = 0
  for (let x = -1600; x <= 1600; x += 10) {
    const a = across(x), b = across(-x, -12)
    expect([a.x, a.y, a.lee]).toEqual([-b.x, b.y, b.lee])
    flux += a.y
  }
  expect(flux).toBeCloseTo(0, 5)
  expect(Math.abs(across(-150, 12, 2500).y)).toBeLessThan(.05)
})

it('steers towards the lower shoulder of an oblique climb and relaxes aloft', () => {
  const climb = (grade: number, h: number) =>
    ridgeFlow(0, 300 + h, 0, 300, 12, 0, undefined, (x, z) => 300 + .45 * x + grade * z)
  const left = climb(.6, 35), right = climb(-.6, 35)
  expect(left.z).toBeLessThan(-1)
  expect(right.z).toBeCloseTo(-left.z, 8)
  expect(Math.hypot(left.x, left.z)).toBeCloseTo(12 * windShear(335, 35), 8)
  expect(Math.abs(climb(.6, 1500).z)).toBeLessThan(.01)
  expect(climb(0, 35).z).toBe(0)
})

it('turns back under a separated shear layer and carries the displaced air over it', () => {
  const step = (x: number) => 170 / (1 + Math.exp((x + 110) / 15))
  const profile = (h: number, speed = 12) => ridgeFlow(0, step(0) + h, 0, step(0), speed, 0, undefined, step)
  expect(profile(4).x).toBeLessThan(-1)
  expect(profile(65).x).toBeGreaterThan(12 * windShear(step(0) + 65, 65, step(-220) - step(0)))
  expect(profile(4, -12).x).toBeLessThan(-5)
  let net = 0
  for (let h = .25; h < 240; h += .5) {
    const base = 12 * windShear(step(0) + h, h, step(-220) - step(0))
    net += .5 * (profile(h).x - base)
  }
  expect(Math.abs(net)).toBeLessThan(.01)
})

it('lifts the near end of a rotor, sinks at its far end and turns with the wind', () => {
  // A narrow spine. Both observation points have level ground at the
  // ordinary slope probes and a light wind keeps the long wave out.
  const spine = (x: number) => Math.max(0, 170 - 5 * Math.abs(x))
  const at = (x: number, h: number) => ridgeFlow(x, h, 0, 0, 2, 0, undefined, spine)
  const entry = at(130, 40), exit = at(310, 40)
  expect(entry.y).toBeGreaterThan(.05)
  expect(exit.y).toBeCloseTo(-entry.y, 9)
  expect(at(130, 0).y).toBe(0)
  expect(at(130, 180).y).toBe(0)
  for (const x of [130, 220, 310]) {
    const across = ridgeFlow(0, 40, -x, 0, 0, -2, undefined, (_, z) => spine(z))
    expect(across.z).toBeCloseTo(-at(x, 40).x, 9)
    expect(across.y).toBeCloseTo(at(x, 40).y, 9)
  }
  // A continuous descent has no sheltered bench under the flow.
  const plane = ridgeFlow(0, 504, 0, 500, 12, 0, undefined, x => 500 - .75 * x)
  expect(plane.x).toBeCloseTo(12 * windShear(504, 4, 165), 9)
})

it('gives a sheltered mast and the Cub the same reversed wind on surveyed ground', () => {
  const { x, z } = leeBench()
  const ground = airFloor(x, z), air = steady()
  const low = air.windAt(x, ground + 4, z)
  const high = air.windAt(x, ground + 240, z)
  const mast = sampleFront(1997, 0, x, z, ground, undefined, air.conditions)
  console.log('Sheltered bench, x z elevation, winds at 4 and 240 m', x, z, ground, low.x, high.x)
  expect([low.x, low.z]).toEqual([mast.windX, mast.windZ])
  expect(low.x).toBeLessThan(0)
  expect(high.x).toBeGreaterThan(0)
})
