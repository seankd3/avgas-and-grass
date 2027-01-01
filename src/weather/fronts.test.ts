import { contactHeight } from '../land'
import { expect, it } from 'vitest'
import { createSystems } from '../systems'
import { Atmosphere, presets, windShear } from './atmosphere'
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
  expect(next.conditions.range).toBeLessThan(w.conditions.range - 1200)
  expect(next.visibilityM).toBeLessThan(w.visibilityM - 800)
  expect(next.ceilingM).toBeLessThan(200)
  expect(next.ceilingM).toBeLessThan(w.ceilingM)
  for (const near of [sampleFront(1997, approach + 0.001, x, z, y), sampleFront(1997, approach, x + 0.1, z + 0.1, y)]) {
    for (const key of ['windX', 'windZ', 'ceilingM', 'temperatureC', 'altimeterInHg'] as const)
      expect(Math.abs(near[key] - w[key])).toBeLessThan(0.5)
    expect(Math.abs(near.visibilityM - w.visibilityM)).toBeLessThan(5)
  }
})

it('gives simultaneous stations distinct winds, pressures and flight conditions', () => {
  const stations = corridors.map(p => sampleFront(1997, 1990, p.x, p.z, p.y))
  for (const key of ['windX', 'windZ', 'visibilityM', 'altimeterInHg'] as const)
    expect(new Set(stations.map(w => w[key])).size).toBe(3)
  expect(stations[0].visibilityM).toBeLessThan(1500)
  expect(stations[2].visibilityM).toBeGreaterThan(5000)
})

it('aligns reported visibility, windsock shear and barometric pressure with physics and altimeter', () => {
  const pass = corridors[2]
  // The hour when the front has brought the cloud down over the pass.
  let minute = 3000
  while (sampleFront(1997, minute, pass.x, pass.z, pass.y).ceilingM > 0 && minute < 6000) minute += 10
  const w = sampleFront(1997, minute + 40, pass.x, pass.z, pass.y)
  const air = new Atmosphere()
  air.followFront(w.conditions, false, 0, w.altimeterInHg)
  Object.assign(air, { driftX: w.drift.x, driftZ: w.drift.z })
  const physVis = air.sample({ x: pass.x, y: pass.y + 2, z: pass.z }).visibility
  expect(w.visibilityM).toBeLessThan(150)
  expect(w.visibilityM).toBeCloseTo(physVis, 6)

  // The report from a mountain strip uses the clouds that are really over it, wherever the wind took them.
  const bt = { x: 8700, z: -13200, y: 1100 }
  for (const at of [1887.0167, 2792]) {
    const btw = sampleFront(1997, at, bt.x, bt.z, bt.y)
    air.followFront(btw.conditions, false, 0, btw.altimeterInHg)
    air.advance(30, { x: bt.x, y: bt.y + 2, z: bt.z, speed: 30 })
    const now = sampleFront(1997, at, bt.x, bt.z, bt.y, undefined, undefined, undefined, 0, { x: air.driftX, z: air.driftZ })
    expect(air.sample({ x: bt.x, y: bt.y + 2, z: bt.z }).visibility).toBeCloseTo(now.visibilityM, 6)
  }

  // Manual weather is reported and flown the same way.
  const manualAir = new Atmosphere()
  const ll = { x: -12000, z: 12000, y: 12 }
  manualAir.set('overcast', 0)
  manualAir.advance(100, { x: ll.x, y: ll.y + 2, z: ll.z, speed: 30 })
  const manualObs = sampleFront(1997, 1920, ll.x, ll.z, ll.y, undefined, manualAir.conditions, undefined, 0,
    { x: manualAir.driftX, z: manualAir.driftZ })
  expect(manualAir.sample({ x: ll.x, y: ll.y + 2, z: ll.z }).visibility).toBeCloseTo(manualObs.visibilityM, 6)

  const rain = sampleFront(1997, 1860, 0, -190, 8, undefined, presets.rain)
  const shear = windShear(12, 4)
  // This bearing crosses the west edge of the woods before reaching
  // Spruce Creek. A mast reports the mean, without the moving gusts.
  const steady = new Atmosphere()
  steady.set({ wx: presets.rain.wx, wz: presets.rain.wz, gust: 0, convection: 0, cover: 0 }, 0)
  const atMast = steady.windAt(0, 12, -190)
  expect([rain.windX, rain.windZ]).toEqual([atMast.x, atMast.z])
  expect(rain.windX).toBeLessThan(presets.rain.wx * shear)
  expect(rain.windZ).toBeLessThan(presets.rain.wz * shear)
  // The same wind running along the cleared centreline has no forest drag.
  const along = sampleFront(1997, 1860, 0, -190, 8, undefined, { ...presets.rain, wx: 0 })
  expect(along.windX).toBe(0)
  expect(along.windZ).toBeCloseTo(presets.rain.wz * shear)

  const low = sampleFront(1997, 1990, corridors[0].x, corridors[0].z, corridors[0].y)
  expect(low.altimeterInHg).toBeLessThan(29.5)
  air.followFront(low.conditions, false, 0, low.altimeterInHg)
  const stdPa = new Atmosphere().pressureAt(200)
  expect(air.pressureAt(200)).toBeCloseTo(stdPa * (low.altimeterInHg / 29.92), 1)
  const sys = createSystems({ weather: air })
  sys.reset('running', { x: 0, y: 200, z: 0, speed: 0, throttle: 0 })
  expect(sys.read.altimeter).toBeGreaterThan(330)
})

