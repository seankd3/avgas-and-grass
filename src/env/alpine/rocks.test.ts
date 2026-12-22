// @ts-ignore Node typings are omitted from the browser project.
import { readFile } from 'node:fs/promises'
// @ts-ignore Node typings are omitted from the browser project.
import { gunzipSync } from 'node:zlib'
import * as T from 'three'
import { beforeAll, expect, it } from 'vitest'
import { altitude, approach, bank, random } from '../../land'
import { inland, loadRegion } from '../../worldsim'
import { brokenStone, fracturedRock, shapes } from './fracture'
import { rockPlot } from './rocks'

beforeAll(() => loadRegion(async (r, c) => gunzipSync(await readFile(`public/worldsim/${r}-${c}.bin`))), 60000)

it('cuts closed rocks with outward faces and unit normals', () => {
  for (let shape = 0; shape < shapes; shape++) for (const detail of [1, 2, 7]) {
    const g = fracturedRock(4021 + shape * 977, detail)
    const p = g.getAttribute('position'), n = g.getAttribute('normal')
    const [a, b, c, m] = Array.from({ length: 4 }, () => new T.Vector3())
    let volume = 0
    for (let i = 0; i < p.count; i += 3) {
      a.fromBufferAttribute(p, i)
      b.fromBufferAttribute(p, i + 1)
      c.fromBufferAttribute(p, i + 2)
      volume += a.dot(b.clone().cross(c)) / 6
      m.fromBufferAttribute(n, i)
      expect(m.length()).toBeCloseTo(1, 3)
      expect(m.dot(a)).toBeGreaterThan(0)
    }
    expect(volume).toBeGreaterThan(0.4)
    expect(volume).toBeLessThan(4)
    g.dispose()
  }
})

it('lays the same dry, seated scree on every visit and keeps it off the approaches', () => {
  let rocks = 0, large = 0
  // Above Spruce Creek, and the walls around the Needle Pass strip.
  for (const [left, top] of [[132, -17], [168, -28], [181, -87], [184, -588], [196, -612]])
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
      const plot = rockPlot(left + i, top + j, false)
      expect(rockPlot(left + i, top + j, false).map((r) => r.matrix.elements)).toEqual(plot.map((r) => r.matrix.elements))
      for (const { x, y, z, size } of plot) {
        expect(approach(x, z)).toBe(false)
        expect(bank(x, z)).toBeGreaterThan(0)
        expect(inland(x, z)).toBe(0)
        // The centre never rises clear of the ground under it.
        expect(y - altitude(x, z)).toBeLessThanOrEqual(0.13 * size)
        rocks++
        if (size > 1) large++
      }
    }
  expect(rocks).toBeGreaterThan(300)
  expect(large).toBeGreaterThan(3)
})

it('buries the foot of a batched boulder all the way round on a slope', () => {
  const rng = random(31)
  let placed = 0
  for (let k = 0; k < 80; k++) {
    const x = 3100 + rng() * 200, z = -9800 + rng() * 120
    const points: number[][] = []
    const sink = { color: new T.Color(), indices: [] as number[],
      vertex: (u: number, y: number, v: number) => points.push([u, y, v]) - 1 }
    if (!brokenStone(sink, rng, x, z, 0.3 + rng())) continue
    placed++
    const low = new Array(8).fill(Infinity)
    for (const [u, y, v] of points) {
      const sector = Math.floor(((Math.atan2(v - z, u - x) / Math.PI + 1) / 2) * 7.999)
      low[sector] = Math.min(low[sector], y - altitude(u, v))
    }
    for (const gap of low) expect(gap).toBeLessThan(0)
  }
  expect(placed).toBeGreaterThan(20)
})
