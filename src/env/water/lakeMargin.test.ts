import * as T from 'three'
import { expect, it } from 'vitest'
import { altitude, bank, localPoint, strips } from '../../land'
import { inland, loadRegion } from '../../worldsim'
import { Atmosphere } from '../../weather/atmosphere'
import { groundBatch } from '../groundBatch'
import { dressShore, lakeMargin } from './lakeMargin'
import { waterWind } from './wind'

function pocket(cx: number, cz: number) {
  const sample = lakeMargin(cx - 64, cz - 64, 128)!
  let sedge = 0, gravel = 0, wood = 0, roots = 0
  const color = new T.Color()
  const sink = {
    color, indices: [],
    vertex() { return gravel++ },
    brush(x: number, y: number, z: number) {
      if (bank(x, z) <= 0 || y < 0 || inland(x, z)) throw Error('wet sedge')
      sedge++
    },
    limb(x: number, _y: number, z: number, a: number, length: number) {
      for (let t = 0; t <= length; t += 0.1) {
        const u = x + Math.cos(a) * t, v = z + Math.sin(a) * t
        if (bank(u, v) <= 0 || inland(u, v)) throw Error('wet limb')
      }
      if (length < 1) roots++
      else {
        const d = bank(x, z)
        expect(Math.abs(bank(x + Math.cos(a) * length, z + Math.sin(a) * length) - d)).toBeLessThan(0.1)
        wood++
      }
    },
  }
  for (let z = cz - 40; z < cz + 40; z += 2)
    for (let x = cx - 32; x < cx + 32; x += 2) {
      const shore = sample(x, z, bank(x, z))
      if (shore) dressShore(sink, x, altitude(x, z), z, shore)
    }
  return { sedge, gravel, wood, roots, shelter: sample(cx, cz, bank(cx, cz))!.shelter }
}

it('follows the west bank from sheltered sedge and rooted drift to a swept point', () => {
  const cove = pocket(-11005, -4650), point = pocket(-10910, -4200)
  expect(cove.shelter).toBeGreaterThan(0.8)
  expect(point.shelter).toBeLessThan(0.2)
  expect(cove.sedge).toBeGreaterThan(point.sedge + 100)
  expect(point.gravel).toBeGreaterThan(cove.gravel + 100)
  expect(cove.wood).toBeGreaterThan(0)
  expect(cove.roots).toBeGreaterThan(0)
})

it('leaves the pier approach, Split Tail and the valley outside the scatter', () => {
  expect(lakeMargin(-8704, 3456, 128)).toBeUndefined()
  expect(lakeMargin(384, -1152, 128)).toBeUndefined()
  const lodge = strips.find(s => s.type === 'lodge')!
  let checked = 0
  for (let across = 50; across < 430; across++) {
    const { x, z } = localPoint(lodge, across, 0)
    const d = bank(x, z)
    if (d <= 0 || d > 8) continue
    expect(lakeMargin(x - 64, z - 64, 128)!(x, z, d)?.distance).toBe(0)
    checked++
  }
  expect(checked).toBeGreaterThan(0)
})

it('keeps the shore batch fixed through a wind reversal', () => {
  const wx = new Atmosphere(), wind = waterWind()
  const batch = (speed: number) => {
    wx.set({ wx: speed, wz: 0, gust: 0 }, 0)
    wind.update(0.1, new T.Vector3(-11005, 10, -4650), wx)
    return groundBatch(-11040, -4700, 128)!
  }
  const a = batch(14), b = batch(-14)
  const p = a.getAttribute('position')
  expect(p.count).toBeLessThan(65536)
  let nearest = Infinity
  for (let i = 0; i < p.count; i++) nearest = Math.min(nearest, bank(p.getX(i), p.getZ(i)))
  expect(nearest).toBeGreaterThan(0)
  expect(nearest).toBeLessThan(5)
  for (const key of ['position', 'color', 'uv'])
    expect(a.getAttribute(key).array).toEqual(b.getAttribute(key).array)
  expect(a.index!.array).toEqual(b.index!.array)
})

it('uses the interpolated survey lake boundary and rejects stream-only cells', async () => {
  const count = 441 ** 2
  const dry = new Uint8Array(13 * count), tile = dry.slice()
  // Central tile, lake at (1000, 0) and channel at (1400, 0).
  tile[3 * count + 220 * 441 + 270] = 40
  tile[3 * count + 220 * 441 + 290] = 231
  await loadRegion(async (row, col) => row === 2 && col === 2 ? tile : dry, undefined, true)
  const sample = lakeMargin(960, -64, 128)!
  expect(inland(1019, 0)).toBeGreaterThan(0)
  expect(sample(1019, 0, bank(1019, 0))?.distance).toBe(0)
  expect(inland(1024, 0)).toBe(0)
  expect(sample(1024, 0, bank(1024, 0))?.distance).toBe(4)
  expect(lakeMargin(1344, -64, 128)).toBeUndefined()
})
