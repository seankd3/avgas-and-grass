import { Color } from 'three'
import { expect, it } from 'vitest'
import { type Air, clean, gathered } from './air'
import { multipleScattering } from './multiple'
import { skyRadiance, sunlight, transmittance } from './scattering'

const vacuum: Air = { rayleigh: [0, 0, 0], mie: 0, ozone: [0, 0, 0] }

it('adds up light step by step along a ray, to the worked reference values', () => {
  // 4 km in two slices, one midpoint sample each, at 1 and 3 km.
  const k = Math.LN2, stores: number[] = []
  let light = 0, through = 1, last = 0
  for (const distance of [1, 3]) {
    const step = distance - last
    light += through * gathered(k, k, step)
    through *= Math.exp(-k * step)
    last = distance
    stores.push(Math.log(light))
  }
  expect(Math.abs(stores[0] - Math.log(1 / 2))).toBeLessThan(1e-6)
  expect(Math.abs(stores[1] - Math.log(7 / 8))).toBeLessThan(1e-6)
  expect(Math.abs(Math.exp(stores[1]) + through - 1)).toBeLessThan(1e-6)
})

it('neither dims nor lights a vacuum', () => {
  expect(transmittance(vacuum).every(t => t === 1)).toBe(true)
  const none = multipleScattering(vacuum, (_, slope, out) => out.setScalar(slope > 0 ? 1 : 0), new Color())
  expect(none.returned.every(f => f === 0)).toBe(true)
  expect(gathered(0, 0, 100)).toBe(0)
})

it('returns less than all the light at every bounce and settles with height', () => {
  skyRadiance().map.dispose()
  const { returned, lookup } = multipleScattering(clean, sunlight, new Color())
  for (const f of returned) {
    expect(f).toBeGreaterThan(0)
    expect(f).toBeLessThan(0.5)
  }
  const color = new Color()
  let last = 0
  for (const sun of [-0.25, 0, 0.1, 0.3, 0.6, 1]) {
    const { g } = lookup(0, sun, color)
    expect(g).toBeGreaterThanOrEqual(last)
    last = g
  }
  expect(lookup(0, -0.9, color).g).toBe(0)
})
