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

// The most triangles each prototype may spend, and the widest radial extent
// of each species in prototype units. Up to a few hundred stand near the eye.
const triangles = [2400, 2400, 2400, 2400, 2000, 2000, 2000, 2000, 2200, 2000, 2100, 1950, 340, 340, 480, 480]
const envelope = [0.56, 0.56, 0.56, 0.56, 0.55, 0.55, 0.55, 0.55, 0.62, 0.62, 0.62, 0.62, 0.68, 0.68, 0.513, 0.513]

it('packs isolated crown views on mip-safe boundaries', async () => {
  const { crownCells } = await import('./crownBake')
  const { atlasHeight, atlasWidth } = await import('../crowns')
  expect([atlasWidth, atlasHeight]).toEqual([1792, 1040])
  // At the last sampled mip each side view fills 6×12 texels, with
  // one texel between neighbours.
  const cells = crownCells(16)
  expect(cells).toHaveLength(16 * 5)
  for (let id = 0; id < 16; id++) {
    const x = id * 7 + .5
    expect(cells.filter(cell => cell.id === id).map(({ rect }) => rect.map(n => n / 16))).toEqual([
      ...[0, 13, 26, 39].map(y => [x, y + .5, 6, 12]),
      [x, 52.5, 6, 12],
    ])
  }
})

it('keeps each tree inside its budget and envelope with open shoots', async () => {
  vi.stubGlobal('document', { createElement })
  const { species, treeModels } = await import('../boughs')
  const { models } = treeModels()
  expect(models).toHaveLength(16)
  models.forEach((g, id) => {
    expect(g.index!.count / 3).toBeLessThanOrEqual(triangles[id])
    const p = g.getAttribute('position')
    let r = 0,
      top = 0,
      low = 0
    for (let i = 0; i < p.count; i++) {
      r = Math.max(r, Math.hypot(p.getX(i), p.getZ(i)))
      top = Math.max(top, p.getY(i))
      low = Math.min(low, p.getY(i))
    }
    expect(r).toBeLessThanOrEqual(envelope[id] + 0.005)
    expect(top).toBeLessThanOrEqual(1.011)
    // Roots sink 3% into the soil. Nothing hangs further below.
    expect(low).toBeGreaterThan(-0.06)
    // Every leafy shoot needs room for its texture. A card folded onto
    // itself draws as a streak.
    const width = Object.values(species).find((k) => id >= k.start && id < k.start + k.count)!.width
    const point = (i: number) => new Vector3(p.getX(i) * width, p.getY(i), p.getZ(i) * width)
    const flex = g.getAttribute('flex')
    let leaves = 0, slivers = 0
    for (let i = 0; i < p.count; i += 4) {
      if (flex.getX(i) < 0) continue
      const along = point(i + 1).sub(point(i)), across = point(i + 3).sub(point(i))
      leaves++
      if (along.clone().cross(across).length() < 0.2 * along.length() * across.length()) slivers++
    }
    if (id >= species.snag.start) expect(leaves).toBe(0)
    else {
      expect(leaves).toBeGreaterThan(70)
      expect(slivers).toBe(0)
    }
  })
})

it('sets every spruce with shoots that stay on their boughs', async () => {
  vi.stubGlobal('document', { createElement })
  const { treeModels } = await import('../boughs')
  const { shoots } = treeModels()
  expect(shoots).toHaveLength(8)
  shoots.forEach((g) => {
    const p = g.getAttribute('position'), joint = g.getAttribute('joint')
    // A handful of trees stand within arm's length of a walker at once.
    expect(g.index!.count / 3).toBeLessThan(40_000)
    let r = 0, top = 0, stray = 0
    for (let i = 0; i < p.count; i++) {
      r = Math.max(r, Math.hypot(p.getX(i), p.getZ(i)))
      top = Math.max(top, p.getY(i))
      stray = Math.max(stray, Math.hypot(joint.getX(i), joint.getZ(i)))
    }
    expect(r).toBeLessThan(.68)
    expect(stray).toBeLessThan(.62)
    expect(top).toBeLessThan(1.015)
    for (const a of Object.values(g.attributes)) expect((a.array as Float32Array).every(Number.isFinite)).toBe(true)
  })
})

it('draws every shoot between two heights and little else', async () => {
  vi.stubGlobal('document', { createElement })
  const { reachShoots, treeModels } = await import('../boughs')
  for (const g of treeModels().shoots.filter(Boolean)) {
    const joint = g.getAttribute('joint'), index = g.index!
    reachShoots(g, .2, .45)
    const { start, count } = g.drawRange
    for (let i = 0; i < index.count; i += 3) {
      const y = joint.getY(index.getX(i))
      if (Math.abs(y - .2) < 1e-6 || Math.abs(y - .45) < 1e-6) continue
      expect(i >= start && i < start + count).toBe(y > .2 && y < .45)
    }
    reachShoots(g, -1, 2)
    expect(g.drawRange).toEqual({ start: 0, count: index.count })
  }
})

it('never moves the wood of a hardwood when its leaves change', async () => {
  vi.stubGlobal('document', { createElement })
  const { prototype, species } = await import('../boughs')
  for (const kind of ['birch', 'aspen', 'poplar', 'alder', 'willow'] as const) {
    const [bare, normal, dense] = [0, 1, 2].map(foliage => {
      const g = prototype(kind, species[kind].start, foliage)
      const { position: p, normal: n, limb, flex } = g.attributes
      for (const a of [p, n, limb]) expect(a.array.every(Number.isFinite)).toBe(true)
      const wood: number[][] = []
      let leaves = 0
      for (let i = 0; i < p.count; i++) {
        if (flex.getX(i) >= 0) leaves++
        else wood.push([p.getX(i), p.getY(i), p.getZ(i), n.getX(i), n.getY(i), n.getZ(i)])
      }
      return { wood, leaves }
    })
    expect(bare.leaves).toBe(0)
    expect(dense.leaves).toBeGreaterThan(1.8 * normal.leaves)
    expect(normal.wood).toEqual(bare.wood)
    expect(dense.wood).toEqual(bare.wood)
  }
})
