import { expect, it } from 'vitest'
import { coverWidth, surveyWidth } from '../../worldsim'
import { surveyAltitude } from '../../land'
import { iceBlock, iceBlocks, iceShores, plotSize, seracs } from './calving'

it('finds glacier edges on the sea and on deep lakes, and no others', () => {
  const n = coverWidth
  const glacier = new Uint8Array(n * n), shore = new Int16Array(n * n).fill(3000), water = new Uint8Array(surveyWidth * surveyWidth)
  const fill = (j: number, i: number) => { for (let b = 0; b < 10; b++) for (let a = 0; a < 10; a++) glacier[(j + b) * n + i + a] = 255 }
  // One glacier ends in the sea, one in a lake, one in a shallow pond and one on land.
  fill(100, 100); fill(100, 200); fill(100, 300); fill(100, 400)
  for (let j = 90; j < 120; j++) for (let i = 110; i < 130; i++) shore[j * n + i] = -50
  for (let j = 90; j < 120; j++) shore[j * n + 109] = 100
  const pool = (i: number, depth: number) => { for (let j = 200; j < 220; j++) water[j * surveyWidth + 2 * i] = depth }
  pool(210, 60); pool(310, 8)
  const seeds = [...iceShores({ glacier, shore, water, left: 0, top: 0 })].flat()
  expect(seeds.filter(s => s.sea).every(s => s.x === 20 * 109)).toBe(true)
  expect(seeds.filter(s => s.sea)).toHaveLength(10)
  expect(seeds.filter(s => !s.sea)).toHaveLength(10)
  expect(seeds.filter(s => !s.sea).every(s => s.x === 20 * 209)).toBe(true)
})

it('cuts whole blocks of ice, tall ones standing and broad ones afloat', () => {
  for (let shape = 0; shape < 7; shape++) {
    const g = iceBlock(shape, 2), p = g.getAttribute('position')
    g.computeBoundingBox()
    expect([...p.array].every(Number.isFinite)).toBe(true)
    const size = g.boundingBox!
    // Every block reaches below the line it floats or stands at.
    expect(size.min.y).toBeLessThan(-0.3)
    expect(size.max.y).toBeGreaterThan(0.1)
    g.dispose()
  }
})

it('stops whoever meets the cliff or a large berg, and lets small ice by', () => {
  const ice = iceBlocks(), hits = (x: number, z: number, y: number) => ice.near({ x, z }, o =>
    Math.abs(o.x - x) < o.w / 2 && Math.abs(o.z - z) < o.d / 2 && y > o.y && y < o.y + o.h)
  const floating = { y: 0, line: 0, shape: 0, matrix: undefined!, tint: 0, blue: 0 }
  ice.piece({ ...floating, x: 500, z: -700, size: 6 })
  ice.piece({ ...floating, x: 560, z: -700, size: 0.6 })
  expect(hits(501, -699, 1)).toBe(true)
  expect(hits(501, -699, 12)).toBe(false)
  expect(hits(560, -700, 0.1)).toBe(false)
  const feet = Array.from({ length: 200 }, (_, k) => ({ x: 1000 + 1.3 * k, z: 0, nx: 0, nz: 1, s: 1.3 * k }))
  ice.front(feet)
  for (let x = 1060; x < 1200; x += 3) expect(hits(x, -5, 3), `${x}`).toBe(true)
  expect(hits(1130, 4, 3)).toBe(false)
})

it('breaks ice into towers where it pours through a gap, and never on a dome', () => {
  // How far the ground falls away to both sides of the way down, to the metre.
  const sides = (x: number, z: number) => {
    const gx = surveyAltitude(x + 12, z) - surveyAltitude(x - 12, z), gz = surveyAltitude(x, z + 12) - surveyAltitude(x, z - 12), s = Math.hypot(gx, gz)
    return (2 * surveyAltitude(x, z) - surveyAltitude(x - (gz / s) * 120, z + (gx / s) * 120) - surveyAltitude(x + (gz / s) * 120, z - (gx / s) * 120)) / 120
  }
  let towers = 0
  for (let i = -690; i < -640; i++) for (let j = -330; j < -290; j++) {
    const n = seracs(i, j).length
    if (n) expect(sides((i + 0.5) * plotSize, (j + 0.5) * plotSize)).toBeLessThan(0.12)
    towers += n
  }
  expect(towers).toBeGreaterThan(300)
})
