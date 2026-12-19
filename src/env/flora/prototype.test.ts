import { afterEach, expect, it, vi } from 'vitest'

// Prototype meshes need a canvas only for their impostor projections.
// A no-op 2D context lets the geometry build under Node.
const any = (): unknown =>
  new Proxy(function () {}, {
    get: (_, p) => (p === Symbol.toPrimitive ? () => 0 : any()),
    apply: () => any(),
    set: () => true,
  })
// Record the source bounds of each canvas copied into the packed atlas.
type Canvas = { width: number; height: number; copies: number[][] }
function createElement() {
  const canvas = {
    width: 0, height: 0, copies: [] as number[][],
    getContext(): unknown {
      return new Proxy({
        canvas,
        drawImage(source: Canvas, ...args: number[]) {
          if (args.length === 2) canvas.copies.push([...args, source.width, source.height])
        },
      }, { get: (target, p) => Reflect.get(target, p) ?? any() })
    },
  }
  return canvas
}
afterEach(() => vi.unstubAllGlobals())

// Measured on the art04 base: triangles per prototype, and the widest
// radial extent of each species in prototype units.
const triangles = [1042, 1022, 1006, 1030, 740, 766, 766, 766, 846, 846, 1640, 770, 310, 310, 430, 430]
const envelope = [0.527, 0.527, 0.527, 0.527, 0.515, 0.515, 0.515, 0.515, 0.659, 0.659, 0.743, 0.64, 0.734, 0.72, 0.513, 0.513]
// Balsam poplar and both snags keep their exact geometry.
const unchanged: Record<number, number> = { 11: 92770105, 14: 276824058, 15: 719415342 }

it.each([1, 2])('packs isolated views and preserves the mesh budget at %d×', async scale => {
  vi.stubGlobal('document', { createElement })
  const { treeModels } = await import('../boughs')
  const { models, crowns } = treeModels(scale === 2)
  const atlas = crowns.image as unknown as Canvas
  expect([atlas.width, atlas.height]).toEqual([1792 * scale, 1152 * scale])
  expect(crowns.generateMipmaps && crowns.premultiplyAlpha).toBe(true)
  // At the last sampled mip each side view fills 6×12 texels, with
  // one texel between neighbours. A rotated top has its own square.
  const block = 16 * scale
  expect(atlas.copies).toHaveLength(16 * 6)
  for (let id = 0; id < 16; id++) {
    const cells = atlas.copies.filter(([x]) => Math.floor(x / block / 7) === id)
      .map(rect => rect.map(n => n / block))
      .sort((a, b) => a[1] - b[1])
    const x = id * 7 + .5
    expect(cells).toEqual([
      ...[0, 13, 26, 39].map(y => [x, y + .5, 6, 12]),
      [x, 52.5, 6, 6], [x, 59.5, 6, 12],
    ])
  }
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
