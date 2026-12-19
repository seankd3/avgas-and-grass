import * as T from 'three'
import { expect, it } from 'vitest'
import { cut, finish, type Ring } from './clothing'
import { surface } from './finishes'
import { glove } from './glove'

it('keeps the palm lighting continuous across the leather pattern cut', () => {
  const { cuff } = glove(new T.MeshStandardMaterial())
  const { uv, normal, color } = (cuff.children[0] as T.Mesh).geometry.attributes
  // The shell and the stud are batched. Only the shell spans the full atlas width.
  const seam = new Map<number, number>()
  for (let i = 0; i < uv.count; i++) if (uv.getX(i) === 0) seam.set(uv.getY(i), i)
  expect(seam.size).toBeGreaterThan(0)
  const matched = new Set<number>()
  for (let i = 0; i < uv.count; i++) {
    if (uv.getX(i) !== 1) continue
    const j = seam.get(uv.getY(i))!
    for (const field of [normal, color]) {
      const a = new T.Vector3().fromBufferAttribute(field, i)
      expect(a.distanceTo(new T.Vector3().fromBufferAttribute(field, j))).toBeLessThan(1e-6)
    }
    matched.add(j)
  }
  expect(matched.size).toBe(seam.size)
})

it('keeps distinct scuffs on the five knuckles through a grip change', () => {
  const { palm, flex } = glove(new T.MeshStandardMaterial())
  const { uv, color } = (palm.getObjectByName('Articulated leather') as T.Mesh).geometry.attributes
  function scuffs() {
    const shades = []
    for (let i = 0; i < uv.count; i++)
      if (uv.getX(i) === 0.5 && uv.getY(i) === 99 / 512) shades.push(color.getY(i))
    return shades
  }
  const start = scuffs()
  expect(new Set(start).size).toBe(5)
  flex('open', 'pinch', 0.6)
  expect(scuffs()).toEqual(start)
})

it('smooths the grain where oil darkens the boot leather without adding maps', () => {
  const leather = finish(false)
  expect(leather.roughnessMap).toBe(leather.map)
  const dye = (leather.map as T.DataTexture).image.data as Uint8Array
  const normal = (leather.normalMap as T.DataTexture).image.data as Uint8Array
  const dark = [], light = []
  for (let i = 0; i < dye.length; i += 4) {
    const slope = Math.hypot(normal[i] - 128, normal[i + 1] - 128)
    if (dye[i] < 200) dark.push(slope)
    if (dye[i] > 228) light.push(slope)
  }
  expect(mean(dark)).toBeLessThan(mean(light) * 0.8)
})

it('polishes raised walnut diamonds more than their recessed cuts', () => {
  const { roughnessMap } = surface(true)
  const { width, height } = roughnessMap.image
  const data = roughnessMap.image.data as Uint8Array
  // Across the centre of the panel each diamond occupies 1/32 of the stock.
  function roughness(offset: number) {
    const samples = []
    for (let i = 5; i < 27; i++) {
      const x = (i + offset) * width / 32
      samples.push(data[4 * (height / 2 * width + x) + 1])
    }
    return mean(samples)
  }
  expect(roughness(0)).toBeLessThan(roughness(0.5) - 8)
})

const sides = 28
// One station between two caps. Returns the middle ring's points and shades.
function station(ring: Ring, pleat = 0.056) {
  const part = cut(new T.Group(), new T.MeshBasicMaterial(), 0xffffff, [[ring[0] - 0.01, 0.01, 0.01], ring, [ring[0] + 0.01, 0.01, 0.01]], pleat, sides)
  const p = part.geometry.attributes.position, c = part.geometry.attributes.color
  return Array.from({ length: sides + 1 }, (_, j) => ({
    y: p.getY(sides + 1 + j),
    r: Math.hypot(p.getX(sides + 1 + j), p.getY(sides + 1 + j)),
    shade: c.getX(sides + 1 + j),
  }))
}
const spread = (values: number[]) => Math.max(...values) - Math.min(...values)
const mean = (v: number[]) => v.reduce((a, b) => a + b) / v.length
// How far the folds push the cloth off the same station cut without pleats.
function folds(ring: Ring, from: number, to: number) {
  const folded = station(ring), smooth = station(ring, 0)
  return mean(folded.slice(from, to).map((v, i) => Math.abs(v.r - smooth[from + i].r)))
}

it('draws a taut face flat and pale and gathers its slack behind', () => {
  // Several stations along the leg, so the result does not hang on one phase of the folds.
  for (const z of [0.11, 0.23, 0.37]) {
    const loose = station([z, 0.08, 0.08]), taut = station([z, 0.08, 0.08, 0, 0, 1, 1])
    const top = (s: typeof loose) => s.slice(2, sides / 2 - 1), bottom = (s: typeof loose) => s.slice(sides / 2 + 2, sides - 1)
    // The crown comes down and the folds across it smooth out.
    expect(Math.max(...top(taut).map(v => v.y))).toBeLessThan(Math.max(...top(loose).map(v => v.y)))
    expect(folds([z, 0.08, 0.08, 0, 0, 1, 1], 2, sides / 2 - 1)).toBeLessThan(folds([z, 0.08, 0.08], 2, sides / 2 - 1) * 0.6)
    // The stretched face reads lighter, and the fabric behind folds deeper and darker.
    expect(mean(top(taut).map(v => v.shade))).toBeGreaterThan(mean(top(loose).map(v => v.shade)))
    expect(folds([z, 0.08, 0.08, 0, 0, 1, 1], sides / 2 + 2, sides - 1)).toBeGreaterThan(folds([z, 0.08, 0.08], sides / 2 + 2, sides - 1))
    expect(mean(bottom(taut).map(v => v.shade))).toBeLessThan(mean(bottom(loose).map(v => v.shade)))
  }
})

it('stacks gathered cloth into deeper folds without changing a plain station', () => {
  const plain = station([0.2, 0.06, 0.06]), same = station([0.2, 0.06, 0.06, 0, 0, 1, 0])
  expect(same).toEqual(plain)
  const gathered = station([0.2, 0.06, 0.06, 0, 0, 1.75])
  expect(folds([0.2, 0.06, 0.06, 0, 0, 1.75], 0, sides)).toBeCloseTo(folds([0.2, 0.06, 0.06], 0, sides) * 1.75, 5)
  const cloth = (s: typeof plain) => s.filter((_, j) => j !== sides / 2).map(v => v.shade)
  expect(spread(cloth(gathered))).toBeGreaterThan(spread(cloth(plain)) * 1.5)
  for (const v of [...plain, ...gathered]) expect(v.shade).toBeGreaterThan(0.3)
})