it('respects manual and stage weather, preserves manual presets across stage unlock, and blends back to auto', () => {
  const air = new Atmosphere()
  const p = { x: 0, y: 8, z: -190, speed: 0 }
  air.set('rain', 10)
  air.advance(5, p)
  expect(air.conditions.rain).toBeCloseTo(0.5)
  const saved = air.snapshotMode()
  air.set('clear', 0)
  expect(air.conditions).toEqual(presets.clear)
  air.restoreMode(saved)
  expect(air.automatic(false)).toBe(false)
  air.advance(5, p)
  expect(air.conditions.rain).toBeCloseTo(1)
  air.set('rain', 0)

  const target = sampleFront(1997, 1860, p.x, p.z, p.y)
  air.followFront(target.conditions, false, 0, target.altimeterInHg)
  expect(air.conditions).toEqual(presets.rain)
  air.set('auto')
  air.followFront(target.conditions, true, 0, target.altimeterInHg)
  expect(air.conditions).toEqual(presets.rain)
  const w = sampleFront(1997, 1860, p.x, p.z, p.y, undefined, air.conditions)
  expect(w.trend).toBe('steady')
  expect(w.ceilingM).toBe(252)
  air.followFront(target.conditions, false, 0.5, target.altimeterInHg)
  air.advance(0.25, p)
  expect(air.conditions.rain).toBeCloseTo(0.5)
  air.advance(0.25, p)
  expect(air.conditions.range).toBeCloseTo(target.conditions.range)
  expect(air.altimeter).toBeCloseTo(target.altimeterInHg)
})

it('shelters low approaches behind a ridge and reports the same mean surface wind', () => {
  const air = new Atmosphere()
  const conditions = { ...presets.clear, wx: 8 }
  air.set(conditions, 0)
  const z = -1200
  let tested = 0
  for (let x = -3300; x < 3300; x += 40) {
    // A mast over a lake or river stands four metres above the water.
    const y = contactHeight(x, z)
    const rise = contactHeight(x - 220, z) - y
    if (y <= 0 || rise < 40) continue
    const low = air.windAt(x, y + 4, z)
    const station = sampleFront(1997, 0, x, z, y, undefined, conditions)
    expect(low.x).toBeCloseTo(station.windX)
    expect(low.x).toBeLessThan(8 * windShear(y + 4, 4))
    const high = 2 * rise
    expect(air.windAt(x, y + high, z).x).toBeCloseTo(8 * windShear(y + high, high))
    tested++
  }
  expect(tested).toBeGreaterThan(0)
})

it('reports the same deflection towards a pass that the wings encounter at mast height', () => {
  const air = new Atmosphere()
  const conditions = { ...presets.clear, wx: 12, cover: 0 }
  air.set(conditions, 0)
  let turned = 0
  for (let x = -3300; x <= 3300; x += 80) {
    const z = -1200, y = contactHeight(x, z)
    if (y < 10) continue
    const wind = air.windAt(x, y + 4, z)
    if (Math.abs(wind.z) < .15) continue
    const station = sampleFront(1997, 0, x, z, y, undefined, conditions)
    expect([station.windX, station.windZ]).toEqual([wind.x, wind.z])
    turned++
  }
  expect(turned).toBeGreaterThan(0)
})
