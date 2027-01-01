import type { BufferAttribute } from 'three'
import { expect, it } from 'vitest'
import { glsl } from '../../../tests/glsl'
import { patch, row } from '../patch'
import { connectCrests } from './crest'
import { ridgeMap, ridgeProfile, rootSize } from './horizon'
import { dressing, needsTransition, transition, type Dress } from './morph'

it('stores shared root heights once across negative coordinates and ignores skirts', () => {
  const { map, record } = ridgeMap()
  const west = patch(-rootSize, -rootSize, rootSize)
  const pos = west.getAttribute('position')
  pos.setY(row * row - 1, 1600)
  pos.setY(row * row - 2, 800)
  pos.setY(row * row - row - 1, 480)
  record(west)
  const data = map.image.data!
  expect(data[0]).toBe(100)
  expect(data[511]).toBe(50)
  expect(data[511 * 512]).toBe(30)
  const version = map.version
  record(west)
  expect(map.version).toBe(version)
  map.dispose()
})

it('hides reflected sky behind the steepest visible ridge in the viewing direction', () => {
  const { ridgeRise } = glsl(ridgeProfile, {
    ridges: 0,
    textureLod(_: number, uv: number[]) {
      const x = (uv[0] - .5) * 512 * 256
      const h = x === 512 ? 160 : x === 1280 ? 256 : 32
      return [h / 4080]
    },
  })
  // From the water the lower, closer hill masks the summit. Climb
  // above it and the more distant mountain sets the horizon.
  expect(ridgeRise([.5, .5], [1, 0], 32)).toBeCloseTo(128 / 512, 6)
  expect(ridgeRise([.5, .5], [1, 0], 160)).toBeCloseTo(96 / 1280, 6)
  expect(ridgeRise([.5, .5], [-1, 0], 32)).toBe(0)
})

it('follows the parent diagonal, keeps the skirt attached and restores the fine grid exactly', () => {
  const parent = patch(-1024, 0, 512)
  const child = patch(-1024, 0, 256)
  const p = parent.getAttribute('position') as BufferAttribute
  const c = child.getAttribute('position') as BufferAttribute
  const n = child.getAttribute('normal') as BufferAttribute
  p.setY(0, 990)
  p.setY(1, 1030)
  p.setY(row, 1010)
  p.setY(row + 1, 980)
  connectCrests(parent, 512)
  c.setY(row + 1, 1100)
  c.setY(1, 1060)
  c.setY(row * row + 1, 1020)
  c.setY(row, 0)
  const before = c.array.slice(), normals = n.array.slice()
  const morph = transition(parent, child)
  morph(.5)
  expect(c.getY(row + 1)).toBe(1060)
  morph(1)
  expect(c.getY(row + 1)).toBe(1020)
  expect(c.getY(1)).toBe(1010)
  expect(c.getY(row * row + 1)).toBe(970)
  expect(c.getY(row)).toBe(0)
  morph(.34)
  morph(0)
  expect(c.array).toEqual(before)
  expect(n.array).toEqual(normals)
})

it('skips uploads on lowland tiles (<70 m) and quantizes deterministically without history-dependent edge drift', () => {
  const parent = patch(-1024, 0, 512)
  const child = patch(-1024, 0, 256)
  const p = parent.getAttribute('position') as BufferAttribute
  const c = child.getAttribute('position') as BufferAttribute
  const n = child.getAttribute('normal') as BufferAttribute
  for (let k = 0; k < p.count; k++) p.setY(k, 20)
  for (let k = 0; k < c.count; k++) c.setY(k, 20)
  const v0 = c.version, n0 = n.version
  const lowland = transition(parent, child)
  lowland(0.5)
  lowland(1)
  lowland(0)
  expect(c.version).toBe(v0)
  expect(n.version).toBe(n0)

  p.setY(0, 990)
  p.setY(1, 1030)
  c.setY(1, 1060)
  const childB = child.clone()
  const cB = childB.getAttribute('position') as BufferAttribute
  const nB = childB.getAttribute('normal') as BufferAttribute
  const alpineA = transition(parent, child)
  const alpineB = transition(parent, childB)
  alpineA(0.5)
  const vAfter = c.version
  alpineA(0.505) // same 1/50 quantization bucket as 0.5 -> skips upload
  expect(c.version).toBe(vAfter)
  // Different history arriving at the exact same weight must match byte-for-byte.
  alpineB(1)
  alpineB(0.505)
  expect(c.array).toEqual(cB.array)
  expect(n.array).toEqual(nB.array)
  alpineA(1)
  expect(c.version).toBeGreaterThan(vAfter)
  expect(c.getY(1)).toBe(1010)
  const vAtOne = c.version
  alpineA(0.995) // same quantization bucket as 1 -> skips upload
  expect(c.version).toBe(vAtOne)
  alpineA(0)
  expect(c.getY(1)).toBe(1060)
})

