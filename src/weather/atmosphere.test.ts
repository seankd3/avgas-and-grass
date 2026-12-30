import { describe, expect, it } from 'vitest'
import { altitude, bank } from '../land'
import { nearest, sea } from '../../tests/spots'
import { Atmosphere, iceAfter, icingRate } from './atmosphere'

const approach = { x: 110, y: 54, z: -1810, speed: 28 }

describe('air mass', () => {
  it('carries every gust downwind at the wind speed, whichever way it blows', () => {
    for (const [wx, wz] of [[9, 0], [-9, 0], [5, -8]]) {
      const a = new Atmosphere()
      a.set({ wx, wz, gust: 6, cover: 0, convection: 0 }, 0)
      // High over the sea, where the ground adds no eddies of its own.
      const at = { x: 1000, y: 700, z: -2000 }, later = 7
      const v = Math.hypot(wx, wz), along = (w: { x: number; z: number }) => (w.x * wx + w.z * wz) / v
      let moved = 0, stayed = 0
      for (let i = 0; i < 40; i++) {
        const x = at.x + 31 * i, z = at.z + 17 * i
        const now = along(a.windAt(x, at.y, z, a.time))
        moved += Math.abs(along(a.windAt(x + wx * later, at.y, z + wz * later, a.time + later)) - now)
        stayed += Math.abs(along(a.windAt(x, at.y, z, a.time + later)) - now)
      }
      expect(moved).toBeLessThan(0.6 * stayed)
    }
  })

  it('leaves a calm evening still and samples storm gusts continuously in space and time', () => {
    const w = new Atmosphere()
    expect(w.windAt(120, 130, 30, 1).length()).toBe(0)
    w.set('rain', 0)
    const wind = w.windAt(120, 130, 30, 1)
    expect(wind.equals(w.windAt(120, 130, 30, 1))).toBe(true)
    expect(wind.distanceTo(w.windAt(120.01, 130, 30, 1.001))).toBeLessThan(0.1)
    expect(wind.distanceTo(w.windAt(120, 130, 30, 4))).toBeGreaterThan(0.2)
    expect(wind.distanceTo(w.windAt(136, 130, 30, 1))).toBeGreaterThan(0.2)
  })

  it('increases mean wind aloft and deflects it over the mountains', () => {
    const w = new Atmosphere()
    w.set({ wx: 8 }, 0)
    expect(w.windAt(0, 1400, 0).x).toBeGreaterThan(w.windAt(0, 10, 0).x)
    let up = 0,
      down = 0
    for (let x = -3300; x < 3300; x += 40) {
      const ground = Math.max(0, altitude(x, -1200))
      const vertical = w.windAt(x, ground + 70, -1200).y
      up = Math.max(up, vertical)
      down = Math.min(down, vertical)
      expect(Math.abs(w.windAt(x, ground, -1200).y)).toBe(0)
    }
    expect(up).toBeGreaterThan(0.5)
    expect(down).toBeLessThan(-0.5)
  })

  it('crosses the base into cloud, climbs out above the precipitation and sees valley mist', () => {
    const w = new Atmosphere()
    w.set('drizzle', 0)
    expect(w.sample(approach).rain).toBeGreaterThan(0)
    expect(w.sample({ ...approach, y: 250 }).visibility).toBeLessThan(100)
    const top = w.sample({ ...approach, y: 835 })
    expect(top.visibility).toBeGreaterThan(6000)
    expect(top.rain + top.liquid).toBe(0)
    const shore = sea(), dry = nearest((x, z) => bank(x, z) > 200, 100, shore)
    expect(w.sample({ ...shore, y: 5 }).visibility).toBeLessThan(w.sample({ ...dry, y: 5 }).visibility)
  })

  it('retargets a front from the current conditions without a sudden wind change', () => {
    const w = new Atmosphere()
    w.advance(3600, approach)
    w.set('rain')
    w.advance(60, approach)
    expect(w.conditions.rain).toBeCloseTo(0.5)
    const before = w.wind.clone()
    w.set('snow', 60)
    w.advance(0.001, approach)
    expect(w.wind.distanceTo(before)).toBeLessThan(0.1)
    expect(w.conditions.rain).toBeCloseTo(0.5)
    w.advance(60, approach)
    expect(w.conditions.snow).toBe(1)
    expect(w.conditions.rain).toBe(0)
  })
})

describe('airframe icing', () => {
  it('requires both supercooled liquid and subzero temperatures', () => {
    expect(icingRate(2, 1, 35)).toBe(0)
    expect(icingRate(0, 1, 35)).toBe(0)
    expect(icingRate(-8, 0, 35)).toBe(0)
    expect(icingRate(-35, 1, 35)).toBe(0)
    expect(icingRate(-8, 0.8, 35)).toBeGreaterThan(icingRate(-8, 0.8, 0))
    expect(icingRate(-8, 0.8, 0)).toBeGreaterThan(0)
  })

  it('accumulates in freezing fog, persists in dry cold, melts in warmth and saturates', () => {
    const w = new Atmosphere()
    w.set('freezingFog', 0)
    w.advance(30, approach)
    expect(w.icing).toBeCloseTo(w.icingRate * 30)
    expect(w.icing).toBeGreaterThan(0.1)
    expect(iceAfter(w.icing, 0, -10, 500)).toBe(w.icing)
    expect(iceAfter(w.icing, 0, 12, 500)).toBe(0)
    w.advance(500, approach)
    expect(w.icing).toBe(1)
    w.resetAircraft()
    expect(w.icing + w.icingRate + w.condensation).toBe(0)
    expect(w.conditions.temp).toBe(-4)
  })
})
