import { expect, it } from 'vitest'
import { core, erode, fine, margin, side, type Ground, type Site } from './erode'
import { finish, span } from './finish'
import { setCloseRelief, strips, altitude } from '../../land'
import { ground } from './ground'
import { rings } from './rings'
import { slope } from '../../../tests/spots'

const site: Site = { free: 1, rock: 0, plants: 0, gravel: 0.1, ice: 0, runoff: 0.2 }
const hill = (over: Partial<Site> = {}): Ground => ({
  height: (x, z) => 300 + 0.4 * z + 1.6 * Math.sin(x / 17) * Math.cos(z / 23),
  site: () => ({ ...site, ...over }),
})
const rms = (a: Int16Array) => Math.sqrt(a.reduce((sum, v) => sum + v * v, 0) / a.length) / 1000

it('gives a place the same ground whenever it is visited', () => {
  const first = erode(0, 0, hill())!, other = erode(core, 0, hill({ rock: 1 }))!
  expect(other.delta).not.toEqual(first.delta)
  expect(erode(0, 0, hill())).toEqual(first)
})

it('cuts bare slopes, splits rock and leaves turf and built ground be', () => {
  const soil = rms(erode(0, 0, hill())!.delta), rock = rms(erode(0, 0, hill({ rock: 1 }))!.delta)
  const turf = rms(erode(0, 0, hill({ plants: 1 }))!.delta)
  expect(soil).toBeGreaterThan(0.08)
  expect(rock).toBeGreaterThan(0.15)
  expect(turf).toBeLessThan(0.2)
  expect(turf).toBeGreaterThan(0.02)
  expect(erode(0, 0, hill({ free: 0 }))).toBeUndefined()
})

it('heaves turf into rough ground, not into a field of like domes', () => {
  const flat: Ground = { height: () => 100, site: () => ({ ...site, plants: 1, gravel: 0 }) }
  const { delta } = erode(0, 0, flat)!
  // Domes of one spacing would line up again one spacing along.
  const alike = (step: number) => {
    let sum = 0, size = 0, mean = 0
    for (const v of delta) mean += v / delta.length
    for (let j = 0; j < side; j += 3) for (let i = 0; i < side - step; i++) {
      const p = delta[j * side + i] - mean
      sum += p * (delta[j * side + i + step] - mean)
      size += p * p
    }
    return sum / size
  }
  let last = 1
  for (const step of [2, 4, 8, 16]) {
    expect(alike(step)).toBeLessThan(last)
    last = alike(step)
  }
  expect(alike(1)).toBeGreaterThan(0.6)
})

it('works squares that overlap to nearly the same shape, and joins them without a seam', () => {
  const near = []
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) near.push(erode(i * core, j * core, hill()))
  // The strip both hold, away from either rim.
  const a = near[4]!, b = near[5]!, edge = margin / fine
  let apart = 0, size = 0
  for (let j = 60; j < side - 60; j++) {
    const p = a.delta[j * side + edge + span], q = b.delta[j * side + edge]
    apart += (p - q) ** 2
    size += p * p
  }
  expect(Math.sqrt(apart / size)).toBeLessThan(0.8)
  const here = finish(near)!
  const beside = []
  for (let j = -1; j <= 1; j++) for (let i = 0; i <= 2; i++) beside.push(erode(i * core, j * core, hill()))
  const next = finish(beside)!
  for (let j = 0; j <= span; j += 7)
    expect(Math.abs(here.heights[j * (span + 1) + span] - next.heights[j * (span + 1)])).toBeLessThan(3)
}, 60000)

it('leaves every runway level and stands walkers on the detail', () => {
  for (const s of strips) for (const { scale } of rings) expect(ground(scale).site(s.x / scale, s.z / scale).free).toBe(0)
  const { x, z } = slope(0.2, 0.5)
  const before = altitude(x, z)
  setCloseRelief(() => 0.4)
  try {
    expect(altitude(x, z)).toBeCloseTo(before + 0.4, 5)
  } finally {
    setCloseRelief(undefined)
  }
})
