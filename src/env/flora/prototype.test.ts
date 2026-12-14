import { expect, it } from 'vitest'

// Prototype meshes need a canvas only for their impostor projections.
// A no-op 2D context lets the geometry build under Node.
const any = (): unknown =>
  new Proxy(function () {}, {
    get: (_, p) => (p === Symbol.toPrimitive ? () => 0 : any()),
    apply: () => any(),
    set: () => true,
  })
;(globalThis as Record<string, unknown>).document ??= { createElement: () => ({ width: 0, height: 0, getContext: () => any() }) }

// Measured on the art04 base: triangles per prototype, and the widest
// radial extent of each species in prototype units.
const triangles = [1042, 1022, 1006, 1030, 740, 766, 766, 766, 846, 846, 1640, 770, 310, 310, 430, 430]
const envelope = [0.527, 0.527, 0.527, 0.527, 0.515, 0.515, 0.515, 0.515, 0.659, 0.659, 0.743, 0.64, 0.734, 0.72, 0.513, 0.513]
// Balsam poplar and both snags keep their exact geometry.
const unchanged: Record<number, number> = { 11: 92770105, 14: 276824058, 15: 719415342 }

it('keeps the triangle cap, width envelope and untouched species', async () => {
  const { treeModels } = await import('../boughs')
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
  })
})
