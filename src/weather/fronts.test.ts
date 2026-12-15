import { expect, it } from 'vitest'
import { Atmosphere, presets } from './atmosphere'
import { sampleFront } from './fronts'

const corridors = [
  { name: 'Cape Seal', x: -14600, z: 15800, y: 1.6, approach: 1920 },
  { name: 'Copper Jack', x: -7700, z: -11300, y: 591, approach: 1975 },
  { name: 'Needle Pass', x: 2950, z: -9400, y: 857, approach: 2020 },
]

it.each(corridors)('moves continuously through $name with falling pressure ahead of low cloud', ({ x, z, y, approach }) => {
  const w = sampleFront(1997, approach, x, z, y)
  expect(sampleFront(1997, approach, x, z, y)).toEqual(w)
  expect(sampleFront(1998, approach, x, z, y)).not.toEqual(w)
  const next = sampleFront(1997, approach + 60, x, z, y)
  expect(w.trend).toBe('deteriorating')
  expect(next.altimeterInHg).toBeLessThan(w.altimeterInHg - 0.1)
  expect(next.visibilityM).toBeLessThan(w.visibilityM - 1200)
  expect(next.ceilingM).toBeLessThan(200)
  expect(next.ceilingM).toBeLessThan(w.ceilingM)
  for (const near of [sampleFront(1997, approach + 0.001, x, z, y), sampleFront(1997, approach, x + 0.1, z + 0.1, y)]) {
    for (const key of ['windX', 'windZ', 'ceilingM', 'visibilityM', 'temperatureC', 'altimeterInHg'] as const)
      expect(Math.abs(near[key] - w[key])).toBeLessThan(0.5)
  }
})

it('gives simultaneous stations distinct winds, pressures and flight conditions', () => {
  const stations = corridors.map(p => sampleFront(1997, 1990, p.x, p.z, p.y))
  for (const key of ['windX', 'windZ', 'visibilityM', 'altimeterInHg'] as const)
    expect(new Set(stations.map(w => w[key])).size).toBe(3)
  expect(stations[0].visibilityM).toBeLessThan(1500)
  expect(stations[2].visibilityM).toBeGreaterThan(5000)
})

it('respects manual and stage weather, then blends back to the career field', () => {
  const air = new Atmosphere()
  const p = { x: 0, y: 8, z: -190, speed: 0 }
  air.set('rain', 0)
  const target = sampleFront(1997, 1860, p.x, p.z, p.y)
  air.followFront(target.conditions, false, 0)
  expect(air.conditions).toEqual(presets.rain)
  air.set('auto')
  air.followFront(target.conditions, true, 0)
  expect(air.conditions).toEqual(presets.rain)
  const w = sampleFront(1997, 1860, p.x, p.z, p.y, undefined, air.conditions)
  expect(w.trend).toBe('steady')
  expect(w.ceilingM).toBe(252)
  air.followFront(target.conditions, false, 0.5)
  air.advance(0.25, p)
  expect(air.conditions.rain).toBeCloseTo(0.5)
  air.advance(0.25, p)
  expect(air.conditions.range).toBeCloseTo(target.visibilityM)
})
