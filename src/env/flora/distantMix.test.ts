import { expect, it } from 'vitest'
import { species } from '../boughs'
import type { Ecology } from '../ecology'
import { distantRoots } from '../treeline'
import { distantCrown, groveSite } from './distantMix'

const site: Ecology = {
  canopy: 0.8, burn: 0, high: 0, blackSpruce: 0.5, birch: 0.1, aspen: 0.2, balsamPoplar: 0.3, willow: 0, alder: 0, grown: 1,
}

it('preserves the chosen grove, vigour, slope and canopy lift in the existing Float32 slot', () => {
  for (const id of [0, 7, 12, 15]) for (const vigour of [0, .45, 1]) {
    for (const canopy of [0, .57, 1]) for (const willow of [0, .61, 1]) {
      const stand = { ...site, canopy, willow }
      const packed = Math.fround(groveSite(id, vigour, stand, .37, -.62))
      expect(Math.floor(packed)).toBe(id)
      const bits = (packed - id) * 1048576
      expect((bits & 15) - 7).toBe(4)
      expect(((bits >> 4) & 15) - 7).toBe(-6)
      expect(Math.abs(((bits >> 8) & 7) / 7 - Math.max(0, willow - .6 * (1 - willow)))).toBeLessThan(.072)
      expect(Math.abs(((bits >> 11) & 15) / 15 - canopy)).toBeLessThan(.034)
      expect(Math.abs((bits >> 15) / 31 - vigour)).toBeLessThan(.017)
    }
  }
})

it('draws the near stand mix of poplar, aspen, birch and both spruces', () => {
  const counts = new Map<string, number>()
  const n = 4000
  for (let i = 0; i < n; i++) {
    const [tree] = distantCrown(site, i * 13, i * 7, (i + 0.5) / n, (i * 0.618) % 1, 0.5)
    const id = Math.floor(Math.fround(tree))
    const kind = Object.entries(species).find(([, s]) => id >= s.start && id < s.start + s.count)![0]
    counts.set(kind, (counts.get(kind) ?? 0) + 1)
  }
  // Poplar, aspen and birch take the first 60 per cent of rolls. Black
  // spruce takes every roll above 0.5, which leaves no white spruce.
  expect(counts.get('poplar')! / n).toBeCloseTo(0.3, 2)
  expect(counts.get('aspen')! / n).toBeCloseTo(0.2, 2)
  expect(counts.get('birch')! / n).toBeCloseTo(0.1, 2)
  expect(counts.get('black')! / n).toBeCloseTo(0.4, 2)
  expect(counts.get('white')).toBeUndefined()
})

it('packs vigour below the species index and steps exposed cover down', () => {
  const [tree, tall] = distantCrown(site, 400, -2300, 0.05, 0.99, 1)
  const stored = Math.fround(tree)
  expect(Math.floor(stored)).toBe(species.poplar.start)
  expect(stored - Math.floor(stored)).toBeLessThan(0.99)
  const [, short] = distantCrown({ ...site, canopy: 0.1 }, 400, -2300, 0.05, 0.99, 1)
  expect(short).toBeLessThan(tall * 0.7)
  // Spruce are taller than hardwoods of the same vigour and size.
  const [, spruce] = distantCrown(site, 400, -2300, 0.99, 0.5, 1)
  expect(spruce).toBeCloseTo(tall / 0.8, 5)
})

it('keeps every distant root and draws real hardwood variety along Otter Bar', () => {
  const ids = new Set<number>()
  for (const [x, z] of [-3072, -2048, -1024, 0, 1024, 2048].flatMap(x => [-4096, -3072, -2048, -1024].map(z => [x, z]))) {
    const { roots, trees } = distantRoots(x, z)
    expect(trees.length).toBe((roots.length / 3) * 2)
    for (let i = 0; i < trees.length; i += 2) {
      ids.add(Math.floor(trees[i]))
      expect(trees[i + 1]).toBeGreaterThan(2) // the lowest stand near the last trees
    }
  }
  for (const id of [species.aspen.start, species.poplar.start, species.birch.start]) expect(ids).toContain(id)
  expect(Math.max(...ids)).toBeLessThan(16)
})
