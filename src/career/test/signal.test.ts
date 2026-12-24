import { expect, it } from 'vitest'
import { signal } from '../signal'

const at = (x: number, y: number) => ({ x, y, z: 0 })

it('hears a ridge wherever it stands on a long path', () => {
  // A 68 degree mountain, 2 km across at the foot: it fits between fixed samples at this range.
  for (let ridge = 3000; ridge < 57000; ridge += 137) {
    const land = (x: number) => Math.max(0, 2600 - Math.abs(x - ridge) * 2.5)
    expect(signal(at(0, 2000), at(60000, 2000), land), String(ridge)).toBeLessThan(0.2)
  }
  expect(signal(at(0, 2000), at(60000, 2000), () => 0)).toBeGreaterThan(0.5)
})

it('reaches farther with height and gives up beyond the horizon, cheaply', () => {
  const base = at(0, 12)
  let samples = 0
  const flat = () => (samples++, 0)
  expect(signal(base, at(12000, 300), flat)).toBeGreaterThan(0.7)
  expect(signal(base, at(12000, 2), flat)).toBeLessThan(signal(base, at(12000, 300), flat))
  samples = 0
  expect(signal(base, at(200000, 3000), flat)).toBe(0)
  expect(signal(base, at(280000, 3000), flat)).toBe(0)
  expect(samples).toBeLessThan(10)
  expect(signal(base, at(50000, 3000), flat)).toBeGreaterThan(0)
  expect(samples).toBeLessThan(1000)
})

it('lets a little past a low rise and stays bounded', () => {
  const rise = (x: number) => (Math.abs(x - 5000) < 200 ? 130 : 0)
  const over = signal(at(0, 100), at(10000, 100), rise)
  expect(over).toBeGreaterThan(0.12)
  expect(over).toBeLessThan(signal(at(0, 100), at(10000, 100), () => 0))
  expect(signal(at(0, 50), at(0, 50), () => 0)).toBe(1)
})
