import { expect, it } from 'vitest'
import { coverWidth, inland, landAt, region, shoreCover, shoreGap, surveyWidth } from '../../worldsim'
import { lake, nearest } from '../../../tests/spots'
import { coverBytes } from '../cover'
import { farWaterLib, wetByte } from './farWater'

const ones = (n: number) => [1, 2, 4, 8].filter(b => n & b).length

it('packs four nodes so that any average still tells how wet the ground is', () => {
  expect(new Set(wetByte).size).toBe(16)
  for (let a = 0; a < 16; a++) {
    expect(Math.abs(wetByte[a] / 255 - ones(a) / 4)).toBeLessThan(0.19)
    for (let b = 0; b < 16; b++) if (ones(a) < ones(b)) expect(wetByte[a]).toBeLessThan(wetByte[b])
  }
})

it('gives back every wet node of the land, as the shader reads it', () => {
  const nodes = farWaterLib.match(/int\[16\]\(([^)]+)\)/)![1].split(',').map(Number)
  const bytes = coverBytes(region!), { water } = region!
  let wet = 0
  for (let j = 0; j < coverWidth - 1; j += 3) for (let i = 0; i < coverWidth - 1; i += 3) {
    const pattern = nodes[Math.floor(bytes[4 * (2 * coverWidth * coverWidth + j * coverWidth + i) + 3] / 255 * 15 + 0.5)]
    for (let k = 0; k < 4; k++) {
      const code = water[(2 * j + (k >> 1)) * surveyWidth + 2 * i + (k & 1)]
      if (((pattern >> k) & 1) !== +(code > 0 && code < 255)) throw Error(`Wrong water at ${i},${j}`)
      wet += (pattern >> k) & 1
    }
  }
  expect(wet).toBeGreaterThan(100)
})

it('draws the far shore along the near one', () => {
  const body = farWaterLib.match(/float bankCover\(vec2 p\)\{([^}]+)\}/)![1].replace(/\bsin\b/g, 'Math.sin')
  const far = new Function('p', body) as (p: { x: number; y: number }) => number
  for (const [x, z] of [[0, 0], [310.5, -72], [-55630, -99910], [18660, -72420]])
    expect(far({ x, y: z })).toBeCloseTo(shoreCover(x, z) - 0.02, 6)
})

it('measures the gap to the water, which closes at the shore', () => {
  const at = nearest((x, z) => !!shoreGap(x, z) && inland(x + 4, z) > 0, 4, lake(0.6), 3000)
  expect(landAt(at.x, at.z)).toBeDefined()
  let last = shoreGap(at.x, at.z)!
  for (let k = 0; k <= 40; k++) {
    const gap = shoreGap(at.x + k * 0.1, at.z)!
    expect(Math.abs(gap - last)).toBeLessThan(0.5)
    if (inland(at.x + k * 0.1, at.z) > 0) expect(gap).toBe(0)
    last = gap
  }
  expect(last).toBe(0)
})
