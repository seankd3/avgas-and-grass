import * as T from 'three'
import { expect, it } from 'vitest'
import { altitude, bank, localPoint, strips } from '../../land'
import { freshwaterKind, inland } from '../../worldsim'
import { ground, lake, nearest } from '../../../tests/spots'
import { Atmosphere } from '../../weather/atmosphere'
import { groundBatch } from '../groundBatch'
import { dressShore, lakeMargin, wade } from './lakeMargin'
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
        wood++
      }
    },
  }
  for (let z = cz - 40; z < cz + 40; z += 2)
    for (let x = cx - 32; x < cx + 32; x += 2) {
      const shore = sample(x, z, bank(x, z))
      if (shore) dressShore(sink, x, altitude(x, z), z, shore)
    }
  return { sedge, gravel, wood, roots }
}

const shores = () => {
  const at = lake(0.6)
  const edge = nearest((x, z) => freshwaterKind(x, z) === 'lake' && !inland(x, z), 4, at, 3000)
  return edge
}

it('dresses the bank of a lake, always on dry ground', () => {
  const { x, z } = shores()
  const { sedge, gravel, wood } = pocket(x, z)
  expect(sedge + gravel + wood).toBeGreaterThan(20)
})

it('leaves the pier and dry country outside the scatter', () => {
  const [left, top] = ground((_x, _z, _y, rise) => rise > 0.2, 1)
  expect(lakeMargin(left, top, 128)).toBeUndefined()
  const lodge = strips.find(s => s.type === 'lodge')!
  let checked = 0
  for (let across = 50; across < 430; across++) {
    const { x, z } = localPoint(lodge, across, 0)
    const shore = lakeMargin(x - 64, z - 64, 128)?.(x, z, 300)
    if (!shore) continue
    expect(shore.distance).toBe(0)
    checked++
  }
  expect(checked).toBeGreaterThan(0)
})

it('keeps the shore batch fixed through a wind reversal', () => {
  const wx = new Atmosphere(), wind = waterWind(), edge = shores()
  const batch = (speed: number) => {
    wx.set({ wx: speed, wz: 0, gust: 0 }, 0)
    wind.update(0.1, new T.Vector3(edge.x, 10, edge.z), wx)
    return groundBatch(Math.floor(edge.x / 128) * 128, Math.floor(edge.z / 128) * 128, 128)!
  }
  const a = batch(14), b = batch(-14)
  const p = a.getAttribute('position')
  expect(p.count).toBeLessThan(65536)
  for (const key of ['position', 'color', 'uv'])
    expect(a.getAttribute(key).array).toEqual(b.getAttribute(key).array)
  expect(a.index!.array).toEqual(b.index!.array)
})

it('measures to the drawn edge of a lake and ignores streams', () => {
  const { x, z } = shores()
  const sample = lakeMargin(x - 64, z - 64, 128)!
  let wet = 0, dry = 0
  for (let k = -40; k <= 40; k++) {
    const shore = sample(x + k, z, 300)
    if (inland(x + k, z)) {
      wet++
      if (shore) expect(shore.distance).toBe(0)
    } else if (shore && shore.distance > 0) dry++
  }
  expect(wet).toBeGreaterThan(0)
  expect(dry).toBeGreaterThan(0)
})

it('stands stones and reeds in the shallows, with their feet on the bed', () => {
  const { x, z } = shores(), sample = lakeMargin(x - 64, z - 64, 128)!
  let wading = 0, piece: { y: number; bed: number }[] = []
  const sink = {
    color: new T.Color(), indices: [],
    vertex(px: number, y: number, pz: number) { return piece.push({ y, bed: altitude(px, pz) }) - 1 },
    brush() {}, limb() {},
  }
  for (let v = z - 40; v < z + 40; v += 1.5) for (let u = x - 40; u < x + 40; u += 1.5) {
    const depth = inland(u, v), shore = sample(u, v, bank(u, v))
    if (!depth || !shore) continue
    piece = []
    dressShore(sink, u, altitude(u, v), v, shore)
    if (!piece.length) continue
    expect(depth).toBeLessThanOrEqual(wade)
    wading++
    // Something of every piece reaches the ground, and none of it floats high above.
    expect(Math.min(...piece.map(p => p.y - p.bed))).toBeLessThan(0.02)
    expect(Math.max(...piece.map(p => p.y - p.bed))).toBeLessThan(2)
  }
  expect(wading).toBeGreaterThan(5)
})
