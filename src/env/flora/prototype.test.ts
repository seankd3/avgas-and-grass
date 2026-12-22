import { Vector3 } from 'three'
import { afterEach, expect, it, vi } from 'vitest'

// Prototype meshes need a canvas only for their impostor projections.
// A no-op 2D context lets the geometry build under Node.
const any = (): unknown =>
  new Proxy(function () {}, {
    get: (_, p) => (p === Symbol.toPrimitive ? () => 0 : any()),
    apply: () => any(),
    set: () => true,
  })
const createElement = () => ({ width: 0, height: 0, getContext: any })
afterEach(() => vi.unstubAllGlobals())

// Measured on the art04 base: triangles per prototype, and the widest
// radial extent of each species in prototype units.
const triangles = [1042, 1022, 1006, 1030, 740, 766, 766, 766, 846, 846, 1640, 770, 310, 310, 430, 430]
const envelope = [0.527, 0.527, 0.527, 0.527, 0.515, 0.515, 0.515, 0.515, 0.659, 0.659, 0.743, 0.64, 0.734, 0.72, 0.513, 0.513]
// Balsam poplar and both snags keep their exact geometry.
const unchanged: Record<number, number> = { 11: 92770105, 14: 276824058, 15: 719415342 }

it('packs isolated crown views on mip-safe boundaries', async () => {
  const { crownCells } = await import('./crownBake')
  const { atlasHeight, atlasWidth } = await import('../crowns')
  expect([atlasWidth, atlasHeight]).toEqual([1792, 1152])
  // At the last sampled mip each side view fills 6×12 texels, with
  // one texel between neighbours. A rotated top has its own square.
  const cells = crownCells(16)
  expect(cells).toHaveLength(16 * 6)
  for (let id = 0; id < 16; id++) {
    const x = id * 7 + .5
    expect(cells.filter(cell => cell.id === id).map(({ rect }) => rect.map(n => n / 16))).toEqual([
      ...[0, 13, 26, 39].map(y => [x, y + .5, 6, 12]),
      [x, 52.5, 6, 6], [x, 59.5, 6, 12],
    ])
  }
})

it('preserves the mesh budget and each silhouette envelope', async () => {
  vi.stubGlobal('document', { createElement })
  const { species, treeModels } = await import('../boughs')
  const { models } = treeModels()
  expect(models).toHaveLength(16)
  models.forEach((g, id) => {
    expect(g.index!.count / 3).toBeLessThanOrEqual(triangles[id])
    const p = g.getAttribute('position')
    let r = 0,
      top = 0,
      low = 0,
      sum = 0
    for (let i = 0; i < p.count; i++) {
      r = Math.max(r, Math.hypot(p.getX(i), p.getZ(i)))
      top = Math.max(top, p.getY(i))
      low = Math.min(low, p.getY(i))
    }
    for (const v of p.array as Float32Array) sum = (sum * 31 + Math.round(v * 1e5)) % 1000000007
    expect(r).toBeLessThanOrEqual(envelope[id] + 0.005)
    expect(top).toBeLessThanOrEqual(1.011)
    // Roots sink 3% into the soil. Nothing hangs further below.
    expect(low).toBeGreaterThan(-0.06)
    if (id in unchanged) expect(sum).toBe(unchanged[id])
    if (id >= species.birch.start) return
    // In world space the two lateral fans should cross the folded
    // leader, not shear into a pair of parallel ribbons. Measure the
    // geometry itself because the lighting normals follow the canopy.
    const width = id < species.black.start ? species.white.width : species.black.width
    const point = (i: number) => new Vector3(p.getX(i) * width, p.getY(i), p.getZ(i) * width)
    const flex = g.getAttribute('flex')
    let shoots = 0, upright = 0, shear = 0
    for (let i = 0; i < p.count;) {
      if (flex.getX(i) !== 0) {
        i += 4
        continue
      }
      let steepest = 0
      for (const j of [i + 8, i + 12]) {
        const base = point(j).lerp(point(j + 3), .5)
        const axis = point(j + 1).lerp(point(j + 2), .5).sub(base).normalize()
        const across = point(j + 2).sub(point(j + 1)).normalize()
        shear = Math.max(shear, Math.abs(axis.dot(across)))
        steepest = Math.max(steepest, Math.abs(across.y))
      }
      if (steepest > .64) upright++
      shoots++
      i += 16
    }
    expect(shear).toBeLessThan(.001)
    expect(upright).toBeGreaterThan(.6 * shoots)
  })
})
