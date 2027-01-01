import * as T from 'three'
import { expect, it } from 'vitest'
import { altitude, apron, bank, barren, ecology, stripDistance, strips } from '../../land'
import { piece } from './leaves'
import { plantShape, scrub } from './scrub'
import { choose, shapes } from './scrubPlots'
import { PlantWind } from './wind'

it('builds closed-form plants that keep their size from one model to the next', () => {
  for (const kind of shapes.keys()) {
    const sizes = [0, 1, 2].map(level => {
      const { positions, normals, colors, indices } = plantShape(kind, level)
      const n = positions.length / 3
      expect([...positions, ...normals, ...colors].every(Number.isFinite)).toBe(true)
      expect(Math.max(...indices)).toBeLessThan(n)
      expect(indices.length % 3).toBe(0)
      const x = positions.filter((_, i) => i % 3 === 0), y = positions.filter((_, i) => i % 3 === 1)
      // Rooted in the soil where that can be seen, one metre high and about one across.
      if (level === 0) expect(Math.min(...y)).toBeLessThan(0)
      return { n, high: Math.max(...y), wide: Math.max(...x) - Math.min(...x) }
    })
    for (const { high, wide } of sizes) {
      expect(high).toBeGreaterThan(.75)
      expect(high).toBeLessThan(1.5)
      expect(wide).toBeGreaterThan(.55)
      expect(wide).toBeLessThan(1.6)
    }
    expect(sizes[0].n).toBeLessThanOrEqual(480)
    expect(sizes[1].n).toBeLessThanOrEqual(120)
    expect(sizes[2].n).toBeLessThanOrEqual(42)
  }
})

const bare = {
  blackSpruce: 0, whiteSpruce: 0, birch: 0, aspen: 0, balsamPoplar: 0, willow: 0, alder: 0, dwarfBirch: 0, tussock: 0,
  heath: 0, scree: 0, canopy: 0, moisture: 0, wetness: 0, soil: 1, permafrost: 0, burnAge: 255,
}
function stand(site: Partial<typeof bare>) {
  const count = new Map<number | undefined, number>()
  for (let i = 0; i < 4000; i++) {
    const kind = choose({ ...bare, ...site }, i % 80 * 3.1, Math.floor(i / 80) * 3.7, (i * .61803) % 1)
    count.set(kind, (count.get(kind) ?? 0) + 1)
  }
  return (...kinds: (number | undefined)[]) => kinds.reduce<number>((n, k) => n + (count.get(k) ?? 0), 0) / 4000
}
it('cuts every leaf out of a piece of its own, and faces the big ones up at the light', () => {
  // Ferns and devil's club stand in the same outline at every distance.
  for (const [kind, name] of [[2, piece.frond], [3, piece.palm]]) for (const level of [0, 1]) {
    const { positions, normals, sprigs, indices } = plantShape(kind, level)
    let leaves = 0, up = 0
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = indices.slice(i, i + 3)
      const kinds = [a, b, c].map(k => sprigs[3 * k + 2])
      // One piece, and one leaf of it, to a triangle.
      expect(new Set(kinds).size).toBe(1)
      if (Math.floor(kinds[0]) !== name) continue
      leaves++
      if (normals[3 * a + 1] > .3) up++
    }
    expect(leaves).toBeGreaterThan(30)
    expect(up / leaves).toBeGreaterThan(.8)
    expect(Math.max(...positions.map(Math.abs))).toBeLessThan(1.5)
  }
})

it('knits tundra into shrub and sedge, and fills wet forest with fern and devil’s club', () => {
  const tundra = stand({ permafrost: 1, tussock: .5, heath: .5, dwarfBirch: .4, moisture: .5 })
  expect(tundra(undefined)).toBeLessThan(.2)
  expect(tundra(4, 5)).toBe(0)
  expect(tundra(0)).toBeGreaterThan(.15)
  expect(tundra(2)).toBeGreaterThan(.15)
  const forest = stand({ canopy: .9, moisture: .8 })
  expect(forest(4, 5)).toBeGreaterThan(.4)
  expect(forest(0, 2, 3)).toBeLessThan(.15)
  expect(stand({ scree: 1, heath: .3 })(undefined)).toBeGreaterThan(.85)
})

it('stands the same plants again after a visit elsewhere, clear of water, strips and trails', () => {
  const scene = new T.Scene(), update = scrub(scene, new T.Texture(), new PlantWind())
  const group = scene.children[0]
  const meshes = () => group.children as T.Mesh<T.InstancedBufferGeometry>[]
  const visit = (x: number, z: number) => {
    const eye = new T.Vector3(x, altitude(x, z) + 1.7, z)
    for (let i = 0; i < 200; i++) update(eye, 0xffffff, false, false)
  }
  const rows = () => meshes().map(m => {
    const { data } = m.geometry.getAttribute('root') as T.InterleavedBufferAttribute
    return Array.from(data.array.slice(0, m.geometry.instanceCount * data.stride))
  })
  visit(60, -230)
  const first = rows(), roots: number[][] = []
  for (const row of first) for (let i = 0; i < row.length; i += 15) roots.push(row.slice(i, i + 15))
  expect(roots.length).toBeGreaterThan(1500)
  for (const [x, y, z] of roots) {
    if (barren(x, z) || bank(x, z) < 4.9 || apron(x, z) < 3.9 || strips.some(s => stripDistance(s, x, z) < 8.9)) throw Error(`plant on kept ground at ${x}, ${z}`)
    expect(ecology(x, z)).toBeDefined()
    expect(y).toBeGreaterThan(.69)
  }
  const drawn = meshes().reduce((n, m) => n + m.geometry.instanceCount * m.geometry.getAttribute('position').count, 0)
  expect(drawn).toBeLessThan(3_200_000)
  visit(900, -900)
  visit(60, -230)
  expect(rows()).toEqual(first)
  update(new T.Vector3(60, 700, -230), 0xffffff, false, false)
  expect(group.visible).toBe(false)
}, 300000)
