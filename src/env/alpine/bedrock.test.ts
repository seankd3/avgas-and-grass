import { expect, it } from 'vitest'
import survey from '../../survey.json'
import sheet from './bedrock.json'
import { granite, layered, lava, metamorphic, neighbourhood, rockKind, rockKindsNear } from './bedrock'

it('belongs to the land the game ships', () => {
  // A new land needs a new map. See tools/alaska/bedrock.py.
  expect(sheet.map).toEqual(survey.map)
  expect(sheet.runs.reduce((sum, n, k) => sum + (k % 2 ? n : 0), 0)).toBe(sheet.cols * sheet.rows)
})

it('puts every kind of rock where the land was grown on it', () => {
  // Granite north of home, beds under it, lava and old rock in the south-west.
  expect(rockKind(2000, -18000)).toBe(granite)
  expect(rockKind(0, 6000)).toBe(layered)
  expect(rockKind(-21500, 17500)).toBe(lava)
  expect(rockKind(-17500, 9500)).toBe(metamorphic)
})

it('knows every kind in sight from anywhere in a neighbourhood', () => {
  let mixed = 0
  for (let x = -21000; x < 21000; x += 1370) for (let z = -21000; z < 21000; z += 1130) {
    const seen = new Set<number>()
    for (let u = 0; u <= neighbourhood; u += 40) for (let v = 0; v <= neighbourhood; v += 40) seen.add(rockKind(x + u, z + v))
    if (seen.size > 1) mixed++
    for (const [u, v] of [[0, 0], [neighbourhood, 0], [0, neighbourhood], [neighbourhood, neighbourhood], [200, 200]])
      expect(rockKindsNear(x + u, z + v)).toBeGreaterThanOrEqual(seen.size)
  }
  expect(mixed).toBeGreaterThan(20)
})
