import { Vector3 } from 'three'
import { expect, it } from 'vitest'
import { setCloseRelief, surveyAltitude } from '../land'
import { Atmosphere } from './atmosphere'
import { basinDensity, valleyMist } from './valley'
import { sampleFront } from './fronts'
import { plume, Thermals } from './thermals'

it('balances the rising core with sinking air and meets still air smoothly', () => {
  expect(plume(0)).toBe(1)
  expect(plume(.5)).toBeLessThan(0)
  expect(plume(1)).toBe(0)
  expect(plume(1 - 1e-5)).toBeCloseTo(0, 10)
  let flux = 0
  for (let k = 0; k < 2000; k++) flux += plume((k + .5) / 2000)
  expect(flux / 2000).toBeCloseTo(0, 6)
})

it('flies through lift over dry sunlit ground, with a sink around it and no kick from streamed detail', () => {
  const sun = new Vector3(.32, .62, .72).normalize()
  const air = new Atmosphere(sun)
  air.set({ cover: 0 }, 0)
  let best = 0, sink = 0, x = 0, z = 0, y = 0
  for (let i = -1200; i <= 1200; i += 40) for (let j = -1900; j <= 500; j += 40) {
    const height = Math.max(0, surveyAltitude(i, j)) + 190
    const w = air.windAt(i, height, j)
    sink = Math.min(sink, w.y)
    if (w.y > best) { best = w.y; x = i; z = j; y = height }
  }
  expect(best).toBeGreaterThan(.25)
  expect(sink).toBeLessThan(-.05)
  const lift = () => air.windAt(x, y, z).y
  expect(air.windAt(x, y - 190, z).y).toBe(0)
  expect(air.windAt(x, 1700, z).y).toBe(0)
  expect(air.windAt(x + .01, y, z, .001).y).toBeCloseTo(best, 2)
  try {
    setCloseRelief(() => .4)
    expect(lift()).toBe(best)
  } finally { setCloseRelief() }
  // Isolate the same column from the wind rising over the ridge. Hold
  // clearance fixed and find its core again after reversing the wind.
  const thermals = new Thermals()
  for (const direction of [-1, 1]) {
    air.set({ wx: 3 * direction }, 0)
    const at = (offset: number) => thermals.sample(air, sun, x + direction * offset, y, z, 190, 3, 0)
    const shifted = Math.max(...Array.from({ length: 9 }, (_, i) => at(80 + 10 * i)))
    expect(shifted).toBeGreaterThan(.94 * best)
    expect(at(0)).toBeLessThan(.3 * best)
  }
  air.set({ wx: 0 }, 0)
  air.wetness = 1
  expect(lift()).toBeCloseTo(.14 * best)
  air.wetness = 0
  air.lying.x = .1
  expect(lift()).toBe(0)
  air.lying.x = 0
  air.set({ cover: .95 }, 0)
  expect(lift()).toBe(0)
  air.set({ cover: 0 }, 0)
  sun.y = -.1
  expect(lift()).toBe(0)
})

it('collects mist in damp calm dawn conditions and disperses it as the sun or wind rises', () => {
  const dawn = valleyMist(.08, .15, .8, 1, .32)
  expect(dawn).toBeGreaterThan(.5)
  expect(valleyMist(.08, .03, 0, 1, .32)).toBeLessThan(.01)
  expect(valleyMist(.18, .15, .8, 1, .32)).toBeLessThan(dawn)
  expect(valleyMist(.6, .15, .8, 1, .32)).toBe(0)
  expect(valleyMist(.08, .15, .8, 9, .32)).toBe(0)
  expect(valleyMist(.08, .15, .8, 1, 1)).toBe(0)
})

it('reduces visibility and adds suspended water inside a bank, clearing above the rim', () => {
  const sun = new Vector3(.99, .08, 0).normalize()
  const air = new Atmosphere(sun)
  air.set({ cover: 0, mist: 0, wx: 0, wz: 0 }, 0)
  let best = 0, point = { x: 0, y: 0, z: 0 }
  for (let x = -8000; x <= 0; x += 100) for (let z = -5500; z < 0; z += 100) {
    const y = surveyAltitude(x, z) + 4
    if (y < 100 || y > 900) continue
    const density = basinDensity(x, y, z, 0, 0)
    if (density > best) { point = { x, y, z }; best = density }
  }
  expect(best).toBeGreaterThan(.45)
  const high = { ...point, y: point.y + 180 }
  const dry = air.sample(point), clear = air.sample(high)
  air.lying.y = 1
  const fog = air.sample(point)
  expect(fog.visibility).toBeLessThan(.7 * dry.visibility)
  expect(fog.liquid).toBeGreaterThan(dry.liquid)
  const station = sampleFront(123, 498, point.x, point.z, point.y - 2, undefined, air.conditions,
    undefined, 0, { x: air.driftX, z: air.driftZ }, c => air.pooling(c))
  expect(station.visibilityM).toBeCloseTo(fog.visibility)
  expect(air.sample(high)).toEqual(clear)
  sun.y = .5
  expect(air.sample(point)).toEqual(dry)
})