it('needsTransition matches the 70 m lowland floor and skirt lift of transition()', () => {
  const parent = patch(-1024, 0, 512)
  const child = patch(-1024, 0, 256)
  const p = parent.getAttribute('position') as BufferAttribute
  const c = child.getAttribute('position') as BufferAttribute
  const step = c.getX(1) - c.getX(0)
  const pArr = p.array as Float32Array
  const cArr = c.array as Float32Array

  // Both strictly below 70 m -> false
  for (let k = 0; k < p.count; k++) p.setY(k, 20)
  for (let k = 0; k < c.count; k++) c.setY(k, 20)
  expect(needsTransition(cArr, pArr, step)).toBe(false)

  // Parent high (>70 m), child lowland -> false
  p.setY(0, 120)
  expect(needsTransition(cArr, pArr, step)).toBe(false)

  // Child high (>70 m), parent lowland -> false
  p.setY(0, 20)
  c.setY(0, 120)
  expect(needsTransition(cArr, pArr, step)).toBe(false)

  // Both >70 m -> true
  p.setY(0, 120)
  expect(needsTransition(cArr, pArr, step)).toBe(true)

  // Rim below 70 m, but skirt vertex lifted by step*2.5 crosses 70 m -> true
  c.setY(0, 20)
  c.setY(row * row, 71 - step * 2.5)
  expect(needsTransition(cArr, pArr, step)).toBe(true)
})

it('grows the plants and snow of a fine tile out of its parent, meets its neighbours all the way and lands on its own', () => {
  const read = (g: ReturnType<typeof patch>) => Object.fromEntries((['biome', 'grove', 'lie'] as const).map(n => [n, g.getAttribute(n).array])) as unknown as Dress
  // Wooded slopes behind home, where the canopy changes from one node to the next.
  const x = -4096, z = -4096, whole = patch(x, z, 128), indices = whole.getIndex()!.array
  const west = dressing(read(whole), read(patch(x, z, 64)), 0, 0, indices)!, east = dressing(read(whole), read(patch(x + 64, z, 64)), 1, 0, indices)!
  const own = read(patch(x, z, 64)), last = row - 1
  for (const amount of [1, 0.5, 0.25]) {
    const a = west(amount)!, b = east(amount)!
    for (let j = 0; j < row; j++) for (const n of ['biome', 'grove', 'lie'] as const) for (let c = 0; c < 4; c++)
      expect(a[n][4 * (j * row + last) + c]).toBeCloseTo(b[n][4 * j * row + c], 3)
    if (amount < 1) continue
    // Whole on the parent's side it is the parent, at the nodes they share.
    for (let j = 0; j < row; j += 2) for (let i = 0; i < row; i += 2) for (let c = 0; c < 4; c++)
      expect(a.biome[4 * (j * row + i) + c]).toBeCloseTo(read(whole).biome[4 * ((j / 2) * row + i / 2) + c], 3)
  }
  expect(west(0.25)).toBeUndefined()
  const back = west(0)!
  for (const n of ['biome', 'grove', 'lie'] as const) expect(Array.from(back[n])).toEqual(Array.from(own[n]))
})

it('tells snow to keep back from a wall at every point that touches one, and nowhere else', () => {
  const g = patch(-3704, -9216, 64), p = g.getAttribute('position'), grove = g.getAttribute('grove')
  let kept = 0
  for (let j = 1; j < row - 1; j++) for (let i = 1; i < row - 1; i++) {
    const k = j * row + i
    let steepest = 0
    for (const to of [k - 1, k + 1, k - row, k + row, k - row - 1, k - row + 1, k + row - 1, k + row + 1])
      steepest = Math.max(steepest, Math.abs(p.getY(to) - p.getY(k)) / Math.max(.01, Math.hypot(p.getX(to) - p.getX(k), p.getZ(to) - p.getZ(k))))
    if (grove.getY(k) > 0) continue
    if (steepest > 2.25) expect(grove.getY(k)).toBeLessThan(-.95), kept++
    if (steepest < 1.35) expect(grove.getY(k)).toBeCloseTo(0, 5)
  }
  expect(kept).toBeGreaterThan(20)
})
